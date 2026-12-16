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
 let mut value=sqlx::query_scalar::<_,Value>("SELECT config || jsonb_build_object('version',version) FROM tbl_energy_archive_config WHERE organization_id=$1").bind(org).fetch_optional(&core.pool).await?.unwrap_or(json!({"enabled":false,"root":"","dateField":"noticeYearMonth","yearFormat":"gregorian","version":0}));
 if value["layout"]=="finance" {value["dateField"]=json!("noticeYearMonth");}
 Ok(value)
}
pub async fn get_config(core:web::Data<CoreRef>,u:CurrentUser,m:RequestMeta,org:web::Path<i64>)->ApiResult<HttpResponse>{
 let ctx=context(&core,&u,*org,&m,false).await?;let manage=context(&core,&u,*org,&m,true).await.is_ok();
 Ok(HttpResponse::Ok().json(json!({"config":config(&core,ctx.org_id()).await?,"canManage":manage})))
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
#[derive(Deserialize)]pub struct Page{#[serde(default)]after:i64}
const SOURCE:&str="a.deleted_at IS NULL AND a.status='active' AND a.mime_type='application/pdf' AND (a.ingest_batch_id IS NOT NULL OR a.invoice_bill_id IS NOT NULL OR a.rent_station_id IS NOT NULL)";
pub async fn list(core:web::Data<CoreRef>,u:CurrentUser,m:RequestMeta,org:web::Path<i64>,q:web::Query<Page>)->ApiResult<HttpResponse>{
 let ctx=context(&core,&u,*org,&m,false).await?;
 let rows:Vec<Value>=sqlx::query_scalar(&format!("SELECT jsonb_build_object('id',a.id,'originalFilename',a.original_filename,'kind',CASE WHEN a.invoice_bill_id IS NOT NULL THEN 'billInvoice' WHEN a.rent_station_id IS NOT NULL THEN 'rentInvoice' ELSE 'source' END,'state',COALESCE(t.state,'queued'),'result',t.result,'updatedAt',t.updated_at,'retryAt',t.retry_at,'attempt',COALESCE(t.attempt,0)) FROM tbl_energy_attachment a LEFT JOIN tbl_energy_archive_task t ON t.organization_id=a.organization_id AND t.attachment_id=a.id WHERE a.organization_id=$1 AND {SOURCE} AND a.id>$2 ORDER BY a.id LIMIT 100"))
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
 let ids:Vec<i64>=if let Some(bid)=invoice {vec![bid]}else if rent.is_some(){vec![]}else{sqlx::query_scalar("SELECT id FROM tbl_energy_bill WHERE organization_id=$1 AND source_attachment_id=$2 AND deleted_at IS NULL ORDER BY id").bind(ctx.org_id()).bind(id).fetch_all(&mut *tx).await?};
 let mut documents=Vec::new();
 for bid in ids{
  let b=super::bills::bill_in_org(&mut tx,ctx.org_id(),bid,false).await?;
  let mut bill=super::bills::to_view(&b);
  // Use the same effective type as the reviewed application.
  let app=super::handlers::application_snapshot(&mut tx,ctx,bid).await?;
  bill["docType"]=json!(b.effective_doc_type().as_str());
  if let Some(sid)=b.station_id {let s:Option<Value>=sqlx::query_scalar("SELECT jsonb_build_object('name',name) FROM tbl_energy_station WHERE organization_id=$1 AND id=$2 AND deleted_at IS NULL").bind(ctx.org_id()).bind(sid).fetch_optional(&mut *tx).await?;bill["station"]=s.unwrap_or(Value::Null);}
  // Only classification inputs enter the revision; money/review of EF is independent.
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
 p["incomplete"]=json!(incomplete);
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
