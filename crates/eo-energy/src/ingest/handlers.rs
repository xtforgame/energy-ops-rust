//! 收件與電費單的 HTTP 端點：閘 → 解析 → 服務（業務與稽核同一個交易）→ 回寫。

use super::bills::{self, BillFilter};
use super::{recognition, service};
use crate::attachments::service::{self as attachments, AttachmentStore, Owner, UploadInput};
use crate::attachments::staged;
use crate::common::{err, err_d, parse_body, query_day, Ctx, RequestMeta, Tx};
use crate::gates;
use crate::workflow::mode_for;
use crate::workflow::model::ExecutionRow;
use actix_web::{web, HttpRequest, HttpResponse};
use eo_domain::resolve_mode::{BillMode, ModeReasonCode};
use eo_domain::schemas::{CorrectBillInput, IngestBillInput, MatchStationInput};
use eo_platform::auth::CurrentUser;
use eo_platform::core::CoreRef;
use eo_platform::error::ApiResult;
use serde_json::{json, Value};

type Core = web::Data<CoreRef>;

async fn gate(core: &Core, user: &CurrentUser, org: i64, perms: &[&str], meta: &RequestMeta) -> ApiResult<Ctx> {
    let access = core.rbac.authorize_org(user, org, perms).await?;
    Ok(Ctx::new(core, access, meta))
}

fn body_or_empty(body: Option<web::Json<Value>>) -> Value {
    body.map(|b| b.into_inner()).unwrap_or_else(|| json!({}))
}

fn q_str(q: &Value, k: &str) -> Option<String> {
    q.get(k).and_then(Value::as_str).map(String::from).filter(|s| !s.is_empty())
}

fn q_num(q: &Value, k: &str) -> ApiResult<Option<i64>> {
    match q_str(q, k) {
        None => Ok(None),
        Some(s) => s.trim().parse::<i64>().map(Some).map_err(|_| err_d(400, "invalid_number", json!({ "field": k }))),
    }
}

fn body_id(b: &Value, k: &str) -> ApiResult<Option<i64>> {
    match b.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(v) => v
            .as_i64()
            .or_else(|| v.as_str().and_then(|s| s.trim().parse().ok()))
            .filter(|n| *n > 0)
            .map(Some)
            .ok_or_else(|| err_d(400, "invalid_body", json!({ "field": k }))),
    }
}

fn body_day(b: &Value, k: &str) -> ApiResult<Option<chrono::NaiveDate>> {
    query_day(k, b.get(k).and_then(Value::as_str))
}

fn executions_out(execs: &[ExecutionRow]) -> Vec<i64> {
    execs.iter().map(|e| e.id).collect()
}

// ── 電費單 ──

pub async fn ingest_bill(core: Core, user: CurrentUser, meta: RequestMeta, org: web::Path<i64>, body: web::Json<Value>) -> ApiResult<HttpResponse> {
    let ctx = gate(&core, &user, org.into_inner(), gates::FLOW_ACT, &meta).await?;
    let input: IngestBillInput = parse_body(&body)?;
    let mut tx = core.pool.begin().await?;
    let source = input.source_attachment_id.flatten();
    if let Some(a) = source {
        attachments::attachment_in_org(&mut tx, ctx.org_id(), a).await?;
    }
    let r = bills::ingest(&mut tx, &ctx, &input.ocr_json, source, None, None).await?;
    tx.commit().await?;
    Ok(HttpResponse::Ok().json(r))
}

pub async fn list_bills(core: Core, user: CurrentUser, meta: RequestMeta, org: web::Path<i64>, q: web::Query<Value>) -> ApiResult<HttpResponse> {
    let ctx = gate(&core, &user, org.into_inner(), gates::FLOW_VIEW, &meta).await?;
    let q = q.into_inner();
    // 壞掉的日期一律 400：前端 month 欄位編輯到一半會送出半截字串。
    let filter = BillFilter {
        review_status: q_str(&q, "reviewStatus"),
        station_id: q_num(&q, "stationId")?,
        limit: q_num(&q, "limit")?,
        from: query_day("from", q.get("from").and_then(Value::as_str))?,
        to: query_day("to", q.get("to").and_then(Value::as_str))?,
    };
    let mut tx = core.pool.begin().await?;
    let items = bills::list_bills(&mut tx, &ctx.access, &filter).await?;
    Ok(HttpResponse::Ok().json(json!({ "items": items })))
}

pub async fn list_unmatched(core: Core, user: CurrentUser, meta: RequestMeta, org: web::Path<i64>) -> ApiResult<HttpResponse> {
    let ctx = gate(&core, &user, org.into_inner(), gates::FLOW_VIEW, &meta).await?;
    let mut tx = core.pool.begin().await?;
    let items = bills::list_unmatched(&mut tx, &ctx.access).await?;
    Ok(HttpResponse::Ok().json(json!({ "items": items })))
}

/// 校對台要的整包：三層值、案場、流程、來源送件、綁定狀態、單別能不能改、模式判定。
async fn bill_detail(tx: &mut Tx<'_>, ctx: &Ctx, bill_id: i64) -> ApiResult<Value> {
    let bill = bills::bill_in_org(tx, ctx.org_id(), bill_id, false).await?;
    let mut v = bills::to_view(&bill);
    v["ocrRaw"] = bill.ocr_raw.clone();
    let station = match bill.station_id {
        Some(s) => bills::station_by_id(tx, ctx.org_id(), s).await?,
        None => None,
    };
    v["station"] = station.map(|s| json!({ "id": s.id, "name": s.name, "customerNumber": s.customer_number })).unwrap_or(Value::Null);
    // 合約編號只用來顯示（S1：詳情要看得到比對到哪一份合約），不拿它反過來驅動任何判斷。
    v["contractNo"] = match bill.contract_id {
        Some(cid) => {
            sqlx::query_scalar::<_, String>("SELECT contract_no FROM tbl_energy_contract WHERE id = $1 AND organization_id = $2 AND deleted_at IS NULL")
                .bind(cid)
                .bind(ctx.org_id())
                .fetch_optional(&mut **tx)
                .await?
                .map(|s| json!(s))
                .unwrap_or(Value::Null)
        }
        None => Value::Null,
    };
    v["executions"] = json!(bills::executions_of_bill(tx, ctx.org_id(), bill_id).await?);
    v["ingest"] = bills::ingest_of_bill(tx, ctx.org_id(), bill_id).await?;
    v["binding"] = bills::binding_status(tx, &ctx.access, &bill, ctx.today()).await?;
    v["docTypeEditable"] = json!(bills::doc_type_editable(tx, ctx.org_id(), bill_id).await?);
    // 送審前的單也要回 mode：「我能不能編輯這張單」一樣由後端說了算。
    let mode = serde_json::to_value(mode_for(tx, ctx, "energyBill", bill_id).await?).unwrap_or_else(|_| json!({}));
    if let (Some(m), Some(out)) = (mode.as_object(), v.as_object_mut()) {
        for (k, x) in m {
            out.insert(k.clone(), x.clone());
        }
    }
    Ok(v)
}

pub async fn get_bill(core: Core, user: CurrentUser, meta: RequestMeta, path: web::Path<(i64, i64)>) -> ApiResult<HttpResponse> {
    let (org, bill_id) = path.into_inner();
    let ctx = gate(&core, &user, org, gates::FLOW_VIEW, &meta).await?;
    let mut tx = core.pool.begin().await?;
    Ok(HttpResponse::Ok().json(bill_detail(&mut tx, &ctx, bill_id).await?))
}

/// Read-only preparation: same organization/view gate as bill detail. Never advances the workflow.
pub async fn easyflow_application(core: Core, user: CurrentUser, meta: RequestMeta, path: web::Path<(i64, i64)>, q: web::Query<Value>) -> ApiResult<HttpResponse> {
    let (org, bill_id) = path.into_inner();
    let ctx = gate(&core, &user, org, gates::FLOW_VIEW, &meta).await?;
    let format = q.get("format").and_then(Value::as_str).unwrap_or("json");
    if !["json", "csv", "ledger"].contains(&format) { return Err(err(400, "invalid_export_format")); }
    let mut tx = core.pool.begin().await?;
    let purpose=q.get("purpose").and_then(Value::as_str).unwrap_or("primary");
    let result=if purpose=="primary" {application_snapshot(&mut tx,&ctx,bill_id).await?}else{application_variant(&mut tx,&ctx,bill_id,purpose).await?};
    if format=="ledger" {
        Ok(HttpResponse::Ok().insert_header(("Cache-Control","no-store"))
          .insert_header(("Content-Disposition",format!("attachment; filename=electricity-ledger-{bill_id}.csv")))
          .content_type("text/csv; charset=utf-8").body(eo_domain::easyflow::electricity_ledger_csv(&result)))
    } else if format=="csv" {
        Ok(HttpResponse::Ok().insert_header(("Cache-Control","no-store"))
          .insert_header(("Content-Disposition",format!("attachment; filename=easyflow-bill-{bill_id}.csv")))
          .content_type("text/csv; charset=utf-8").body(eo_domain::easyflow::application_csv(&result)))
    } else { Ok(HttpResponse::Ok().insert_header(("Cache-Control","no-store")).json(result)) }
}

pub(crate) async fn application_snapshot(tx: &mut Tx<'_>,ctx:&Ctx,bill_id:i64)->ApiResult<Value>{
 let mut p=application_variant(tx,ctx,bill_id,"primary").await?;
 if eo_domain::easyflow::has_companion_payment(&p){p["relatedApplications"]=json!([application_variant(tx,ctx,bill_id,"payment").await?]);}else{p["relatedApplications"]=json!([]);}
 Ok(p)
}
/// One original multi-meter retailer notice is one invoice. Meter-specific bills
/// remain separate rental inputs; both screens refer to the first bill's form.
pub(crate) async fn invoice_group(tx:&mut Tx<'_>,ctx:&Ctx,bill:&bills::BillRow)->ApiResult<Option<Value>> {
 let group=&bill.ocr_raw["meterGroup"];
 let Some(meters)=group["meters"].as_array().filter(|m|m.len()>1) else{return Ok(None)};
 let members:Vec<bills::BillRow>=sqlx::query_as(&format!("SELECT {} FROM tbl_energy_bill WHERE organization_id=$1 AND source_attachment_id=$2 AND deleted_at IS NULL AND ocr_raw->'meterGroup'->'meters'=$3 AND NOT (COALESCE(data,'{{}}'::jsonb) ? 'supersededByRecognitionBillId') ORDER BY id",bills::BILL_COLS)).bind(ctx.org_id()).bind(bill.source_attachment_id).bind(json!(meters)).fetch_all(&mut **tx).await?;
 let mut valid=members.len()==meters.len();let mut seen=std::collections::BTreeSet::new();let mut net=rust_decimal::Decimal::ZERO;
 let mut rows=Vec::new();let mut companies=std::collections::BTreeSet::new();
 for m in &members {
  let meter=m.customer_number_raw.as_deref().unwrap_or("").chars().filter(char::is_ascii_digit).collect::<String>();
  valid &= meters.iter().any(|x|x.as_str().is_some_and(|x|x.replace('-',"")==meter))&&seen.insert(meter.clone());
  let v=m.field_value("purchaseEnergyFee");let amount=v.as_str().map(str::to_owned).unwrap_or_else(||v.to_string()).parse::<rust_decimal::Decimal>().ok();
  if let Some(n)=amount{net+=n}else{valid=false;}
  let station:Option<(String,Option<i64>)>=sqlx::query_as("SELECT name,spv_payee_id FROM tbl_energy_station WHERE id=$1 AND organization_id=$2 AND deleted_at IS NULL").bind(m.station_id).bind(ctx.org_id()).fetch_optional(&mut **tx).await?;
  if let Some((_,Some(company)))=&station{companies.insert(*company);}else{valid=false;}
  rows.push(json!({"billId":m.id,"meter":meter,"stationName":station.map(|x|x.0),"net":amount.map(|x|x.normalize().to_string()),"approvalState":m.approval_state}));
 }
 let expected=group["netTotal"].as_f64().and_then(rust_decimal::Decimal::from_f64_retain).map(|n|n.round_dp(0));
 valid &= companies.len()==1 && expected==Some(net);
 Ok(Some(json!({"leaderBillId":members.first().map(|m|m.id),"members":rows,"complete":valid,"allApproved":valid&&members.iter().all(|m|m.approval_state=="approved"),"netTotal":net.normalize().to_string(),"source":"同一原始轉供單的電號明細；合併開立一張發票"})))
}

pub(crate) async fn application_variant(tx: &mut Tx<'_>,ctx:&Ctx,bill_id:i64,purpose:&str)->ApiResult<Value>{
    if !["primary","payment"].contains(&purpose){return Err(err(400,"invalid_application_purpose"))}

    let org=ctx.org_id();
    let bill = bills::bill_in_org(tx, ctx.org_id(), bill_id, false).await?;
    let group=if purpose=="primary"{invoice_group(tx,ctx,&bill).await?}else{None};
    if let Some(leader)=group.as_ref().and_then(|g|g["leaderBillId"].as_i64()).filter(|id|*id!=bill_id){return Box::pin(application_variant(tx,ctx,leader,purpose)).await;}
    let mut view = bills::to_view(&bill);
    view["docType"] = json!(bill.effective_doc_type().as_str());
    view["ocrRaw"] = bill.ocr_raw.clone();
    view["applicationPurpose"]=json!(purpose);
    let station_id = match bill.station_id {
        Some(id) => Some(id),
        None => match bill.customer_number_raw.as_deref() {
            Some(number) => bills::find_station_and_meter(tx, ctx.org_id(), number, bill.business_date(ctx.today())).await?.map(|(s, _)| s.id),
            None => None,
        },
    };
    let station: Option<Value> = if let Some(id) = station_id {
        sqlx::query_scalar("SELECT jsonb_build_object('id',s.id,'name',s.name,
          'projectCode',COALESCE(NULLIF(s.data->>'plantNo',''),s.project_code),
          'companyName',p.name,'companyCode',p.data->>'easyflowCompanyCode','counterpartyName',s.data->'invoice'->>'counterpartyName',
          'counterpartyTaxId',s.data->'invoice'->>'counterpartyTaxId','easyflowDefaults',s.data->'easyflowDefaults')
          FROM tbl_energy_station s LEFT JOIN tbl_energy_landowner p
          ON p.id=s.spv_payee_id AND p.organization_id=s.organization_id AND p.deleted_at IS NULL
          WHERE s.id=$1 AND s.organization_id=$2 AND s.deleted_at IS NULL")
          .bind(id).bind(ctx.org_id()).fetch_optional(&mut **tx).await?
    } else { None };
    // Only the originating bill attachment; never guess unrelated files from the batch/contract.
    let mut source = Vec::new();
    if let Some(id) = bill.source_attachment_id {
        let row = attachments::attachment_in_org(tx,ctx.org_id(),id).await?;
        source.push(json!({"id":row.id,"originalFilename":row.original_filename,"mimeType":row.mime_type,
          "hash":row.hash,"hashAlgorithm":row.hash_algo,"category":row.category,
          "downloadPath":format!("/api/v1/orgs/{org}/energy/attachments/{id}/download")}));
    }
    // 卡 20261126-0214：天數在 station 被 build_application 吃掉之前先拿出來，給雜湊算完之後的 fill_date_defaults 用。
    let expected_receipt_days = station.as_ref().and_then(|s| s["easyflowDefaults"]["expectedReceiptDays"].as_i64());
    let mut result = eo_domain::easyflow::build_application(&view,&station.unwrap_or(Value::Null),&json!(source));
    if purpose=="payment" && !eo_domain::easyflow::has_companion_payment(&result){return Err(err(404,"companion_payment_not_applicable"))}
    result["organizationId"] = json!(org);
    if let Some(group)=group {
        if let Some(fields)=result["fields"].as_array_mut(){for field in fields{match field["key"].as_str(){
         Some("amount")=>{field["value"]=group["netTotal"].clone();field["source"]=group["source"].clone();},
         Some("siteName")=>{let names=group["members"].as_array().unwrap().iter().filter_map(|m|m["stationName"].as_str()).collect::<Vec<_>>().join("、");field["value"]=json!(names);},_=>{}}}}
        if group["allApproved"]!=true{result["approvalState"]=json!("pending");}
        result["invoiceGroup"]=group;
    }

    if result["invoiceSop"]["key"]=="tianneng_invoice" {
        // 取原始天能主單首次寄達日，配對的台電費用清單、補傳與上傳日期不參與。
        if result["invoiceSop"]["receiptDateRule"]=="mailPlusOneMonth" {
            if let Some(id)=bill.source_attachment_id {
                let sources:Vec<Value>=sqlx::query_scalar(
                    "SELECT jsonb_build_object('mail',b.data->'mailSources','manual',b.note IS NULL OR b.note='') FROM tbl_energy_ingest_item i
                     JOIN tbl_energy_ingest_batch b ON b.id=i.batch_id AND b.organization_id=i.organization_id
                     JOIN tbl_energy_attachment a ON a.id=i.attachment_id AND a.organization_id=i.organization_id
                     JOIN tbl_energy_attachment orig ON orig.id=$2 AND orig.organization_id=i.organization_id
                     WHERE i.organization_id=$1 AND (a.id=orig.id OR (a.hash=orig.hash AND a.hash_algo=orig.hash_algo AND a.hash<>'')) AND i.deleted_at IS NULL
                       AND b.deleted_at IS NULL AND a.deleted_at IS NULL"
                ).bind(org).bind(id).fetch_all(&mut **tx).await?;
                let received=sources.iter().flat_map(|rows|rows["mail"].as_array().into_iter().flatten())
                    .filter_map(|s|s["receivedDate"].as_str().or(s["receivedAt"].as_str()).and_then(super::mail_dates::day)).min();
                result["mailReceivedDate"]=json!(received.map(|d|d.to_string()));
                if received.is_none() && !sources.is_empty() && sources.iter().all(|s|s["manual"]==true && s["mail"].is_null()) {
                    if let Some(date)=eo_domain::invoice_pairing::issue_day(&bill.ocr_raw) {
                        result["invoiceIssueDate"]=json!(date.to_string());
                        result["invoiceSop"]["receiptDateNote"]=json!("手動上傳未提供收信日，依天能主單產出日期加一個月預填，請於審核時核對。");
                    }
                }
            }
        }
        // Include parent OCR from mixed packets, plus standalone fee-list attachments in this organization.
        let candidates:Vec<Value>=sqlx::query_scalar("SELECT jsonb_build_object('id',a.id,'hash',a.hash,'hashAlgorithm',a.hash_algo,'mimeType',a.mime_type,'originalFilename',a.original_filename,'pages',r.pages) FROM tbl_energy_attachment a JOIN LATERAL (SELECT i.data->'ocrRaw'->'record'->'sourcePages' AS pages FROM tbl_energy_ingest_item i WHERE i.attachment_id=a.id AND i.organization_id=a.organization_id AND i.deleted_at IS NULL AND jsonb_typeof(i.data->'ocrRaw'->'record'->'sourcePages')='array' ORDER BY jsonb_array_length(i.data->'ocrRaw'->'record'->'sourcePages') DESC,i.id LIMIT 1) r ON true WHERE a.organization_id=$1 AND a.deleted_at IS NULL AND a.status='active' AND a.mime_type='application/pdf' ORDER BY a.id")
          .bind(org).fetch_all(&mut **tx).await?;
        let field=|key:&str|result["fields"].as_array().and_then(|fs|fs.iter().find(|f|f["key"]==key)).and_then(|f|f["value"].as_str()).unwrap_or("").to_string();
        let meter=bill.customer_number_raw.as_deref().unwrap_or("").chars().filter(char::is_ascii_digit).collect::<String>();
        let start=field("billingPeriodStart");let month=start.get(..7).unwrap_or("");
        let main=bill.source_attachment_id.unwrap_or(0);
        let company=field("companyName");
        let site=field("siteName");
        let mut summary=None;
        let mut pairing=if let Some(members)=result["invoiceGroup"]["members"].as_array(){
            summary=eo_domain::invoice_pairing::group_summary(&candidates,main,&company,members,month);
            eo_domain::invoice_pairing::pair_group(members,month,main,&candidates,&company,&bill.data["selectedFeeLists"])
        }else{
            eo_domain::invoice_pairing::resolved(&meter,month,main,&candidates,&company,&site,&bill.data["selectedFeeList"])
        };
        pairing["filename"]=json!(format!("{}_{}_天能開立發票附件.pdf",month,field("siteName")));
        if pairing["state"]=="matched" {
            let ids:std::collections::BTreeSet<i64>=pairing["parts"].as_array().unwrap().iter().filter_map(|p|p["attachmentId"].as_i64()).collect();
            result["attachments"]=json!(candidates.iter().filter(|a|ids.contains(&a["id"].as_i64().unwrap_or(0))).map(|a|{let mut a=a.clone();a.as_object_mut().unwrap().remove("pages");a["downloadPath"]=json!(format!("/api/v1/orgs/{org}/energy/attachments/{}/download",a["id"]));a}).collect::<Vec<_>>());
        }
        if result["invoiceGroup"]["members"].is_array() {
            if let Some(f)=result["fields"].as_array_mut().and_then(|fields|fields.iter_mut().find(|f|f["key"]=="summary"&&f["source"].as_str().is_some_and(|s|s.starts_with("天能綠電開票 SOP")))){
                f["value"]=json!(summary);
                if f["value"].is_null(){f["status"]=json!("missing");}
            }
        }
        result["invoiceAttachmentPairing"]=pairing;
    }



    use sha2::{Digest, Sha256};
    // 雜湊排除 reviewStatus／approvalState：那是流程狀態，不是來源資料；否則審核一推進，草稿就全部變 stale（卡 20261126-0214）。
    let mut for_hash = result.clone();
    if let Some(obj) = for_hash.as_object_mut() {
        obj.remove("reviewStatus");
        obj.remove("approvalState");
    }
    let revision = format!("{:x}", Sha256::digest(serde_json::to_vec(&for_hash).unwrap()));
    let saved = &bill.data[if purpose=="payment"{"easyflowPaymentApplication"}else{"easyflowApplication"}];
    result["draftRevision"] = json!(format!("{:x}", Sha256::digest(serde_json::to_vec(saved).unwrap())));
    let stale = saved.is_object() && saved["sourceRevision"] != revision;
    eo_domain::easyflow::apply_saved_values(&mut result,saved);
    // 雜湊算完、saved 值套用之後才補日期預設：只補還是空的 applicationDate／expectedReceiptDate，已存的值不覆蓋。
    eo_domain::easyflow::fill_date_defaults(&mut result, ctx.today(), expected_receipt_days);
    result["sourceRevision"] = json!(revision);
    result["missingHandoffFields"] = json!(eo_domain::easyflow::missing_handoff_fields(&result));
    let verdict = mode_for(tx,ctx,"energyBill",bill_id).await?.verdict;
    let finished = verdict.mode_reason.as_ref().is_some_and(|r| r.code == eo_domain::resolve_mode::ModeReasonCode::Finished);
    result["canReview"] = json!(ctx.has("energy:flow:act").await? && (verdict.can_edit_subject || finished));
    result["applicationReview"] = json!({"state":if stale {"needs_recheck"} else if saved["state"]=="confirmed_for_handoff" && result["missingHandoffFields"].as_array().is_some_and(|a|!a.is_empty()) {"needs_completion"} else {saved["state"].as_str().unwrap_or("draft")},
       "stale":stale,"reviewedAt":saved["reviewedAt"],"reviewedBy":saved["reviewedBy"]});
    result["efTask"] = sqlx::query_scalar::<_,Value>("SELECT jsonb_build_object('id',id,'state',state,'updatedAt',updated_at,'result',result) FROM tbl_energy_ef_task WHERE organization_id=$1 AND subject_key=$2 ORDER BY id DESC LIMIT 1").bind(org).bind(if purpose=="payment"{format!("bill:{bill_id}:payment")}else{format!("bill:{bill_id}")}).fetch_optional(&mut **tx).await?.unwrap_or(Value::Null);
    result["generatedAt"] = json!(ctx.now());
    Ok(result)
}

/// Saves application preparation only. Does not approve a workflow or submit to EasyFlow.
pub async fn save_easyflow_application(core: Core,user: CurrentUser,meta: RequestMeta,path:web::Path<(i64,i64)>,body:web::Json<Value>)->ApiResult<HttpResponse>{
    let(org,bill_id)=path.into_inner();
    let ctx=gate(&core,&user,org,gates::FLOW_ACT,&meta).await?;
    let purpose=body["purpose"].as_str().unwrap_or("primary");
    let saved_key=if purpose=="payment"{"easyflowPaymentApplication"}else{"easyflowApplication"};
    let action=body["action"].as_str().unwrap_or("");
    if !["save","confirm","selectFee"].contains(&action){return Err(err(400,"invalid_application_action"));}
    let allowed=["companyCode","applicant","department","applicationDate","summary","expectedReceiptDate","paymentMethod","paymentTerms","voucherStatus","contractOption"];
    let values=body["values"].as_object().ok_or_else(||err(400,"invalid_application_values"))?;
    if values.iter().any(|(k,v)|!allowed.contains(&k.as_str())||!v.is_string()||v.as_str().unwrap().len()>4000){return Err(err(400,"invalid_application_values"));}
    let mut tx=core.pool.begin().await?;
    let initial=bills::bill_in_org(&mut tx,org,bill_id,false).await?;
    let bill_id=if purpose=="primary"{invoice_group(&mut tx,&ctx,&initial).await?.and_then(|g|g["leaderBillId"].as_i64()).unwrap_or(bill_id)}else{bill_id};
    let bill=bills::bill_in_org(&mut tx,org,bill_id,true).await?;
    let current=application_variant(&mut tx,&ctx,bill_id,purpose).await?;
    if current["canReview"]!=true{return Err(err(403,"subject_not_editable"));}
    if body["sourceRevision"]!=current["sourceRevision"]{return Err(err(409,"application_source_changed"));}
    if body["draftRevision"]!=current["draftRevision"]{return Err(err(409,"application_draft_changed"));}
    if action=="selectFee" {
        let root=&current["invoiceAttachmentPairing"];
        let selected_meter=body["meter"].as_str().unwrap_or("");
        let p=if let Some(rows)=root["members"].as_array(){
            rows.iter().find(|r|r["meter"]==selected_meter).ok_or_else(||err(409,"fee_selection_unavailable"))?
        }else{root};
        let id=body["attachmentId"].as_i64().ok_or_else(||err(400,"invalid_attachment"))?;
        if purpose!="primary" || p["state"]!="ambiguous"
            || !p["candidates"].as_array().is_some_and(|a|a.iter().any(|v|v["attachmentId"]==id))
            || !matches!(current["efTask"]["state"].as_str(),None|Some("needs_attention"|"cancelled"|"superseded")){
            return Err(err(409,"fee_selection_unavailable"));
        }
        let choice=json!({"id":id,"source":bill.source_attachment_id,"meter":p["meter"],"month":p["month"],"user":ctx.user_id(),"at":ctx.now()});
        let (key,saved_choice)=if root["members"].is_array(){
            let mut map=bill.data["selectedFeeLists"].as_object().cloned().unwrap_or_default();
            map.insert(selected_meter.to_owned(),choice);
            ("selectedFeeLists",Value::Object(map))
        }else{("selectedFeeList",choice)};
        sqlx::query("UPDATE tbl_energy_bill SET data=jsonb_set(COALESCE(data,'{}'),ARRAY[$4::text],$1),updated_at=clock_timestamp() WHERE organization_id=$2 AND id=$3").bind(saved_choice).bind(org).bind(bill_id).bind(key).execute(&mut *tx).await?;
        let result=application_snapshot(&mut tx,&ctx,bill_id).await?;
        let after=&result["invoiceAttachmentPairing"];
        let check=after["members"].as_array().and_then(|rows|rows.iter().find(|r|r["meter"]==selected_meter)).unwrap_or(after);
        if check["parts"][1]["attachmentId"]!=id {return Err(err(409,"fee_selection_unavailable"))}
        tx.commit().await?;
        return Ok(HttpResponse::Ok().insert_header(("Cache-Control","no-store")).json(result));
    }
    let before=bill.data[saved_key].clone();
    // 已確認的申請按「儲存草稿」但沒有改欄位時，保留原審核與排隊版本。
    if (action=="save" || (action=="confirm" && current["efTask"]["state"]=="queued"
        && sqlx::query_scalar::<_,bool>("SELECT EXISTS(SELECT 1 FROM tbl_energy_ef_task WHERE id=$1 AND organization_id=$2 AND state='queued' AND payload->>'draftRevision'=$3 AND payload->>'sourceRevision'=$4)")
            .bind(current["efTask"]["id"].as_i64()).bind(org).bind(current["draftRevision"].as_str()).bind(current["sourceRevision"].as_str()).fetch_one(&mut *tx).await?))
        && current["applicationReview"]["state"]=="confirmed_for_handoff"
        && values.iter().all(|(key,value)| current["fields"].as_array().is_some_and(|fields|
            fields.iter().any(|f|f["key"].as_str()==Some(key.as_str()) && f["value"]==*value))) {
        let result=if purpose=="primary"{application_snapshot(&mut tx,&ctx,bill_id).await?}else{current};
        tx.commit().await?;
        return Ok(HttpResponse::Ok().insert_header(("Cache-Control","no-store")).json(result));
    }
    // confirm：把「當下畫面上」的 10 個可編輯欄位（含案場預設值、申請日期這類自動帶入的）全部凍結進 saved.values，
    // 不然確認過的日期隔天重開又會被 fill_date_defaults 重算成新的一天（卡 20261126-0214）。
    // save：只累積使用者明確存過的值，不連帶凍結預設值。
    let mut merged = if action=="confirm" {
        let mut m = serde_json::Map::new();
        for key in allowed {
            if let Some(f)=current["fields"].as_array().and_then(|fs|fs.iter().find(|f|f["key"]==*key)) {
                if let Some(v)=f["value"].as_str() { m.insert((*key).to_string(), json!(v)); }
            }
        }
        m
    } else {
        before["values"].as_object().cloned().unwrap_or_default()
    };
    merged.extend(values.clone());
    if action=="confirm" {
        let mut proposed=current.clone();
        if let Some(fields)=proposed["fields"].as_array_mut(){for field in fields{if let Some(value)=merged.get(field["key"].as_str().unwrap_or("")){field["value"]=value.clone();}}}
        let missing=eo_domain::easyflow::missing_handoff_fields(&proposed);
        if !missing.is_empty(){return Err(err_d(422,"application_source_incomplete",json!({"missingFields":missing})));}
    }
    let next=json!({"values":merged,"sourceRevision":current["sourceRevision"],"state":if action=="confirm"{"confirmed_for_handoff"}else{"prepared"},
       "reviewedBy":if action=="confirm"{json!(ctx.user_id())}else{Value::Null},"reviewedAt":if action=="confirm"{json!(ctx.now())}else{Value::Null},"updatedBy":ctx.user_id(),"updatedAt":ctx.now()});
    sqlx::query("UPDATE tbl_energy_bill SET data=jsonb_set(COALESCE(data,'{}'::jsonb),ARRAY[$4]::text[],$1,true),updated_at=clock_timestamp() WHERE id=$2 AND organization_id=$3")
      .bind(&next).bind(bill_id).bind(org).bind(saved_key).execute(&mut *tx).await?;
    crate::audit::record(&mut tx,&ctx,crate::audit::AuditInput::new("bill.corrected",bill_id,if action=="confirm"{"確認 EasyFlow 申請草稿（未送出）"}else{"儲存 EasyFlow 申請草稿"})
      .payload(json!({"changes":{"easyflowApplication":{"from":before,"to":next}},"markReviewed":false}))).await?;
    super::ef_tasks::enqueue_bill(&mut tx,&ctx,bill_id).await?;
    let result=if purpose=="primary"{application_snapshot(&mut tx,&ctx,bill_id).await?}else{application_variant(&mut tx,&ctx,bill_id,purpose).await?};
    tx.commit().await?;
    Ok(HttpResponse::Ok().insert_header(("Cache-Control","no-store")).json(result))
}

pub async fn patch_bill(core: Core, user: CurrentUser, meta: RequestMeta, path: web::Path<(i64, i64)>, body: web::Json<Value>) -> ApiResult<HttpResponse> {
    let (org, bill_id) = path.into_inner();
    let ctx = gate(&core, &user, org, gates::FLOW_ACT, &meta).await?;
    let raw = body.into_inner();
    if let Some(dt) = raw.get("docType") {
        bills::check_doc_type(dt)?;
    }
    let input: CorrectBillInput = parse_body(&raw)?;
    let mut tx = core.pool.begin().await?;
    // 重新判定模式，只有 intake／revise 放行：前端的唯讀只是體驗，不是防線。
    let verdict = mode_for(&mut tx, &ctx, "energyBill", bill_id).await?;
    if !verdict.verdict.can_edit_subject {
        // 流程跑完（readonly＋finished）之後，仍然可以單獨標記已校對：
        // 只有 body 剛好只有 markReviewed:true 一個鍵才放行，其餘欄位一律照舊 403。
        let is_finished = verdict.verdict.mode == BillMode::Readonly
            && verdict.verdict.mode_reason.as_ref().is_some_and(|r| r.code == ModeReasonCode::Finished);
        let only_mark_reviewed = raw.as_object().is_some_and(|o| o.len() == 1 && o.get("markReviewed") == Some(&Value::Bool(true)));
        if !(is_finished && only_mark_reviewed) {
            return Err(err_d(
                403,
                "subject_not_editable",
                json!({ "mode": verdict.verdict.mode, "modeReason": verdict.verdict.mode_reason }),
            ));
        }
    }
    bills::correct(&mut tx, &ctx, bill_id, &input).await?;
    tx.commit().await?;
    let mut tx = core.pool.begin().await?;
    Ok(HttpResponse::Ok().json(bill_detail(&mut tx, &ctx, bill_id).await?))
}

pub async fn branch_preview(core: Core, user: CurrentUser, meta: RequestMeta, path: web::Path<(i64, i64)>, q: web::Query<Value>) -> ApiResult<HttpResponse> {
    let (org, bill_id) = path.into_inner();
    let ctx = gate(&core, &user, org, gates::FLOW_VIEW, &meta).await?;
    let amount = q
        .get("totalAmount")
        .and_then(Value::as_str)
        .map(super::route::js_number)
        .filter(|n| n.is_finite())
        .ok_or_else(|| err(400, "invalid_amount"))?;
    let mut tx = core.pool.begin().await?;
    let bill = bills::bill_in_org(&mut tx, org, bill_id, false).await?;
    Ok(HttpResponse::Ok().json(bills::branch_preview(&mut tx, &ctx.access, &bill, amount, ctx.today()).await?))
}

pub async fn bill_payouts(core: Core, user: CurrentUser, meta: RequestMeta, path: web::Path<(i64, i64)>) -> ApiResult<HttpResponse> {
    let (org, bill_id) = path.into_inner();
    let ctx = gate(&core, &user, org, gates::FLOW_VIEW, &meta).await?;
    let mut tx = core.pool.begin().await?;
    bills::bill_in_org(&mut tx, org, bill_id, false).await?;
    let items = bills::payouts(&mut tx, &ctx.access, bill_id).await?;
    Ok(HttpResponse::Ok().json(json!({ "items": items })))
}

pub async fn submit_bill(core: Core, user: CurrentUser, meta: RequestMeta, path: web::Path<(i64, i64)>, body: Option<web::Json<Value>>) -> ApiResult<HttpResponse> {
    let (org, bill_id) = path.into_inner();
    let ctx = gate(&core, &user, org, gates::FLOW_ACT, &meta).await?;
    let b = body_or_empty(body);
    let business_date = body_day(&b, "businessDate")?;
    let mut tx = core.pool.begin().await?;
    let execs = service::submit_bill(&mut tx, &ctx, bill_id, business_date).await?;
    tx.commit().await?;
    let first = &execs[0];
    Ok(HttpResponse::Ok().json(json!({
        "id": first.id,
        "status": first.status,
        "currentNodeKey": first.current_node_key,
        "executionIds": executions_out(&execs),
    })))
}

pub async fn match_bill(core: Core, user: CurrentUser, meta: RequestMeta, path: web::Path<(i64, i64)>, body: web::Json<Value>) -> ApiResult<HttpResponse> {
    let (org, bill_id) = path.into_inner();
    let ctx = gate(&core, &user, org, gates::FLOW_ACT, &meta).await?;
    let input: MatchStationInput = parse_body(&body)?;
    let mut tx = core.pool.begin().await?;
    let row = bills::match_station(&mut tx, &ctx, bill_id, input.station_id).await?;
    tx.commit().await?;
    Ok(HttpResponse::Ok().json(json!({ "id": row.id, "reviewStatus": row.review_status, "stationId": row.station_id })))
}

/// 指認對話框的候選清單（S4）：`hasContract` 讓前端把沒合約的案場灰掉標字。
pub async fn match_candidates(core: Core, user: CurrentUser, meta: RequestMeta, path: web::Path<(i64, i64)>, q: web::Query<Value>) -> ApiResult<HttpResponse> {
    let (org, bill_id) = path.into_inner();
    let ctx = gate(&core, &user, org, gates::FLOW_ACT, &meta).await?;
    let mut tx = core.pool.begin().await?;
    let bill = bills::bill_in_org(&mut tx, ctx.org_id(), bill_id, false).await?;
    let business_date = bill.business_date(ctx.today());
    let q = q.into_inner();
    let mut items = bills::match_candidates(&mut tx, ctx.org_id(), business_date, q_str(&q, "q").as_deref()).await?;
    let suggested:Vec<i64>=bill.data["stationNameMatch"]["candidates"].as_array().into_iter().flatten().filter_map(|v|v["id"].as_i64()).collect();
    for item in &mut items {item["nameMatchSuggested"]=json!(item["id"].as_i64().is_some_and(|id|suggested.contains(&id)));}
    items.sort_by_key(|i|!i["nameMatchSuggested"].as_bool().unwrap_or(false));
    Ok(HttpResponse::Ok().json(json!({ "items": items })))
}

/// 合約後補之後，在校對台按「重新比對」（S1）。
pub async fn rematch_bill(core: Core, user: CurrentUser, meta: RequestMeta, path: web::Path<(i64, i64)>) -> ApiResult<HttpResponse> {
    let (org, bill_id) = path.into_inner();
    let ctx = gate(&core, &user, org, gates::FLOW_ACT, &meta).await?;
    let mut tx = core.pool.begin().await?;
    bills::rematch(&mut tx, &ctx, bill_id).await?;
    tx.commit().await?;
    let mut tx = core.pool.begin().await?;
    Ok(HttpResponse::Ok().json(bill_detail(&mut tx, &ctx, bill_id).await?))
}

// ── 收件批次 ──

pub async fn create_batch(core: Core, user: CurrentUser, meta: RequestMeta, org: web::Path<i64>, body: Option<web::Json<Value>>) -> ApiResult<HttpResponse> {
    let ctx = gate(&core, &user, org.into_inner(), gates::FLOW_ACT, &meta).await?;
    let b = body_or_empty(body);
    let files = b.get("files").and_then(Value::as_array).cloned();
    let file_count = b
        .get("fileCount")
        .and_then(Value::as_i64)
        .or_else(|| files.as_ref().map(|f| f.len() as i64))
        .unwrap_or(0);
    if file_count < 1 {
        return Err(err(400, "no_files"));
    }
    if file_count > 50 {
        return Err(err_d(400, "too_many_files", json!({ "max": 50 })));
    }
    let note = b.get("note").and_then(Value::as_str);
    let mut tx = core.pool.begin().await?;
    let batch = service::create_batch(&mut tx, &ctx, file_count as i32, note).await?;
    tx.commit().await?;
    // 外部管線可以直接帶 `files[].ocrRaw`；沒有 ocrRaw 時不在這裡發明一份（那是用檔名猜辨識結果的老路）。
    let with_ocr: Vec<service::FileWithOcr> = files
        .unwrap_or_default()
        .into_iter()
        .filter(|f| f.get("ocrRaw").is_some())
        .map(|f| service::FileWithOcr {
            original_filename: f
                .get("originalFilename")
                .or_else(|| f.get("filename"))
                .and_then(Value::as_str)
                .unwrap_or("(未命名)")
                .to_string(),
            attachment_id: f.get("attachmentId").and_then(Value::as_i64),
            ocr_raw: f.get("ocrRaw").cloned().unwrap_or(Value::Null),
        })
        .collect();
    if !with_ocr.is_empty() {
        service::classify_batch(&ctx, batch.id, with_ocr).await?;
    }
    let mut tx = core.pool.begin().await?;
    Ok(HttpResponse::Ok().json(service::get_batch(&mut tx, &ctx.access, batch.id).await?))
}

pub async fn list_batches(core: Core, user: CurrentUser, meta: RequestMeta, org: web::Path<i64>, q: web::Query<Value>) -> ApiResult<HttpResponse> {
    let ctx = gate(&core, &user, org.into_inner(), gates::FLOW_VIEW, &meta).await?;
    let limit = q_num(&q, "limit")?;
    let mut tx = core.pool.begin().await?;
    let items = if q["pendingOnly"].as_str()==Some("true") {
        sqlx::query_scalar::<_,Value>("SELECT jsonb_build_object('id',b.id,'pendingCount',count(i.id)) FROM tbl_energy_ingest_batch b JOIN tbl_energy_ingest_item i ON i.batch_id=b.id WHERE b.organization_id=$1 AND b.deleted_at IS NULL AND i.deleted_at IS NULL AND i.execution_id IS NULL AND i.status NOT IN ('submitted','discarded','supporting') AND i.data->'splitDocument' IS DISTINCT FROM 'true'::jsonb GROUP BY b.id,b.submitted_at ORDER BY b.submitted_at DESC,b.id DESC").bind(ctx.org_id()).fetch_all(&mut *tx).await?
    } else {service::list_batches(&mut tx, &ctx.access, limit).await?};
    Ok(HttpResponse::Ok().json(json!({ "items": items })))
}

pub async fn get_batch(core: Core, user: CurrentUser, meta: RequestMeta, path: web::Path<(i64, i64)>) -> ApiResult<HttpResponse> {
    let (org, batch_id) = path.into_inner();
    let ctx = gate(&core, &user, org, gates::FLOW_VIEW, &meta).await?;
    {
        let mut tx = core.pool.begin().await?;
        service::batch_in_org(&mut tx, org, batch_id).await?;
    }
    // 正在辨識的話先問服務一次：結果到了就寫回，畫面不用等背景任務。
    if let Err(e) = recognition::tick_batch(&core, batch_id).await {
        log::error!("[energy][recognition] tick on read batch={batch_id}: {e}");
    }
    let mut tx = core.pool.begin().await?;
    Ok(HttpResponse::Ok().json(service::get_batch(&mut tx, &ctx.access, batch_id).await?))
}

/// 收件時的原始掃描檔（multipart 或直傳）。授權只能走組織層：execution 還不存在。檔案落地才建 item。
pub async fn upload_batch_attachment(
    core: Core,
    user: CurrentUser,
    meta: RequestMeta,
    path: web::Path<(i64, i64)>,
    req: HttpRequest,
    payload: web::Payload,
) -> ApiResult<HttpResponse> {
    let (org, batch_id) = path.into_inner();
    let ctx = gate(&core, &user, org, gates::ATTACHMENT_UPLOAD, &meta).await?;
    {
        let mut tx = core.pool.begin().await?;
        service::batch_in_org(&mut tx, org, batch_id).await?;
    }
    let incoming = staged::read_incoming(&core, &req, payload, user.id, &staged::batch_target(batch_id)).await?;
    let result = async {
        let store: &dyn AttachmentStore = &core.storage;
        let row = attachments::upload(
            &ctx,
            store,
            UploadInput {
                owner: Owner::Batch(batch_id),
                bytes: incoming.bytes.clone(),
                original_filename: incoming.file_name.clone(),
                mime_type: incoming.content_type.clone(),
                task_id: None,
                role: Some("source".into()),
                note: None,
                supersedes_attachment_id: None,
            },
        )
        .await?;
        let mut tx = core.pool.begin().await?;
        let item = service::register_uploaded_file(&mut tx, &ctx, batch_id, row.id, &row.original_filename).await?;
        tx.commit().await?;
        Ok::<_, eo_platform::error::ApiError>((row, item))
    }
    .await;
    staged::finish(&core, &incoming).await;
    let (row, item) = result?;
    Ok(HttpResponse::Ok().json(json!({
        "id": row.id,
        "originalFilename": row.original_filename,
        "size": row.size,
        "mimeType": row.mime_type,
        "itemId": item.id,
    })))
}

pub async fn recognize(core: Core, user: CurrentUser, meta: RequestMeta, path: web::Path<(i64, i64)>, body: Option<web::Json<Value>>) -> ApiResult<HttpResponse> {
    let (org, batch_id) = path.into_inner();
    let ctx = gate(&core, &user, org, gates::FLOW_ACT, &meta).await?;
    let passwords = recognition::parse_passwords(&body_or_empty(body))?;
    let outcome = recognition::recognize_batch(&ctx, batch_id, &passwords).await?;
    let mut v = serde_json::to_value(&outcome).unwrap_or_else(|_| json!({}));
    // 讓畫面可以直接說「這個環境沒有接辨識服務」。
    v["configured"] = json!(recognition::client(&core).is_some());
    let mut tx = core.pool.begin().await?;
    v["batch"] = service::get_batch(&mut tx, &ctx.access, batch_id).await?;
    Ok(HttpResponse::Ok().json(v))
}

pub async fn patch_item(core: Core, user: CurrentUser, meta: RequestMeta, path: web::Path<(i64, i64)>, body: web::Json<Value>) -> ApiResult<HttpResponse> {
    let (org, item_id) = path.into_inner();
    let ctx = gate(&core, &user, org, gates::FLOW_ACT, &meta).await?;
    let b = body.into_inner();
    let input = service::PatchItem {
        doc_type: b.get("docType").and_then(Value::as_str).map(String::from),
        workflow_key: b.get("workflowKey").and_then(Value::as_str).map(String::from),
        installment_id: body_id(&b, "installmentId")?,
    };
    let mut tx = core.pool.begin().await?;
    let row = service::patch_item(&mut tx, &ctx, item_id, &input).await?;
    tx.commit().await?;
    Ok(HttpResponse::Ok().json(json!({
        "id": row.id,
        "status": row.status,
        "docType": row.doc_type,
        "workflowKey": row.workflow_key,
        "billId": row.bill_id,
        "installmentId": row.installment_id,
    })))
}

/// 外部管線把辨識結果灌回已上傳的那一份：與服務回來時同一條路，但信任來源不同，另記稽核。
pub async fn supply_recognition(core: Core, user: CurrentUser, meta: RequestMeta, path: web::Path<(i64, i64)>, body: web::Json<Value>) -> ApiResult<HttpResponse> {
    let (org, item_id) = path.into_inner();
    let ctx = gate(&core, &user, org, gates::FLOW_ACT, &meta).await?;
    let b = body.into_inner();
    let Some(ocr_raw) = b.get("ocrRaw") else { return Err(err(400, "ocr_raw_required")) };
    let mut tx = core.pool.begin().await?;
    let item = service::apply_recognition_to_item(&mut tx, &ctx, item_id, ocr_raw).await?;
    crate::audit::record(
        &mut tx,
        &ctx,
        crate::audit::AuditInput::new(
            "ingest.recognition_supplied",
            item.id,
            format!("外部管線提供了「{}」的辨識結果", item.original_filename.clone().unwrap_or_default()),
        )
        .label(item.original_filename.clone().unwrap_or_else(|| format!("#{}", item.id)))
        .payload(json!({
            "itemId": item.id,
            "batchId": item.batch_id,
            "docType": item.doc_type.clone().unwrap_or_else(|| "unclassified".into()),
            "billId": item.bill_id,
            "status": item.status,
        })),
    )
    .await?;
    tx.commit().await?;
    let mut tx = core.pool.begin().await?;
    Ok(HttpResponse::Ok().json(service::get_batch(&mut tx, &ctx.access, item.batch_id).await?))
}

pub async fn submit_item(core: Core, user: CurrentUser, meta: RequestMeta, path: web::Path<(i64, i64)>, body: Option<web::Json<Value>>) -> ApiResult<HttpResponse> {
    let (org, item_id) = path.into_inner();
    let ctx = gate(&core, &user, org, gates::FLOW_ACT, &meta).await?;
    let b = body_or_empty(body);
    let business_date = body_day(&b, "businessDate")?;
    let mut tx = core.pool.begin().await?;
    let execs = service::submit_item(&mut tx, &ctx, item_id, business_date).await?;
    tx.commit().await?;
    let first = &execs[0];
    Ok(HttpResponse::Ok().json(json!({
        "executionId": first.id,
        "subjectType": first.subject_type,
        "subjectId": first.subject_id,
        "executionIds": executions_out(&execs),
    })))
}

pub async fn discard_item(core: Core, user: CurrentUser, meta: RequestMeta, path: web::Path<(i64, i64)>, body: Option<web::Json<Value>>) -> ApiResult<HttpResponse> {
    let (org, item_id) = path.into_inner();
    let ctx = gate(&core, &user, org, gates::FLOW_ACT, &meta).await?;
    let b = body_or_empty(body);
    let mut tx = core.pool.begin().await?;
    let row = service::discard_item(&mut tx, &ctx, item_id, b.get("reason").and_then(Value::as_str)).await?;
    tx.commit().await?;
    Ok(HttpResponse::Ok().json(json!({ "id": row.id, "status": row.status })))
}

pub async fn recognition_status(core: Core, user: CurrentUser, meta: RequestMeta, org: web::Path<i64>) -> ApiResult<HttpResponse> {
    gate(&core, &user, org.into_inner(), gates::FLOW_VIEW, &meta).await?;
    Ok(HttpResponse::Ok().json(recognition::status(&core).await))
}

/// Preserve explicit original-message dates, never substitute upload time.
pub async fn set_mail_source(core:Core,user:CurrentUser,meta:RequestMeta,path:web::Path<(i64,i64)>,body:web::Json<Value>)->ApiResult<HttpResponse>{
 let(org,id)=path.into_inner();let _ctx=gate(&core,&user,org,gates::FLOW_ACT,&meta).await?;
 let sources=super::mail_dates::normalize(&body["mailSources"])?;
 let mut tx=core.pool.begin().await?;service::batch_in_org(&mut tx,org,id).await?;
 sqlx::query("UPDATE tbl_energy_ingest_batch SET data=jsonb_set(data,'{mailSources}',(SELECT COALESCE(jsonb_agg(DISTINCT x),'[]'::jsonb) FROM jsonb_array_elements(COALESCE(data->'mailSources','[]'::jsonb) || $2::jsonb) x)) WHERE id=$1").bind(id).bind(sources).execute(&mut *tx).await?;
 tx.commit().await?;Ok(HttpResponse::Ok().json(json!({"updated":true})))
}
