//! One saved rental handoff per station/rule/cycle. Never authorizes payment.
use actix_web::{web, HttpResponse};
use eo_platform::{auth::CurrentUser, core::CoreRef, error::ApiResult};
use crate::{gates, common::{err, err_d, Ctx, RequestMeta}, audit::{self, AuditInput}};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
const FIELDS: &[&str] = &["companyCode","companyName","applicant","department","applicationDate","summary","paymentMethod","paymentDate","contractOption","voucherStatus"];
#[cfg(test)] mod readiness_audit { include!("readiness_audit_test.rs"); }

#[cfg(test)] mod actor_default_tests {
 use super::*;
 #[test] fn old_unknown_invoice_timing_does_not_hide_known_original_voucher(){
  let mut item=json!({"ruleId":1,"periodStart":"2026-08-01","periodEnd":"2026-08-31","invoiceTiming":"before","voucherStatus":"有，發票 FD79767774"});
  let data=json!({"rentApplications":[{"ruleId":1,"periodStart":"2026-08-01","periodEnd":"2026-08-31","invoiceTiming":"unknown","fields":{}}]});
  apply(&mut item,&data,true);
  assert_eq!(item["application"]["fields"]["voucherStatus"],"有，發票 FD79767774");
  assert_eq!(item["invoiceTiming"],"before");
 }
 #[test] fn rental_uses_confirmed_operator_and_preserves_saved_override(){
  let mut item=json!({"ruleId":1,"periodStart":"2026-01-01","periodEnd":"2026-06-30"});
  apply(&mut item,&json!({}),true);
  assert_eq!(item["application"]["fields"]["applicant"],"JVSS02");
  assert_eq!(item["application"]["fields"]["department"],"J03102");
  assert!(item["application"]["fields"]["paymentDate"].is_null());
  apply(&mut item,&json!({"easyflowDefaults":{"applicant":"CUSTOM"}}),true);
  assert_eq!(item["application"]["fields"]["applicant"],"CUSTOM");
 }
 #[test] fn linked_active_voucher_fills_before_invoice_without_manual_text(){
  let mut item=json!({"ruleId":1,"invoiceTiming":"before","voucherAttachments":[{"id":9,"status":"active"}]});
  apply(&mut item,&json!({}),true);
  assert_eq!(item["application"]["fields"]["voucherStatus"],"有，發票／收據");
  let mut empty=json!({"ruleId":1,"invoiceTiming":"before","voucherAttachments":[]});
  apply(&mut empty,&json!({}),true);assert!(empty["application"]["fields"]["voucherStatus"].is_null());
 }
 #[test] fn institution_receipt_later_is_not_renamed_invoice(){
  let mut item=json!({"invoiceTiming":"later","voucherStatus":"無，後補"});
  apply(&mut item,&json!({}),true);
  assert_eq!(item["application"]["fields"]["voucherStatus"],"無，後補");
 }
}
fn same_cycle(a:&Value,b:&Value)->bool { ["ruleId","periodStart","periodEnd"].iter().all(|k|a[k]==b[k]) }
fn revision(item:&Value,defaults:&Value)->String {let mut source=item.clone();if let Some(o)=source.as_object_mut(){o.remove("voucherAttachments");o.remove("financeSummary");o.remove("efTask");o.remove("availableVoucherAttachments");o.remove("autoVoucherAttachmentIds");}format!("{:x}",Sha256::digest(serde_json::to_vec(&json!(["rental-form.v2",source,defaults])).unwrap()))}
fn voucher_revision(v:&Value)->String {format!("{:x}",Sha256::digest(serde_json::to_vec(v).unwrap()))}
async fn attach_vouchers(ctx:&Ctx,item:&mut Value,data:&Value)->ApiResult<()> {
 let mut ids:Vec<i64>=data["rentApplications"].as_array().and_then(|a|a.iter().find(|d|same_cycle(item,d))).and_then(|d|d["voucherAttachmentIds"].as_array()).map(|a|a.iter().filter_map(Value::as_i64).collect()).unwrap_or_default();
 if ids.is_empty(){if let Some(filename)=item["verifiedVoucherFilename"].as_str(){
  let found:Vec<i64>=sqlx::query_scalar("SELECT DISTINCT a.id FROM tbl_energy_attachment a JOIN mn_energy_contract_station cs ON cs.contract_id=a.contract_id WHERE cs.station_id=$1 AND cs.deleted_at IS NULL AND a.organization_id=$2 AND a.deleted_at IS NULL AND a.status='active' AND a.original_filename=$3").bind(item["stationId"].as_i64()).bind(ctx.org_id()).bind(filename).fetch_all(&ctx.core.pool).await?;
  if found.len()==1{ids=found;item["autoVoucherAttachmentIds"]=json!(ids);}
 }}
 let rows:Vec<Value>=sqlx::query_scalar("SELECT jsonb_build_object('id',id,'originalFilename',original_filename,'hash',hash,'status',status) FROM tbl_energy_attachment WHERE id=ANY($1) AND organization_id=$2 AND deleted_at IS NULL ORDER BY id").bind(ids).bind(ctx.org_id()).fetch_all(&ctx.core.pool).await?;
 item["voucherAttachments"]=json!(rows);Ok(())
}
fn apply(item:&mut Value,data:&Value,can_review:bool){
 let source=revision(item,&data["easyflowDefaults"]);
 let saved=data["rentApplications"].as_array().and_then(|a|a.iter().find(|d|same_cycle(item,d))).cloned().unwrap_or(Value::Null);
 let timing=saved["invoiceTiming"].as_str().filter(|s|["before","later"].contains(s)).or(item["invoiceTiming"].as_str()).unwrap_or("unknown").to_string();
 // A declared invoice arrangement is evidence in its own right; a missing tax ID
 // must not hide a known "invoice later" instruction.
 let voucher=if item["payeeKind"]=="individual" {json!("有，租金計算表")}
  else if timing=="later" {if item["invoiceTiming"]=="later" && item["voucherStatus"].as_str().is_some_and(|s|!s.trim().is_empty()){item["voucherStatus"].clone()}else{json!("無，發票後補")}}
  else if timing=="before" && item["voucherAttachments"].as_array().is_some_and(|a|a.iter().any(|v|v["status"]=="active")) && !item["voucherStatus"].as_str().is_some_and(|s|s.starts_with("有")) {json!("有，發票／收據")}
  else if saved["invoiceTiming"].as_str().filter(|s|["before","later"].contains(s)).is_some_and(|s|Some(s)!=item["invoiceTiming"].as_str()) {Value::Null}
  else {item["voucherStatus"].clone()};
 let mail_date=item["mailReceivedDate"].as_str().and_then(super::mail_dates::day).and_then(|d|d.checked_add_signed(chrono::Duration::days(10))).map(|d|json!(d.to_string())).unwrap_or(Value::Null);
 let mut fields=serde_json::Map::new();
 // 逐欄來源（2026-12-08 欄位分級）：draft＝本期草稿、stationDefault＝案場 EF 預設、system＝依規則／週期產生、
 // confirmedActor＝已確認的 EF 承辦帳號；畫面據此分辨「本次修改」與「案場預設」。不影響 sourceRevision。
 let mut sources=serde_json::Map::new();
 let filled=|v:&&Value|v.as_str().is_some_and(|s|!s.trim().is_empty());
 for &key in FIELDS {
  let generated=if key=="voucherStatus" {Some(&voucher)}else if key=="paymentDate" && !item["paymentDate"].is_string(){Some(&mail_date)}else{item.get(key)};
  let fallback=[("stationDefault",data["easyflowDefaults"].get(key)),("system",generated)].into_iter()
   .find_map(|(kind,v)|v.filter(filled).map(|v|(kind,v.clone())))
   .or_else(||eo_domain::easyflow::confirmed_actor_default("rent",key).map(|s|("confirmedActor",json!(s))));
  let draft=saved["fields"].get(key).filter(filled).cloned();
  let (kind,value)=match (draft,fallback) {
   // 草稿裡存了與預設相同的值（改版前畫面存草稿會連預設一起存；確認時也會凍結全部值）：
   // 值已固定在本期、之後不跟隨預設變動，所以標「<來源>Saved」，畫面顯示「同預設值（本期已存）」。
   (Some(d),Some((k,f))) if d.as_str().map(str::trim)==f.as_str().map(str::trim)=>(json!(format!("{k}Saved")),d),
   (Some(d),_)=>(json!("draft"),d),
   (None,Some((k,f)))=>(json!(k),f),
   (None,None)=>(Value::Null,Value::Null),
  };
  fields.insert(key.into(),value);sources.insert(key.into(),kind);
 }
 if item["agencyProject"].is_string(){
  for k in ["companyCode","companyName","summary","voucherStatus"]{fields.insert(k.into(),item[k].clone());sources.insert(k.into(),json!("system"));}
 }
 let missing:Vec<_>=FIELDS.iter().filter(|k|!fields[**k].as_str().is_some_and(|v|!v.trim().is_empty())).copied().collect();
 let stale=saved.is_object()&&(saved["sourceRevision"]!=source || (saved["voucherRevision"].is_string()&&saved["voucherRevision"]!=voucher_revision(&item["voucherAttachments"])));
 let vouchers_available=saved["voucherAttachmentIds"].as_array().into_iter().flatten().all(|id|item["voucherAttachments"].as_array().is_some_and(|rows|rows.iter().any(|r|r["id"]==*id&&r["status"]=="active")));
 let mut confirmation_blockers=Vec::new();if !confirmable(item){confirmation_blockers.push("租金規則、金額或來源尚未確認");}if !vouchers_available{confirmation_blockers.push("憑證附件缺漏或已換版");}
 if !stale&&saved["groupAdjustment"].is_object(){item["groupAdjustment"]=saved["groupAdjustment"].clone();}
 if !stale && saved["adjustment"].is_object() {
  let adj=&saved["adjustment"];
  item["adjustment"]=adj.clone();
  item["grossRent"]=adj["finalAmount"].clone();
  item["formulaSummary"]=json!(format!("{} 本期原額 {} 元，尾差 {} 元，調整後 {} 元（{}）",item["formulaSummary"].as_str().unwrap_or(""),adj["original"].as_str().unwrap_or(""),adj["delta"],adj["finalAmount"].as_str().unwrap_or(""),adj["reason"].as_str().unwrap_or("")));
  item.as_object_mut().unwrap().remove("financeSummary");
 }
 item["invoiceTiming"]=json!(timing);
 item["application"]=json!({"fields":fields,"fieldSources":sources,"missingFields":missing,"sourceRevision":source,"draftRevision":saved["draftRevision"].as_u64().unwrap_or(0),"state":if stale{"stale"}else{saved["state"].as_str().unwrap_or("draft")},"stale":stale,"canReview":can_review,"canConfirm":can_review&&confirmable(item)&&vouchers_available,"confirmationBlockers":confirmation_blockers,"voucherDueDate":saved["voucherDueDate"],"invoiceTiming":timing,"voucherAttachmentIds":saved["voucherAttachmentIds"].as_array().filter(|a|!a.is_empty()).cloned().or_else(||item["autoVoucherAttachmentIds"].as_array().cloned()).unwrap_or_default(),"confirmedBy":if stale{Value::Null}else{saved["confirmedBy"].clone()},"confirmedAt":if stale{Value::Null}else{saved["confirmedAt"].clone()},"paymentAllowed":false});
 item["paymentAllowed"]=json!(false);
}
fn apply_for_today(item:&mut Value,data:&Value,can_review:bool,today:chrono::NaiveDate){
 apply(item,data,can_review);
 // Date defaults are applied after the source hash, matching electricity drafts.
 // A new calendar day alone must not invalidate a saved confirmation.
 if item["application"]["fields"]["applicationDate"].is_null(){
  item["application"]["fields"]["applicationDate"]=json!(today.to_string());
  item["application"]["fieldSources"]["applicationDate"]=json!("today");
  if let Some(missing)=item["application"]["missingFields"].as_array_mut(){missing.retain(|v|v!="applicationDate");}
 }
}
async fn can_review(ctx:&Ctx)->ApiResult<bool>{
 if !ctx.has("energy:flow:act").await? {return Ok(false)}
 if ctx.access.is_super_user()||ctx.has("energy:flow:admin").await? {return Ok(true)}
 let allowed:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM mn_energy_department_member m JOIN tbl_energy_department d ON d.id=m.department_id WHERE d.organization_id=$1 AND d.key=$2 AND d.deleted_at IS NULL AND m.deleted_at IS NULL AND m.user_id=$3)").bind(ctx.org_id()).bind(eo_domain::workflow_defs::DEPT_RENT_REVIEW).bind(ctx.user_id()).fetch_one(&ctx.core.pool).await?;
 Ok(allowed)
}
async fn display_context(ctx:&Ctx,sid:i64,item:&mut Value)->ApiResult<()> {
 let available:Vec<Value>=sqlx::query_scalar("SELECT jsonb_build_object('id',a.id,'originalFilename',a.original_filename) FROM tbl_energy_attachment a WHERE a.organization_id=$1 AND a.deleted_at IS NULL AND a.status='active' AND (a.rent_station_id=$2 OR a.contract_id IN (SELECT c.id FROM tbl_energy_contract c JOIN mn_energy_contract_station cs ON cs.contract_id=c.id WHERE cs.station_id=$2 AND c.organization_id=$1 AND c.deleted_at IS NULL AND cs.deleted_at IS NULL) OR a.id IN (SELECT source_attachment_id FROM tbl_energy_bill WHERE station_id=$2 AND organization_id=$1 AND deleted_at IS NULL) OR a.execution_id IN (SELECT id FROM tbl_energy_workflow_execution WHERE station_id=$2 AND organization_id=$1)) ORDER BY a.id DESC").bind(ctx.org_id()).bind(sid).fetch_all(&ctx.core.pool).await?;
 item["availableVoucherAttachments"]=if item["agencyProject"].is_string(){
  json!(sqlx::query_scalar::<_,Value>("SELECT jsonb_build_object('id',id,'originalFilename',original_filename) FROM tbl_energy_attachment WHERE organization_id=$1 AND rent_station_id=$2 AND status='active' AND deleted_at IS NULL ORDER BY id DESC").bind(ctx.org_id()).bind(sid).fetch_all(&ctx.core.pool).await?)
 }else{json!(available)};
 item["efTask"]=sqlx::query_scalar::<_,Value>("SELECT jsonb_build_object('state',state,'updatedAt',updated_at,'stage',result->>'stage','receipt',result#>>'{submission,receipt}') FROM tbl_energy_ef_task WHERE organization_id=$1 AND payload->>'kind'='rent' AND (payload->'stationId'=$2 OR payload->'rental'->'stationIds' @> jsonb_build_array($2::jsonb)) AND payload->'periodStart'=$3 AND payload->'periodEnd'=$4 AND ((payload->'ruleId'=$5 AND NOT (payload->'rental' ? 'components')) OR EXISTS (SELECT 1 FROM jsonb_array_elements(payload#>'{rental,components}') c WHERE c->'stationId'=$2 AND c->'ruleId'=$5)) ORDER BY id DESC LIMIT 1").bind(ctx.org_id()).bind(json!(sid)).bind(&item["periodStart"]).bind(&item["periodEnd"]).bind(&item["ruleId"]).fetch_optional(&ctx.core.pool).await?.unwrap_or(Value::Null);
 Ok(())
}
pub async fn decorate_items(ctx:&Ctx,sid:i64,station:&Value,items:&mut [Value])->ApiResult<()> {
 let review=can_review(ctx).await?;
 // canEdit：能不能存草稿（後端 save 的門檻是 energy:flow:act）；唯讀角色不顯示任何輸入入口。
 let edit=ctx.has("energy:flow:act").await?;
 for item in items {super::mail_dates::attach(ctx,item).await?;attach_vouchers(ctx,item,&station["data"]).await?;apply_for_today(item,&station["data"],review,ctx.today());item["application"]["canEdit"]=json!(edit);display_context(ctx,sid,item).await?;}
 Ok(())
}
/// 存草稿只累積承辦明確送出的欄（含 null／空白＝清空，之後回到案場預設或系統值），
/// 不把畫面上由預設帶入的值凍結成草稿；確認時才把當下全部值凍結（與電費申請相同語意）。
fn merge_fields(action:&str,resolved:&Value,previous:&Value,body:&serde_json::Map<String,Value>)->serde_json::Map<String,Value> {
 let mut merged=if action=="confirm" {resolved.as_object().cloned().unwrap_or_default()} else {previous.as_object().cloned().unwrap_or_default()};
 merged.extend(body.clone());
 merged
}
fn confirmable(item:&Value)->bool {
 (item["inputMethod"]!="autoBills"||item["status"]=="confirmed"||item["historicalRuleConfirmed"]==true||item["amountReadyForReview"]==true) && item["grossRent"].as_str().is_some_and(|v| v.parse::<rust_decimal::Decimal>().is_ok()) && ["issues","sourceBlockers"].iter().all(|k|item[*k].as_array().is_none_or(|a|a.is_empty()))
}
// 重複確認同一份內容沿用版本，避免重新排入相同 EF 任務。
fn adjustment_value(item:&Value,delta:i64,reason:&str)->ApiResult<Value>{
 use rust_decimal::Decimal;
 if !confirmable(item)||item["historicalPayment"].is_object()||item["agencyProject"].is_string()||item["paymentGroup"].is_object(){return Err(err(422,"rent_adjustment_not_applicable"))}
 let value=item["grossRent"].as_str().and_then(|s|s.parse::<Decimal>().ok()).and_then(|n|n.checked_add(Decimal::from(delta))).filter(|n|*n>Decimal::ZERO).ok_or_else(||err(422,"rent_adjustment_invalid"))?;
 Ok(json!({"original":item["grossRent"],"delta":delta,"reason":reason,"finalAmount":value.normalize().to_string()}))
}
fn preserve_unchanged_confirmation(previous:&Value,next:Value)->Value {
 let keys=["groupAdjustment","adjustment","ruleId","periodStart","periodEnd","fields","sourceRevision","voucherDueDate","invoiceTiming","voucherAttachmentIds","voucherRevision"];
 if previous["state"]=="dataConfirmed" && next["state"]=="dataConfirmed" && keys.iter().all(|k|previous[*k]==next[*k]) {previous.clone()} else {next}
}
pub async fn save(core:web::Data<CoreRef>,user:CurrentUser,meta:RequestMeta,path:web::Path<(i64,i64)>,body:web::Json<Value>)->ApiResult<HttpResponse>{
 let(org,sid)=path.into_inner();let access=core.rbac.authorize_org(&user,org,gates::FLOW_ACT).await?;let ctx=Ctx::new(&core,access,&meta);
 let action=body["action"].as_str().filter(|s|["save","confirm"].contains(s)).ok_or_else(||err(400,"invalid_application_action"))?;
 let fields=body["fields"].as_object().ok_or_else(||err(400,"invalid_application_fields"))?;
 if fields.iter().any(|(k,v)|!FIELDS.contains(&k.as_str())||(!v.is_null()&&!v.is_string())||v.as_str().is_some_and(|s|s.len()>4000)){return Err(err(400,"invalid_application_fields"))}
 let timing=body["invoiceTiming"].as_str().filter(|s|["unknown","before","later"].contains(s)).ok_or_else(||err(400,"invalid_invoice_timing"))?;
 if body.get("voucherDueDate").is_some_and(|v|!v.is_null()&&!v.as_str().is_some_and(|s|crate::common::parse_day(s).is_some())){return Err(err(400,"invalid_voucher_due_date"))}
 let review=can_review(&ctx).await?;
 if action=="confirm"&&!review{return Err(err(403,"rent_review_group_required"))}
 let mut tx=core.pool.begin().await?;
 sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))").bind(format!("rent-approval:{}",org)).execute(&mut *tx).await?;
 let mut station:Value=sqlx::query_scalar("SELECT jsonb_build_object('id',id,'name',name,'customerNumber',customer_number,'data',data) FROM tbl_energy_station WHERE id=$1 AND organization_id=$2 AND deleted_at IS NULL FOR UPDATE").bind(sid).bind(org).fetch_optional(&mut *tx).await?.ok_or_else(||err(404,"station_not_found"))?;
 // Stabilize existing source rows while the snapshot is calculated and saved.
 sqlx::query("SELECT id FROM tbl_energy_bill WHERE station_id=$1 AND organization_id=$2 FOR SHARE").bind(sid).bind(org).fetch_all(&mut *tx).await?;
 sqlx::query("SELECT id FROM tbl_energy_station_rent_rule WHERE station_id=$1 AND organization_id=$2 FOR SHARE").bind(sid).bind(org).fetch_all(&mut *tx).await?;
 let from=body["periodStart"].as_str().and_then(crate::common::parse_day).ok_or_else(||err(400,"invalid_rent_period"))?;
 let to=body["periodEnd"].as_str().and_then(crate::common::parse_day).ok_or_else(||err(400,"invalid_rent_period"))?;
 if from>to{return Err(err(400,"invalid_rent_period"))}
 let items=super::rent_payment::station_items(&core,org,sid,&station,Some((from,to))).await?;
 let mut item=items.into_iter().find(|i|same_cycle(i,&body)).ok_or_else(||err(404,"rent_cycle_not_found"))?;
 if !item["periodStart"].is_string()||!item["periodEnd"].is_string(){return Err(err(422,"rent_cycle_required"))}
 super::mail_dates::attach(&ctx,&mut item).await?;attach_vouchers(&ctx,&mut item,&station["data"]).await?;let mut raw=item.clone();apply_for_today(&mut item,&station["data"],review,ctx.today());
 if body["sourceRevision"]!=item["application"]["sourceRevision"]{return Err(err(409,"application_source_changed"))}
 if body["draftRevision"]!=item["application"]["draftRevision"]{return Err(err(409,"application_draft_changed"))}
 if action=="confirm"&&!confirmable(&raw){return Err(err_d(422,"rent_sources_incomplete",json!({"issues":raw["issues"],"sourceBlockers":raw["sourceBlockers"]})))}
 if action=="confirm" {for line in raw["lines"].as_array().into_iter().flatten(){if let Some(id)=line["attachmentId"].as_i64(){crate::attachments::service::attachment_in_org(&mut tx,org,id).await?;}}}
 let ids=body.get("voucherAttachmentIds").unwrap_or(&item["application"]["voucherAttachmentIds"]).as_array().ok_or_else(||err(400,"invalid_voucher_attachments"))?;
 if ids.len()>100{return Err(err(400,"invalid_voucher_attachments"))}
 if raw["agencyProject"].is_string(){
  if action=="confirm"&&ids.len()==1{
   let used:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM tbl_energy_station s CROSS JOIN LATERAL jsonb_array_elements(s.data->'rentApplications') d JOIN tbl_energy_attachment a ON (d->'voucherAttachmentIds') @> jsonb_build_array(a.id) WHERE s.organization_id=$1 AND d->>'state'='dataConfirmed' AND a.organization_id=$1 AND a.hash=(SELECT hash FROM tbl_energy_attachment WHERE organization_id=$1 AND id=$2) AND NOT(s.id=$3 AND d->'ruleId'=$4 AND d->'periodStart'=$5 AND d->'periodEnd'=$6))").bind(org).bind(ids[0].as_i64()).bind(sid).bind(&item["ruleId"]).bind(&item["periodStart"]).bind(&item["periodEnd"]).fetch_one(&mut *tx).await?;
   if used{return Err(err(422,"agency_invoice_already_used"))}
  }
  if timing!="before" || ids.len()>1 || (action=="confirm"&&ids.len()!=1){return Err(err(422,"agency_invoice_required"))}
  if let Some(id)=ids.first(){
   let valid:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM tbl_energy_attachment a WHERE a.id=$1 AND a.organization_id=$2 AND a.rent_station_id=$3 AND a.status='active' AND a.deleted_at IS NULL AND a.mime_type='application/pdf')").bind(id.as_i64()).bind(org).bind(sid).fetch_one(&mut *tx).await?;
   if !valid{return Err(err(422,"agency_invoice_invalid"))}
  }
 }
 let mut voucher_rows=Vec::new();
 for id in ids {let id=id.as_i64().filter(|n|*n>0).ok_or_else(||err(400,"invalid_voucher_attachments"))?;let row=crate::attachments::service::attachment_in_org(&mut tx,org,id).await?;if action=="confirm"&&row.status!="active"{return Err(err(422,"voucher_attachment_unavailable"))}voucher_rows.push(json!({"id":row.id,"originalFilename":row.original_filename,"hash":row.hash,"status":row.status}));}
 voucher_rows.sort_by_key(|r|r["id"].as_i64());voucher_rows.dedup_by_key(|r|r["id"].as_i64());raw["voucherAttachments"]=json!(voucher_rows);
 let previous=station["data"]["rentApplications"].as_array().and_then(|a|a.iter().find(|d|same_cycle(d,&item))).map(|d|d["fields"].clone()).unwrap_or(Value::Null);
 let mut merged=merge_fields(action,&item["application"]["fields"],&previous,fields);
 if raw["agencyProject"].is_string(){for k in ["companyCode","companyName","summary","voucherStatus"]{merged.insert(k.into(),raw[k].clone());}}
 let before=station["data"]["rentApplications"].as_array().cloned().unwrap_or_default();let mut drafts=before.clone();drafts.retain(|d|!same_cycle(d,&item));
 let prior=before.iter().find(|d|same_cycle(d,&item)).unwrap_or(&Value::Null);
 let mut group_adjustment=if item["application"]["stale"]==true{Value::Null}else{prior["groupAdjustment"].clone()};
 let mut adjustment=if item["application"]["stale"]==true{Value::Null}else{prior["adjustment"].clone()};
 if let Some(request)=body.get("adjustment"){
  if !review{return Err(err(403,"rent_review_group_required"))}
  if request.is_null(){adjustment=Value::Null;group_adjustment=Value::Null;}
  else{
   let reason=request["reason"].as_str().map(str::trim).filter(|r|!r.is_empty()&&r.len()<=1200).ok_or_else(||err(422,"rent_adjustment_reason_required"))?;
   let delta=request["delta"].as_i64().filter(|d|*d!=0).ok_or_else(||err(422,"rent_adjustment_invalid"))?;
   if raw["paymentGroup"].is_object(){
    let mut all=super::rent_groups::collect(&ctx,&raw,None).await?;
    if super::rent_groups::leader(&all)!=Some(sid)||all.iter().any(|i|i["historicalPayment"].is_object()||!confirmable(i)){return Err(err(422,"rent_group_adjustment_unavailable"))}
    for i in &mut all{i.as_object_mut().unwrap().remove("groupAdjustment");}
    let mut base=super::rent_groups::preview(all).map_err(|_|err(422,"rent_group_adjustment_unavailable"))?;
    base["paymentGroup"]=Value::Null;
    group_adjustment=adjustment_value(&base,delta,reason)?;
    group_adjustment["by"]=json!(ctx.user_id());group_adjustment["at"]=json!(ctx.now());
   }else{
   adjustment=adjustment_value(&raw,delta,reason)?;
   if adjustment["delta"]==prior["adjustment"]["delta"]&&adjustment["reason"]==prior["adjustment"]["reason"]&&adjustment["original"]==prior["adjustment"]["original"]{adjustment=prior["adjustment"].clone();}
   else{adjustment["by"]=json!(ctx.user_id());adjustment["at"]=json!(ctx.now());}
   }
  }
 }
 let saved=json!({"groupAdjustment":group_adjustment,"adjustment":adjustment,"ruleId":item["ruleId"],"periodStart":item["periodStart"],"periodEnd":item["periodEnd"],"fields":merged,"sourceRevision":item["application"]["sourceRevision"],"draftRevision":item["application"]["draftRevision"].as_u64().unwrap_or(0)+1,"voucherDueDate":body.get("voucherDueDate").cloned().unwrap_or_else(||item["application"]["voucherDueDate"].clone()),"invoiceTiming":timing,"voucherAttachmentIds":ids,"voucherRevision":voucher_revision(&raw["voucherAttachments"]),"state":if action=="confirm"{"dataConfirmed"}else{"draft"},"confirmedBy":if action=="confirm"{json!(ctx.user_id())}else{Value::Null},"confirmedAt":if action=="confirm"{json!(ctx.now())}else{Value::Null},"updatedBy":ctx.user_id(),"updatedAt":ctx.now()});
 let saved=preserve_unchanged_confirmation(prior,saved);
 drafts.push(saved.clone());
 sqlx::query("UPDATE tbl_energy_station SET data=jsonb_set(COALESCE(data,'{}'::jsonb),'{rentApplications}',$1,true),updated_at=clock_timestamp() WHERE id=$2 AND organization_id=$3").bind(json!(drafts)).bind(sid).bind(org).execute(&mut *tx).await?;
 audit::record(&mut tx,&ctx,AuditInput::new("station.rent_application_saved",sid,"儲存租金交接資料（非 EF 送出或付款核可）").payload(json!({"action":action,"before":before,"application":saved}))).await?;
 station["data"]["rentApplications"]=json!(drafts);item=raw;apply_for_today(&mut item,&station["data"],review,ctx.today());
 if action=="confirm" {item["handoff"]=super::ef_tasks::enqueue_rent_period(&mut tx,&ctx,sid,&station,&item).await?;}
 tx.commit().await?;
 item["application"]["canEdit"]=json!(true);
 display_context(&ctx,sid,&mut item).await?;
 super::rent_groups::attach_previews(&ctx,std::slice::from_mut(&mut item)).await?;
 Ok(HttpResponse::Ok().insert_header(("Cache-Control","no-store")).json(item))
}
#[cfg(test)]mod tests{
 use super::*;
 #[test]fn unchanged_confirmation_keeps_revision_and_original_reviewer(){
  let previous=json!({"ruleId":1,"periodStart":"2026-10-01","periodEnd":"2026-10-31","state":"dataConfirmed","fields":{"paymentDate":"2026-11-10","summary":"財務修改"},"sourceRevision":"source1","voucherRevision":"v1","invoiceTiming":"later","voucherAttachmentIds":[7],"draftRevision":3,"confirmedBy":1});
  let mut next=previous.clone();next["draftRevision"]=json!(4);next["confirmedBy"]=json!(2);
  assert_eq!(preserve_unchanged_confirmation(&previous,next.clone()),previous);
  for key in ["sourceRevision","voucherRevision","invoiceTiming","voucherDueDate","periodEnd"] {let mut changed=next.clone();changed[key]=json!("changed");assert_eq!(preserve_unchanged_confirmation(&previous,changed.clone()),changed);}
  let mut changed=next.clone();changed["fields"]["paymentDate"]=json!("2026-11-11");assert_eq!(preserve_unchanged_confirmation(&previous,changed.clone()),changed);
  let mut changed=next.clone();changed["voucherAttachmentIds"]=json!([8]);assert_eq!(preserve_unchanged_confirmation(&previous,changed.clone()),changed);
  next["state"]=json!("draft");assert_eq!(preserve_unchanged_confirmation(&previous,next.clone()),next);
 }
 #[test]fn known_invoice_arrangement_does_not_require_tax_id(){
  let mut item=json!({"ruleId":16,"periodStart":"a","periodEnd":"b","invoiceTiming":"later","payeeKind":"unknown"});
  apply(&mut item,&json!({}),true);
  assert_eq!(item["application"]["fields"]["voucherStatus"],"無，發票後補");
 }
 #[test]fn rental_application_date_is_generated_but_saved_date_is_preserved(){
  let mut item=json!({"ruleId":16,"periodStart":"a","periodEnd":"b"});
  let today=chrono::NaiveDate::from_ymd_opt(2026,11,26).unwrap();
  apply_for_today(&mut item,&json!({}),true,today);
  assert_eq!(item["application"]["fields"]["applicationDate"],"2026-11-26");
  assert!(!item["application"]["missingFields"].as_array().unwrap().contains(&json!("applicationDate")));
  let data=json!({"rentApplications":[{"ruleId":16,"periodStart":"a","periodEnd":"b","fields":{"applicationDate":"2026-10-28"}}]});
  apply_for_today(&mut item,&data,true,today);
  assert_eq!(item["application"]["fields"]["applicationDate"],"2026-10-28");
 }
 #[test]fn blank_legacy_draft_uses_known_defaults_without_overwriting_edits(){
  let mut item=json!({"ruleId":16,"periodStart":"2026-10-01","periodEnd":"2026-10-31","contractOption":"一般付款 > 有合約／簽呈","paymentMethod":"匯款（請附存摺影本）","voucherStatus":"無，發票後補","summary":"自動摘要"});
  let data=json!({"easyflowDefaults":{"paymentMethod":null,"companyCode":"002"},"rentApplications":[{"ruleId":16,"periodStart":"2026-10-01","periodEnd":"2026-10-31","fields":{"contractOption":null,"paymentMethod":"  ","voucherStatus":"","companyCode":null,"summary":"承辦已修訂摘要"}}]});
  apply(&mut item,&data,true);
  let f=&item["application"]["fields"];
  assert_eq!(f["contractOption"],"一般付款 > 有合約／簽呈");
  assert_eq!(f["paymentMethod"],"匯款（請附存摺影本）");
  assert_eq!(f["voucherStatus"],"無，發票後補");
  assert_eq!(f["companyCode"],"002");
  assert_eq!(f["summary"],"承辦已修訂摘要");
  assert_eq!(f["applicant"],"JVSS02");
 }
 #[test]fn source_change_invalidates_confirmation_without_losing_fields(){let original=json!({"ruleId":1,"periodStart":"2026-01-01","periodEnd":"2026-12-31","grossRent":"100"});let mut i=original.clone();apply(&mut i,&json!({}),true);let data=json!({"rentApplications":[{"ruleId":1,"periodStart":"2026-01-01","periodEnd":"2026-12-31","sourceRevision":i["application"]["sourceRevision"],"draftRevision":1,"state":"dataConfirmed","fields":{"applicant":"王"}}]});let mut current=original.clone();apply(&mut current,&data,true);assert_eq!(current["application"]["state"],"dataConfirmed");let mut changed=original;changed["grossRent"]=json!("101");apply(&mut changed,&data,true);assert_eq!(changed["application"]["state"],"stale");assert_eq!(changed["application"]["fields"]["applicant"],"王");assert_eq!(changed["paymentAllowed"],false);}
 #[test]fn removed_voucher_invalidates_confirmation(){
 let mut raw=json!({"ruleId":1,"periodStart":"a","periodEnd":"b","grossRent":"100","voucherAttachments":[{"id":7,"hash":"abc","status":"active"}]});
 let source=revision(&raw,&Value::Null);let data=json!({"rentApplications":[{"ruleId":1,"periodStart":"a","periodEnd":"b","state":"dataConfirmed","sourceRevision":source,"voucherRevision":voucher_revision(&raw["voucherAttachments"])}]});
 let mut current=raw.clone();apply(&mut current,&data,true);assert_eq!(current["application"]["state"],"dataConfirmed");
 raw["voucherAttachments"]=json!([]);apply(&mut raw,&data,true);assert_eq!(raw["application"]["state"],"stale");assert_eq!(raw["application"]["sourceRevision"],source);
 }
 #[test]fn field_sources_tell_draft_from_station_default(){
  let mut item=json!({"ruleId":1,"periodStart":"2026-10-01","periodEnd":"2026-12-31","summary":"自動摘要","paymentMethod":"匯款"});
  let data=json!({"easyflowDefaults":{"companyCode":"002","paymentMethod":null},"rentApplications":[{"ruleId":1,"periodStart":"2026-10-01","periodEnd":"2026-12-31","fields":{"paymentDate":"2027-01-15","summary":"  "}}]});
  apply_for_today(&mut item,&data,true,chrono::NaiveDate::from_ymd_opt(2026,12,8).unwrap());
  let s=&item["application"]["fieldSources"];
  assert_eq!(s["paymentDate"],"draft");assert_eq!(s["companyCode"],"stationDefault");assert_eq!(s["summary"],"system");
  assert_eq!(s["paymentMethod"],"system");assert_eq!(s["applicant"],"confirmedActor");assert_eq!(s["applicationDate"],"today");
  assert!(s["companyName"].is_null());assert_eq!(item["application"]["fields"]["companyCode"],"002");
 }
 #[test]fn draft_save_keeps_only_explicit_fields_and_confirm_freezes(){
  let resolved=json!({"companyCode":"002","applicant":"JVSS02","paymentDate":"2027-01-15","summary":"自動摘要"});
  let previous=json!({"paymentDate":"2027-01-15"});
  let body=|v:Value|v.as_object().cloned().unwrap();
  // 再次修改：只多記這次改的欄；案場預設的公司代碼不被凍結。
  let saved=merge_fields("save",&resolved,&previous,&body(json!({"summary":"承辦摘要"})));
  assert_eq!(Value::Object(saved.clone()),json!({"paymentDate":"2027-01-15","summary":"承辦摘要"}));
  // 清空：送 null，草稿記成 null，apply 會回到預設。
  let cleared=merge_fields("save",&resolved,&Value::Object(saved),&body(json!({"summary":null})));
  let mut item=json!({"ruleId":1,"periodStart":"a","periodEnd":"b","summary":"自動摘要"});
  apply(&mut item,&json!({"easyflowDefaults":{"companyCode":"002"},"rentApplications":[{"ruleId":1,"periodStart":"a","periodEnd":"b","fields":cleared}]}),true);
  assert_eq!(item["application"]["fields"]["summary"],"自動摘要");assert_eq!(item["application"]["fieldSources"]["summary"],"system");
  assert_eq!(item["application"]["fieldSources"]["companyCode"],"stationDefault");assert_eq!(item["application"]["fieldSources"]["paymentDate"],"draft");
  // 沒有舊草稿的第一次存檔、以及確認（凍結全部）。
  assert_eq!(Value::Object(merge_fields("save",&resolved,&Value::Null,&body(json!({})))),json!({}));
  let frozen=merge_fields("confirm",&resolved,&previous,&body(json!({"applicant":"JVSS09"})));
  assert_eq!(frozen["companyCode"],"002");assert_eq!(frozen["applicant"],"JVSS09");
 }
 #[test]fn legacy_full_draft_still_reads_as_saved_values(){
  // 改版前的前端會送出全部欄位；這種既有草稿照常讀出，來源都算本期草稿。
  let mut item=json!({"ruleId":1,"periodStart":"a","periodEnd":"b","summary":"自動摘要"});
  let legacy=json!({"companyName":"合成付款公司","companyCode":"002","applicant":"JVSS02","department":"J03102","applicationDate":"2026-12-08","summary":"自動摘要","paymentMethod":"匯款","paymentDate":"2027-01-15","contractOption":"一般付款 > 有合約／簽呈","voucherStatus":"無，發票後補"});
  apply(&mut item,&json!({"rentApplications":[{"ruleId":1,"periodStart":"a","periodEnd":"b","fields":legacy,"draftRevision":2}]}),true);
  assert_eq!(item["application"]["missingFields"],json!([]));assert_eq!(item["application"]["draftRevision"],2);
  assert_eq!(item["application"]["fields"]["paymentDate"],"2027-01-15");assert_eq!(item["application"]["fieldSources"]["companyCode"],"draft");
  // 與預設相同的值不誤標為本期修改，但標明已存在本期（不再跟隨預設）：摘要等於系統產生值、申請人等於已確認承辦帳號。
  assert_eq!(item["application"]["fieldSources"]["summary"],"systemSaved");assert_eq!(item["application"]["fieldSources"]["applicant"],"confirmedActorSaved");
  assert_eq!(item["application"]["fieldSources"]["paymentDate"],"draft");
 }
 #[test]fn same_period_different_rules_stay_separate(){assert!(!same_cycle(&json!({"ruleId":1,"periodStart":"x","periodEnd":"y"}),&json!({"ruleId":2,"periodStart":"x","periodEnd":"y"})));}
 #[test]fn confirmation_requires_amount_and_sources_but_not_ef_fields(){assert!(confirmable(&json!({"grossRent":"0","issues":[],"sourceBlockers":[]})));assert!(!confirmable(&json!({"grossRent":null})));assert!(!confirmable(&json!({"grossRent":"100","inputMethod":"autoBills","status":"pending"})));assert!(!confirmable(&json!({"grossRent":"1","sourceBlockers":["missing"]})));}
 #[test]fn known_amount_can_be_reviewed_without_promoting_contract_metadata(){
  let mut r=json!({"grossRent":"100","inputMethod":"autoBills","status":"pending","amountReadyForReview":true,"issues":[],"sourceBlockers":[]});
  assert!(confirmable(&r));
  r["sourceBlockers"]=json!(["仍缺本期電費單"]);assert!(!confirmable(&r));
 }
}

#[cfg(test)] mod received_date_tests {
 use super::*;
 #[test] fn mail_date_plus_ten_calendar_days_and_saved_override(){
  let mut r=json!({"ruleId":1,"periodStart":"2026-10-01","periodEnd":"2026-10-31","mailReceivedDate":"2026-12-25","paymentDeadline":"收到台電對帳單之日起10日內付款"});
  apply_for_today(&mut r,&json!({}),true,chrono::NaiveDate::from_ymd_opt(2027,2,1).unwrap());
  assert_eq!(r["application"]["fields"]["paymentDate"],"2027-01-04");
  assert_eq!(r["paymentDeadline"],"收到台電對帳單之日起10日內付款");
  let mut r=json!({"ruleId":1,"periodStart":"2026-10-01","periodEnd":"2026-10-31","mailReceivedDate":"2026-12-25"});
  apply(&mut r,&json!({"rentApplications":[{"ruleId":1,"periodStart":"2026-10-01","periodEnd":"2026-10-31","fields":{"paymentDate":"2027-01-06"}}]}),true);
  assert_eq!(r["application"]["fields"]["paymentDate"],"2027-01-06");
 }
 #[test] fn missing_or_invalid_mail_date_never_uses_today(){for date in [Value::Null,json!("2026-02-30"),json!("today")] {let mut r=json!({"mailReceivedDate":date});apply_for_today(&mut r,&json!({}),true,chrono::NaiveDate::from_ymd_opt(2026,12,11).unwrap());assert!(r["application"]["fields"]["paymentDate"].is_null());}}
}
#[cfg(test)] mod company_master_tests {
 use super::*;
 #[test] fn rental_uses_master_code_but_preserves_finance_override(){
  let mut item=json!({"ruleId":3,"periodStart":"2026-01-01","periodEnd":"2026-01-31","companyName":"富迪能源","companyCode":"004"});
  apply(&mut item,&json!({}),true);assert_eq!(item["application"]["fields"]["companyCode"],"004");
  apply(&mut item,&json!({"easyflowDefaults":{"companyCode":"CUSTOM"}}),true);assert_eq!(item["application"]["fields"]["companyCode"],"CUSTOM");
 }
}
