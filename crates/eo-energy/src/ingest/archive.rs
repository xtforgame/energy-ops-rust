//! Shared-folder copies are performed by the Windows worker, never by the server.
use actix_web::{web,HttpResponse};
use serde::Deserialize;
use serde_json::{json,Value};
use sha2::{Digest,Sha256};
use eo_platform::{auth::CurrentUser,core::CoreRef,error::ApiResult};
use crate::{common::{Ctx,RequestMeta,err},gates};
async fn context(core:&web::Data<CoreRef>,u:&CurrentUser,org:i64,m:&RequestMeta,write:bool)->ApiResult<Ctx>{
 let gate=if write {gates::FLOW_ADMIN}else{&["energy:flow:admin","energy:flow:view-all"]};
 Ok(Ctx::new(core,core.rbac.authorize_org(u,org,gate).await?,m))
}
async fn config(core:&CoreRef,org:i64)->ApiResult<Value>{
 let mut value=sqlx::query_scalar::<_,Value>("SELECT (config - 'agentHealth') || jsonb_build_object('version',version) FROM tbl_energy_archive_config WHERE organization_id=$1").bind(org).fetch_optional(&core.pool).await?.unwrap_or(json!({"enabled":false,"root":"","dateField":"noticeYearMonth","yearFormat":"gregorian","version":0}));
 if value["layout"]=="finance" {value["dateField"]=json!("noticeYearMonth");}
 Ok(value)
}
pub async fn get_config(core:web::Data<CoreRef>,u:CurrentUser,m:RequestMeta,org:web::Path<i64>)->ApiResult<HttpResponse>{
 let ctx=context(&core,&u,*org,&m,false).await?;let manage=context(&core,&u,*org,&m,true).await.is_ok();
 let health=sqlx::query_scalar::<_,Option<Value>>("SELECT config->'agentHealth' FROM tbl_energy_archive_config WHERE organization_id=$1").bind(ctx.org_id()).fetch_optional(&core.pool).await?.flatten();
 let audit=sqlx::query_scalar::<_,Value>("SELECT report || jsonb_build_object('at',updated_at) FROM tbl_energy_mail_audit WHERE organization_id=$1").bind(ctx.org_id()).fetch_optional(&core.pool).await?;
 let invoices=sqlx::query_scalar::<_,Value>("SELECT jsonb_build_object('taskId',i.task_id,'state',i.state,'result',i.result)
 FROM tbl_energy_invoice_archive i JOIN tbl_energy_ef_task t ON t.id=i.task_id AND t.organization_id=i.organization_id AND t.revision=i.revision
 WHERE i.organization_id=$1 AND t.state NOT IN ('cancelled','superseded') ORDER BY i.task_id DESC LIMIT 50").bind(ctx.org_id()).fetch_all(&core.pool).await?;
 let rent=sqlx::query_scalar::<_,Value>("SELECT jsonb_build_object('taskId',a.task_id,'state',a.state,'result',a.result,'station',t.payload#>>'{rental,stationName}','start',t.payload->>'periodStart')
 FROM tbl_energy_rent_archive a JOIN tbl_energy_ef_task t ON t.id=a.task_id AND t.organization_id=a.organization_id
 WHERE a.organization_id=$1 AND t.state NOT IN ('cancelled','superseded') ORDER BY a.task_id DESC LIMIT 50").bind(ctx.org_id()).fetch_all(&core.pool).await?;
 Ok(HttpResponse::Ok().json(json!({"invoiceArchives":invoices,"rentArchives":rent,"mailAudit":audit,"config":config(&core,ctx.org_id()).await?,"canManage":manage,"health":health})))
}
pub async fn mail_audit(core:web::Data<CoreRef>,u:CurrentUser,m:RequestMeta,org:web::Path<i64>,b:web::Json<Value>)->ApiResult<HttpResponse>{
 let ctx=Ctx::new(&core,core.rbac.authorize_org(&u,*org,gates::FLOW_ACT).await?,&m);
 let mut report=json!({"scanError":b["scanError"]==true,"issues":[]});
 for key in ["newUploads","backlogUploads","messages","downloaded","pendingRetries","failed","uploaded","duplicates","pending","skipped","existing","contentDuplicates","noAttachmentDetected"]{
    report[key]=json!(b[key].as_u64());
 }
 if let Some(items)=b["issues"].as_array(){
    report["issues"]=json!(items.iter().take(100).map(|item|json!({
       "name":item["name"].as_str().unwrap_or("").rsplit(['/', '\\']).next().unwrap_or("").chars().take(250).collect::<String>(),
       "status":item["status"].as_str().unwrap_or("").chars().take(48).collect::<String>(),
       "batchId":item["batchId"].as_i64()
    })).collect::<Vec<_>>());
 }
 sqlx::query("INSERT INTO tbl_energy_mail_audit(organization_id,report) VALUES($1,$2) ON CONFLICT(organization_id) DO UPDATE SET report=excluded.report,updated_at=clock_timestamp()")
    .bind(ctx.org_id()).bind(report).execute(&core.pool).await?;
 Ok(HttpResponse::Ok().json(json!({"ok":true})))
}
pub async fn pulse(core:web::Data<CoreRef>,u:CurrentUser,m:RequestMeta,org:web::Path<i64>,b:web::Json<Value>)->ApiResult<HttpResponse>{
 let ctx=context(&core,&u,*org,&m,true).await?;
 let state=b["state"].as_str().filter(|s|matches!(*s,"checking"|"running"|"disabled"|"error")).ok_or_else(||err(400,"invalid_status"))?;
 sqlx::query("UPDATE tbl_energy_archive_config SET config=jsonb_set(config,'{agentHealth}',jsonb_build_object('state',$2::text,'at',clock_timestamp())) WHERE organization_id=$1").bind(ctx.org_id()).bind(state).execute(&core.pool).await?;
 Ok(HttpResponse::Ok().json(json!({"ok":true})))
}
pub async fn save_config(core:web::Data<CoreRef>,u:CurrentUser,m:RequestMeta,org:web::Path<i64>,b:web::Json<Value>)->ApiResult<HttpResponse>{
 let ctx=context(&core,&u,*org,&m,true).await?;
 let enabled=b["enabled"].as_bool().ok_or_else(||err(400,"enabled_required"))?;
 let root=b["root"].as_str().unwrap_or("").trim();
 let absolute=(root.starts_with("\\\\")&&root[2..].split('\\').filter(|s|!s.is_empty()).count()>=2)||(root.len()>=3&&root.as_bytes()[0].is_ascii_alphabetic()&&root.as_bytes()[1]==b':'&&root.as_bytes()[2]==b'\\');
 if root.len()>1000||root.contains(['\n','\r','\0'])||root.split(['\\','/']).any(|s|s=="..")|| (enabled&&!absolute){return Err(err(400,"absolute_windows_share_root_required"))}
 let date=b["dateField"].as_str().unwrap_or("");let year=b["yearFormat"].as_str().unwrap_or("");
 if !["noticeYearMonth","billingPeriodStart","billingPeriodEnd","issuedAt"].contains(&date)||!["gregorian","roc"].contains(&year){return Err(err(400,"invalid_archive_date_setting"))}
 let layout=b["layout"].as_str().unwrap_or("legacy");
 if !["legacy","finance"].contains(&layout){return Err(err(400,"invalid_archive_layout"))}
 let aliases=b["companyAliases"].as_object().cloned().unwrap_or_default();
 let labels=b["taipowerFolderLabels"].as_object().cloned().unwrap_or_default();
 let safe=|s:&str|!s.is_empty()&&s.len()<300&&!s.contains(['\\','/',':','*','?','"','<','>','|','\0','\n','\r'])&&s!="."&&s!="..";
 let label=b["taipowerFolderLabel"].as_str().unwrap_or("");
 if (!label.is_empty()&&!safe(label))||aliases.iter().chain(labels.iter()).any(|(k,v)|!safe(k)||!v.as_str().is_some_and(safe)){return Err(err(400,"invalid_archive_folder_label"))}
 let v=json!({"enabled":enabled,"root":root,"dateField":if layout=="finance" {"noticeYearMonth"} else {date},"yearFormat":year,"layout":layout,"stampStation":b["stampStation"].as_bool().unwrap_or(false),"taipowerFolderLabel":label,"companyAliases":aliases,"taipowerFolderLabels":labels});
 let n=sqlx::query("INSERT INTO tbl_energy_archive_config(organization_id,config) SELECT $1,$2 WHERE $3=0 ON CONFLICT(organization_id) DO NOTHING").bind(ctx.org_id()).bind(&v).bind(b["version"].as_i64().unwrap_or(-1) as i32).execute(&core.pool).await?.rows_affected();
 if n==0 {let n=sqlx::query("UPDATE tbl_energy_archive_config SET config=$2,version=version+1,updated_at=clock_timestamp() WHERE organization_id=$1 AND version=$3").bind(ctx.org_id()).bind(&v).bind(b["version"].as_i64().unwrap_or(-1) as i32).execute(&core.pool).await?.rows_affected();if n==0{return Err(err(409,"archive_config_changed_refresh"))}}
 Ok(HttpResponse::Ok().json(config(&core,ctx.org_id()).await?))
}
#[derive(Deserialize)]pub struct Page{#[serde(default)]after:i64,#[serde(default,rename="readyOnly")]ready_only:bool}
const SOURCE:&str="a.deleted_at IS NULL AND a.status='active' AND a.mime_type='application/pdf' AND (a.ingest_batch_id IS NOT NULL OR a.invoice_bill_id IS NOT NULL OR a.rent_station_id IS NOT NULL)";
pub async fn list(core:web::Data<CoreRef>,u:CurrentUser,m:RequestMeta,org:web::Path<i64>,q:web::Query<Page>)->ApiResult<HttpResponse>{
 let ctx=context(&core,&u,*org,&m,false).await?;
 // Do not poll application snapshots for unrelated PDFs or unreviewed sources.
 let ready="(a.invoice_bill_id IS NOT NULL OR a.rent_station_id IS NOT NULL OR
    (EXISTS(SELECT 1 FROM tbl_energy_ingest_item si WHERE si.attachment_id=a.id AND si.organization_id=a.organization_id AND si.deleted_at IS NULL AND si.status='supporting')
     AND EXISTS(SELECT 1 FROM tbl_energy_ef_task et WHERE et.organization_id=a.organization_id AND et.state NOT IN ('cancelled','superseded')
       AND et.payload->'invoiceAttachmentPairing'->'parts' @> jsonb_build_array(jsonb_build_object('attachmentId',a.id,'role','taipowerFeeList')))) OR
    (EXISTS(SELECT 1 FROM tbl_energy_bill b WHERE b.organization_id=a.organization_id AND b.source_attachment_id=a.id AND b.deleted_at IS NULL AND b.review_status='reviewed' AND b.station_id IS NOT NULL)
    AND NOT EXISTS(SELECT 1 FROM tbl_energy_bill b WHERE b.organization_id=a.organization_id AND b.source_attachment_id=a.id AND b.deleted_at IS NULL AND (b.review_status IS DISTINCT FROM 'reviewed' OR b.station_id IS NULL))))";
 let filter=if q.ready_only {format!(" AND {ready} AND (t.state IS NULL OR t.state NOT IN ('archived','duplicate','archived_conflict','classification_changed_needs_review')) AND (t.retry_at IS NULL OR t.retry_at<=clock_timestamp()) AND (t.lease_until IS NULL OR t.lease_until<=clock_timestamp())")}else{String::new()};
 let detail=if q.ready_only {""} else {r#"
 'batchId',a.ingest_batch_id,'hash',a.hash,
 'mail',(SELECT jsonb_build_object('count',count(DISTINCT src->>'messageId'),'date',min(src->>'receivedDate'))
    FROM tbl_energy_ingest_batch b CROSS JOIN LATERAL jsonb_array_elements(b.data->'mailSources') src
    WHERE b.id=a.ingest_batch_id AND b.organization_id=a.organization_id AND b.deleted_at IS NULL),
 'recognition',(SELECT jsonb_agg(DISTINCT i.status) FROM tbl_energy_ingest_item i
    WHERE i.attachment_id=a.id AND i.organization_id=a.organization_id AND i.deleted_at IS NULL),
 'bills',(SELECT jsonb_agg(jsonb_build_object('id',b.id,'meter',b.customer_number_raw,'review',b.review_status,'approval',b.approval_state) ORDER BY b.id)
    FROM tbl_energy_bill b WHERE b.source_attachment_id=a.id AND b.organization_id=a.organization_id AND b.deleted_at IS NULL AND NOT (b.data ? 'supersededByRecognitionBillId')),
 "#};
 let rows:Vec<Value>=sqlx::query_scalar(&format!("SELECT jsonb_build_object('id',a.id,{detail}'originalFilename',a.original_filename,'kind',CASE WHEN a.invoice_bill_id IS NOT NULL THEN 'billInvoice' WHEN a.rent_station_id IS NOT NULL THEN 'rentInvoice' ELSE 'source' END,'state',COALESCE(t.state,CASE WHEN {ready} THEN 'queued' WHEN EXISTS(SELECT 1 FROM tbl_energy_ingest_item i WHERE i.organization_id=a.organization_id AND i.attachment_id=a.id AND i.status IN ('discarded','supporting') AND i.deleted_at IS NULL) THEN 'retained' ELSE 'waiting_review' END),'result',t.result,'updatedAt',t.updated_at,'retryAt',t.retry_at,'attempt',COALESCE(t.attempt,0)) FROM tbl_energy_attachment a LEFT JOIN tbl_energy_archive_task t ON t.organization_id=a.organization_id AND t.attachment_id=a.id WHERE a.organization_id=$1 AND {SOURCE} AND a.id>$2 {filter} ORDER BY a.id LIMIT 100"))
 .bind(ctx.org_id()).bind(q.after).fetch_all(&core.pool).await?;
 Ok(HttpResponse::Ok().json(json!({"items":rows,"nextAfter":if rows.len()==100 {rows.last().unwrap()["id"].clone()}else{Value::Null}})))
}
// Existing retailer records can lack the structured month. Read only this bill's
// title evidence, never its billing dates or another page's month.
fn notice_month(detail:&Value,raw:&Value)->Value {
 if let Some(v)=detail.get("noticeYearMonth") {return v.clone();}
 let mut months=std::collections::BTreeSet::new();
 if let Some(fields)=raw.pointer("/record/fields").and_then(Value::as_object) {
  for field in fields.values() {
   if let Some(text)=field.pointer("/evidence/rawText").and_then(Value::as_str) {
    for line in text.lines() {
     let line:String=line.chars().filter(|c|!c.is_whitespace()).collect();
     if let Some((y,rest))=line.split_once('年') {
      if let Some((m,title))=rest.split_once('月') {
       if (title.contains("電費單")||title.contains("通知單"))&&y.chars().all(|c|c.is_ascii_digit())&&m.chars().all(|c|c.is_ascii_digit()) {
        if let (Ok(y),Ok(m))=(y.parse::<u32>(),m.parse::<u32>()) {if y>0&&y<=9999&&(1..=12).contains(&m){months.insert(format!("{y}年{m:02}月"));}}
       }
      }
     }
    }
   }
  }
 }
 if months.len()==1 {json!(months.into_iter().next().unwrap())}else{Value::Null}
}
#[cfg(test)]mod month_tests {
 use super::*;
 #[test]fn title_only_and_manual_override(){
  let raw=json!({"record":{"fields":{"fee":{"evidence":{"rawText":"天能綠電\n2026年10 月 售電電費單\n產出日期:2026-11-16\n計費期間2026/10/01~2026/10/31"}}}}});
  assert_eq!(notice_month(&json!({}),&raw),json!("2026年10月"));
  assert_eq!(notice_month(&json!({"noticeYearMonth":"115年12月"}),&raw),json!("115年12月"));
  assert_eq!(notice_month(&json!({"noticeYearMonth":null}),&raw),Value::Null);
  assert_eq!(notice_month(&json!({}),&json!({"record":{"fields":{"fee":{"evidence":{"rawText":"計費期間2026年10月"}}}}})),Value::Null);
 }
}
async fn snapshot(core:&CoreRef,ctx:&Ctx,id:i64,c:&Value)->ApiResult<(Value,String)>{
 let mut tx=core.pool.begin().await?;
 let mut p:Value=sqlx::query_scalar(&format!("SELECT jsonb_build_object('id',id,'hash',hash,'hashAlgorithm',hash_algo,'originalFilename',original_filename) FROM tbl_energy_attachment a WHERE organization_id=$1 AND id=$2 AND {SOURCE}"))
 .bind(ctx.org_id()).bind(id).fetch_optional(&mut *tx).await?.ok_or_else(||err(404,"archive_source_not_found"))?;
 let (invoice,rent):(Option<i64>,Option<i64>)=sqlx::query_as("SELECT invoice_bill_id,rent_station_id FROM tbl_energy_attachment WHERE organization_id=$1 AND id=$2")
    .bind(ctx.org_id()).bind(id).fetch_one(&mut *tx).await?;
 let mut ids:Vec<i64>=if let Some(bid)=invoice {vec![bid]}else if rent.is_some(){vec![]}else{sqlx::query_scalar("SELECT id FROM tbl_energy_bill WHERE organization_id=$1 AND source_attachment_id=$2 AND deleted_at IS NULL ORDER BY id").bind(ctx.org_id()).bind(id).fetch_all(&mut *tx).await?};
 // A fee list is eligible only through a matched invoice, never by filename alone.
 let supporting=ids.is_empty() && rent.is_none() && invoice.is_none() && sqlx::query_scalar::<_,bool>(
    "SELECT EXISTS(SELECT 1 FROM tbl_energy_ingest_item WHERE organization_id=$1 AND attachment_id=$2 AND status='supporting' AND deleted_at IS NULL)")
    .bind(ctx.org_id()).bind(id).fetch_one(&mut *tx).await?;
 if supporting {
    let selected:Vec<(i64,Value)>=sqlx::query_as("SELECT DISTINCT b.source_attachment_id,t.payload->'invoiceAttachmentPairing'->'parts'
        FROM tbl_energy_ef_task t JOIN tbl_energy_bill b ON b.organization_id=t.organization_id AND t.subject_key='bill:'||b.id::text
        WHERE t.organization_id=$1 AND t.state NOT IN ('cancelled','superseded') AND b.deleted_at IS NULL
        AND b.approval_state='approved' AND b.source_attachment_id IS NOT NULL AND b.source_attachment_id<>$2
        AND t.payload->'invoiceAttachmentPairing'->>'state'='matched'
        AND t.payload->'invoiceAttachmentPairing'->'parts' @> jsonb_build_array(jsonb_build_object('attachmentId',$2::bigint,'role','taipowerFeeList'))")
        .bind(ctx.org_id()).bind(id).fetch_all(&mut *tx).await?;
    let mut pages=std::collections::BTreeSet::new();
    let mut sources=std::collections::BTreeSet::new();
    for (source,parts) in selected {
        sources.insert(source);
        for part in parts.as_array().into_iter().flatten().filter(|x|x["role"]=="taipowerFeeList" && x["attachmentId"]==id) {
            pages.extend(part["pages"].as_array().into_iter().flatten().filter_map(Value::as_u64));
        }
    }
    if !sources.is_empty() && !pages.is_empty() {
        ids=sqlx::query_scalar("SELECT id FROM tbl_energy_bill WHERE organization_id=$1 AND source_attachment_id=ANY($2) AND deleted_at IS NULL ORDER BY id")
            .bind(ctx.org_id()).bind(sources.into_iter().collect::<Vec<_>>()).fetch_all(&mut *tx).await?;
        p["verifiedFeePages"]=json!(pages);
    }
 }
 let mut documents=Vec::new();
 for bid in ids{
  let b=super::bills::bill_in_org(&mut tx,ctx.org_id(),bid,false).await?;
  let mut bill=super::bills::to_view(&b);
  // Use the same effective type as the reviewed application.
  let app=super::handlers::application_snapshot(&mut tx,ctx,bid).await?;
  if supporting && (b.approval_state!="approved" || app["invoiceAttachmentPairing"]["state"]!="matched" ||
   !app["invoiceAttachmentPairing"]["parts"].as_array().into_iter().flatten().any(|x|x["role"]=="taipowerFeeList"&&x["attachmentId"]==id)) {
    p["feeMismatch"]=json!(true);
  }
  bill["docType"]=json!(b.effective_doc_type().as_str());
  if let Some(sid)=b.station_id {let s:Option<Value>=sqlx::query_scalar("SELECT jsonb_build_object('name',name,'plantNo',data->>'plantNo') FROM tbl_energy_station WHERE organization_id=$1 AND id=$2 AND deleted_at IS NULL").bind(ctx.org_id()).bind(sid).fetch_optional(&mut *tx).await?;bill["station"]=s.unwrap_or(Value::Null);}
  // Only classification inputs enter the revision; money/review of EF is independent.
  if bill["issuedAt"].is_null() && !supporting && invoice.is_none() {
   bill["issuedAt"]=json!(eo_domain::invoice_pairing::archive_issue_day(&b.ocr_raw,bill["docType"]=="retailerSale"));
  }
  documents.push(json!({"bill":{"id":bid,"stationId":bill["stationId"],"station":bill["station"],"reviewStatus":bill["reviewStatus"],"docType":bill["docType"],"billingPeriodStart":bill["billingPeriodStart"],"billingPeriodEnd":bill["billingPeriodEnd"],"issuedAt":bill["issuedAt"],"noticeYearMonth":notice_month(&b.detail_fields,&b.ocr_raw)},"application":{"fields":app["fields"].as_array().into_iter().flatten().filter(|f|f["key"]=="companyName").cloned().collect::<Vec<_>>()}}));
 }
 let incomplete:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM tbl_energy_ingest_item WHERE organization_id=$1 AND attachment_id=$2 AND deleted_at IS NULL AND status IN ('uploaded','recognizing','failed','unclassified'))").bind(ctx.org_id()).bind(id).fetch_one(&mut *tx).await?;
 if let Some(sid)=rent {
    // Only a saved application supplies the rental period. Never infer from upload time.
    let rows:Vec<Value>=sqlx::query_scalar(r#"SELECT DISTINCT jsonb_build_object('invoiceKind','rent','station',s.name,
      'periodStart',r->>'periodStart','periodEnd',r->>'periodEnd')
      FROM tbl_energy_station s CROSS JOIN LATERAL jsonb_array_elements(
        CASE WHEN jsonb_typeof(s.data->'rentApplications')='array' THEN s.data->'rentApplications' ELSE '[]'::jsonb END) r
      WHERE s.organization_id=$1 AND s.id=$2 AND s.deleted_at IS NULL
        AND r->'voucherAttachmentIds' @> jsonb_build_array($3::bigint)"#)
      .bind(ctx.org_id()).bind(sid).bind(id).fetch_all(&mut *tx).await?;
    documents=if rows.len()==1 {rows} else {vec![json!({"invoiceKind":"rent","unlinked":rows.is_empty(),"ambiguous":rows.len()>1})]};
 }
 if invoice.is_some(){documents[0]["invoiceKind"]=json!("bill");}
 if supporting {for doc in &mut documents {doc["supporting"]=json!(true);}}
 p["incomplete"]=json!(incomplete || p["feeMismatch"]==true);
 p["documents"]=json!(documents);p["config"]=c.clone();if invoice.is_some()||rent.is_some(){p["config"]["stampStation"]=json!(false);}tx.commit().await?;
 let mut identity=p.clone();if let Some(c)=identity["config"].as_object_mut(){c.remove("enabled");c.remove("version");}
 let rev=format!("{:x}",Sha256::digest(serde_json::to_vec(&identity).unwrap()));Ok((p,rev))
}
pub async fn claim(core:web::Data<CoreRef>,u:CurrentUser,m:RequestMeta,path:web::Path<(i64,i64)>)->ApiResult<HttpResponse>{
 let(org,id)=path.into_inner();let ctx=context(&core,&u,org,&m,true).await?;let c=config(&core,org).await?;
 if c["enabled"]!=true{return Ok(HttpResponse::Ok().json(json!({"task":null,"reason":"disabled"})))}
 let(p,rev)=snapshot(&core,&ctx,id,&c).await?;let mut tx=core.pool.begin().await?;
 sqlx::query("INSERT INTO tbl_energy_archive_task(organization_id,attachment_id,revision,payload) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING").bind(org).bind(id).bind(&rev).bind(&p).execute(&mut *tx).await?;
 let(old,state,result,available):(String,String,Option<Value>,bool)=sqlx::query_as("SELECT revision,state,result,(lease_until IS NULL OR lease_until<clock_timestamp()) AND (retry_at IS NULL OR retry_at<=clock_timestamp()) FROM tbl_energy_archive_task WHERE organization_id=$1 AND attachment_id=$2 FOR UPDATE").bind(org).bind(id).fetch_one(&mut *tx).await?;
 if old!=rev&&["archived","duplicate","archived_conflict","classification_changed_needs_review"].contains(&state.as_str()){
  sqlx::query("UPDATE tbl_energy_archive_task SET state='classification_changed_needs_review',updated_at=clock_timestamp() WHERE organization_id=$1 AND attachment_id=$2").bind(org).bind(id).execute(&mut *tx).await?;tx.commit().await?;return Ok(HttpResponse::Ok().json(json!({"task":null,"reason":"classification_changed_needs_review"})))
 }
 if (old==rev&&["archived","duplicate","archived_conflict","needs_metadata","classification_changed_needs_review"].contains(&state.as_str()))||(!available && (old==rev||state=="copying")){tx.commit().await?;return Ok(HttpResponse::Ok().json(json!({"task":null,"reason":state,"result":result})))}
 let token=uuid::Uuid::new_v4().to_string();
 sqlx::query("UPDATE tbl_energy_archive_task SET revision=$3,payload=$4,state='copying',token=$5,lease_until=clock_timestamp()+interval '5 minutes',retry_at=NULL,attempt=attempt+1,updated_at=clock_timestamp() WHERE organization_id=$1 AND attachment_id=$2").bind(org).bind(id).bind(&rev).bind(&p).bind(&token).execute(&mut *tx).await?;tx.commit().await?;
 Ok(HttpResponse::Ok().json(json!({"task":{"id":id,"token":token,"revision":rev,"payload":p}})))
}
pub async fn report(core:web::Data<CoreRef>,u:CurrentUser,m:RequestMeta,path:web::Path<(i64,i64)>,body:web::Json<Value>)->ApiResult<HttpResponse>{
 let(org,id)=path.into_inner();let ctx=context(&core,&u,org,&m,true).await?;
 let state=body["status"].as_str().unwrap_or("");if !["archived","duplicate","archived_conflict","needs_metadata","retry"].contains(&state){return Err(err(400,"invalid_archive_result"))}
 if serde_json::to_vec(&body.0).unwrap().len()>16000{return Err(err(400,"archive_result_too_large"))}
 let token=body["token"].as_str().unwrap_or("");
 let old:Option<(String,Value)>=sqlx::query_as("SELECT revision,payload FROM tbl_energy_archive_task WHERE organization_id=$1 AND attachment_id=$2 AND token=$3 AND state='copying' AND lease_until>clock_timestamp()").bind(org).bind(id).bind(token).fetch_optional(&core.pool).await?;
 let(rev,p)=old.ok_or_else(||err(409,"archive_claim_expired_or_changed"))?;
 if body["revision"]!=rev{return Err(err(409,"archive_claim_expired_or_changed"))}
 let copied=["archived","duplicate","archived_conflict"].contains(&state);
 if copied{
  let dest=body["destination"].as_str().unwrap_or("").replace('/',"\\");let root=p["config"]["root"].as_str().unwrap_or("").trim_end_matches('\\').to_lowercase()+"\\";
  if body["hash"]!=p["hash"]||!dest.to_lowercase().starts_with(&root)||dest.split('\\').any(|s|s==".."){return Err(err(400,"invalid_archive_evidence"))}
  if p["config"]["stampStation"]==true {
   let original=body["originalDestination"].as_str().unwrap_or("").replace('/',"\\");
   let stamped=body["annotatedHash"].as_str().unwrap_or("");
   if !original.to_lowercase().starts_with(&root)||original.split('\\').any(|s|s=="..")||stamped.len()!=64||!stamped.bytes().all(|c|c.is_ascii_hexdigit()){return Err(err(400,"annotated_archive_evidence_required"))}
  }
 }
 let c=config(&core,org).await?;let(_,current)=snapshot(&core,&ctx,id,&c).await?;
 // Keep evidence of a copy even if its source changed in flight; never move it automatically.
 let state=if copied && current!=rev {"classification_changed_needs_review"}else{state};
 let n=sqlx::query("UPDATE tbl_energy_archive_task SET state=$4,result=$5,token=NULL,lease_until=NULL,retry_at=CASE WHEN $4='retry' THEN clock_timestamp()+make_interval(mins => LEAST(360,30*(1<<LEAST(attempt-1,4)))) ELSE NULL END,updated_at=clock_timestamp() WHERE organization_id=$1 AND attachment_id=$2 AND token=$3 AND state='copying' AND lease_until>clock_timestamp() AND revision=$6")
 .bind(org).bind(id).bind(token).bind(state).bind(json!({"reason":body["reason"],"destination":body["destination"],"originalDestination":body["originalDestination"],"annotatedHash":body["annotatedHash"],"hash":body["hash"]})).bind(rev).execute(&core.pool).await?.rows_affected();
 if n==0{return Err(err(409,"archive_claim_expired_or_changed"))}Ok(HttpResponse::Ok().json(json!({"ok":true})))
}

pub async fn rent_next(core:web::Data<CoreRef>,u:CurrentUser,m:RequestMeta,org:web::Path<i64>)->ApiResult<HttpResponse>{
 let ctx=context(&core,&u,*org,&m,true).await?;
 if config(&core,ctx.org_id()).await?["enabled"]!=true{return Ok(HttpResponse::Ok().json(json!({"jobs":[]})))}
 let jobs=sqlx::query_scalar::<_,Value>("SELECT jsonb_build_object('taskId',a.task_id,'revision',t.revision,'snapshot',t.payload)
 FROM tbl_energy_rent_archive a JOIN tbl_energy_ef_task t ON t.id=a.task_id AND t.organization_id=a.organization_id
 WHERE a.organization_id=$1 AND a.state<>'archived' AND t.state NOT IN ('cancelled','superseded') AND a.retry_at<=clock_timestamp()
 ORDER BY a.retry_at LIMIT 5").bind(ctx.org_id()).fetch_all(&core.pool).await?;
 Ok(HttpResponse::Ok().insert_header(("Cache-Control","no-store")).json(json!({"jobs":jobs})))
}
pub async fn rent_result(core:web::Data<CoreRef>,u:CurrentUser,m:RequestMeta,org:web::Path<i64>,b:web::Json<Value>)->ApiResult<HttpResponse>{
 let ctx=context(&core,&u,*org,&m,true).await?;
 let ok=b["state"]=="archived" && b["destination"].as_str().is_some_and(|s|!s.is_empty());
 let result=if ok{json!({"destination":b["destination"]})}else{json!({"reason":b["reason"].as_str().unwrap_or("archive_error").chars().take(160).collect::<String>()})};
 sqlx::query("UPDATE tbl_energy_rent_archive a SET state=$3,result=$4,retry_at=clock_timestamp()+interval '5 minutes'
 FROM tbl_energy_ef_task t WHERE t.id=a.task_id AND a.organization_id=$1 AND a.task_id=$2 AND t.organization_id=$1 AND t.revision=$5 AND a.state<>'archived'")
 .bind(ctx.org_id()).bind(b["taskId"].as_i64()).bind(if ok{"archived"}else{"retry"}).bind(result).bind(b["revision"].as_str()).execute(&core.pool).await?;
 Ok(HttpResponse::Ok().json(json!({"ok":true})))
}

// The approved EF plan owns the selected pages. Archive independently so a late
// fee list never forces a rewrite of the source PDF or another EF submission.
pub async fn invoices_next(core:web::Data<CoreRef>,u:CurrentUser,m:RequestMeta,org:web::Path<i64>)->ApiResult<HttpResponse>{
 let ctx=context(&core,&u,*org,&m,true).await?;
 if config(&core,ctx.org_id()).await?["enabled"]!=true{return Ok(HttpResponse::Ok().json(json!({"jobs":[]})))}
 let jobs=sqlx::query_scalar::<_,Value>("SELECT jsonb_build_object('taskId',t.id,'revision',t.revision,'destination',a.result->>'destination',
   'plan',t.payload->'invoiceAttachmentPairing','attachments',t.payload->'attachments')
 FROM tbl_energy_ef_task t JOIN tbl_energy_bill b ON b.organization_id=t.organization_id AND t.subject_key='bill:'||b.id::text
 JOIN tbl_energy_archive_task a ON a.organization_id=t.organization_id AND a.attachment_id=b.source_attachment_id
 LEFT JOIN tbl_energy_invoice_archive i ON i.task_id=t.id AND i.organization_id=t.organization_id AND i.revision=t.revision
 WHERE t.organization_id=$1 AND t.state NOT IN ('cancelled','superseded') AND b.deleted_at IS NULL AND b.approval_state='approved'
 AND a.state IN ('archived','duplicate') AND t.payload->'invoiceAttachmentPairing'->>'state'='matched'
 AND t.payload->'invoiceAttachmentPairing'->'parts'->0->>'attachmentId'=b.source_attachment_id::text
 AND (i.task_id IS NULL OR (i.state='retry' AND i.retry_at<=clock_timestamp())) ORDER BY t.id LIMIT 5")
 .bind(ctx.org_id()).fetch_all(&core.pool).await?;
 Ok(HttpResponse::Ok().insert_header(("Cache-Control","no-store")).json(json!({"jobs":jobs})))
}
pub async fn invoices_result(core:web::Data<CoreRef>,u:CurrentUser,m:RequestMeta,org:web::Path<i64>,b:web::Json<Value>)->ApiResult<HttpResponse>{
 let ctx=context(&core,&u,*org,&m,true).await?;
 let c=config(&core,ctx.org_id()).await?;
 let root=c["root"].as_str().unwrap_or("").replace('/',"\\").trim_end_matches('\\').to_lowercase()+"\\";
 let dest=b["destination"].as_str().unwrap_or("").replace('/',"\\");
 let ok=b["state"]=="archived";
 if ok && (root.len()<3||!dest.to_lowercase().starts_with(&root)||dest.split('\\').any(|s|s=="..")||!b["hash"].as_str().is_some_and(|s|s.len()==64&&s.bytes().all(|v|v.is_ascii_hexdigit()))){return Err(err(422,"invoice_archive_evidence_invalid"))}
 let result=if ok{json!({"destination":dest,"hash":b["hash"]})}else{json!({"reason":b["reason"].as_str().unwrap_or("failed").chars().take(160).collect::<String>()})};
 sqlx::query("INSERT INTO tbl_energy_invoice_archive AS i(task_id,organization_id,revision,state,result,retry_at)
 SELECT id,organization_id,revision,$4,$5,clock_timestamp()+interval '5 minutes' FROM tbl_energy_ef_task WHERE organization_id=$1 AND id=$2 AND revision=$3 AND state NOT IN ('cancelled','superseded') AND payload->'invoiceAttachmentPairing'->>'state'='matched'
 ON CONFLICT(task_id) DO UPDATE SET state=excluded.state,revision=excluded.revision,result=excluded.result,retry_at=excluded.retry_at WHERE i.state<>'archived' OR i.revision<>excluded.revision")
 .bind(ctx.org_id()).bind(b["taskId"].as_i64()).bind(b["revision"].as_str()).bind(if ok{"archived"}else{"retry"}).bind(result).execute(&core.pool).await?;
 Ok(HttpResponse::Ok().json(json!({"ok":true})))
}
