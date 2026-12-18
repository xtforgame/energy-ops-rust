use super::bills::{BillRow,BILL_COLS};
use actix_web::{web,HttpResponse};
use eo_platform::{auth::CurrentUser,core::CoreRef,error::ApiResult};
use crate::{gates,common::{err,err_d,Ctx,RequestMeta},audit::{self,AuditInput}};
use serde_json::{Value,json};
type Core=web::Data<CoreRef>;
fn same_payee(a:&Value,b:&Value)->bool {let a=a["payee"].as_str().map(str::trim).filter(|s|!s.is_empty());let b=b["payee"].as_str().map(str::trim).filter(|s|!s.is_empty());a.is_none()||b.is_none()||a==b}
/// Re-uploading identical bytes is not a second rental income. Only collapse a
/// known document page with identical extracted values; revisions remain visible.
fn unique_document_sources(rows:Vec<Value>)->Vec<Value>{
 // Re-exported PDFs can differ byte-for-byte. Only suppress a pending copy
 // when a single approved bill has the same business identity and financial inputs.
 let key=|r:&Value|json!([r["businessKey"],r["docType"],r["start"],r["end"],r["electricityFeeTotal"],r["purchaseEnergyFee"],r["kwh"],r["purchaseKwh"],r["unitPrice"]]).to_string();
 let mut approved=std::collections::HashMap::new();
 for r in &rows {
  if r["approval"]=="approved" && r["attachmentId"].is_i64() {
   *approved.entry(key(r)).or_insert(0usize)+=1;
  }
 }
 let mut seen=std::collections::HashSet::new();
 rows.into_iter().filter(|r|{
  if r["approval"]=="pending" && r["businessKey"].as_str().is_some_and(|k|k.starts_with("retailer|retailer_greenet|bill|"))
     && !r["purchaseEnergyFee"].is_null() && approved.get(&key(r))==Some(&1){return false}
  if !r["sourceHash"].as_str().is_some_and(|h|!h.is_empty()) || !r["page"].as_i64().is_some_and(|p|p>0){return true;}
  let key=serde_json::to_string(&json!([r["sourceHash"],r["page"],r["docType"],r["start"],r["end"],r["electricityFeeTotal"],r["purchaseEnergyFee"],r["kwh"]])).unwrap();
  seen.insert(key)
 }).collect()
}

#[cfg(test)] mod duplicate_source_tests {
 use super::*;
 #[test] fn pending_reexport_does_not_double_approved_income(){
  let a=json!({"businessKey":"retailer|retailer_greenet|bill|19441548062|2026-09-01|2026-09-30","attachmentId":2,"approval":"approved","purchaseEnergyFee":336120,"kwh":67224});
  let mut b=a.clone();b["approval"]=json!("pending");b["attachmentId"]=json!(6);
  assert_eq!(unique_document_sources(vec![b.clone(),a.clone()]),vec![a.clone()]);
  b["kwh"]=json!(67225);assert_eq!(unique_document_sources(vec![a,b]).len(),2);
 }
 #[test] fn finance_summary_names_uncovered_dates_and_missing_transfer(){
  let rule=json!({"transfer":true,"validFrom":"2026-01-01","rounding":"total","taxPercent":"5","leaseEvidence":{"attachmentIds":[1]}});
  let mut item=json!({"periodStart":"2026-01-01","periodEnd":"2026-06-30","grossRent":null,"sourceContributions":[{"source":"taipower","start":"2026-02-01","end":"2026-03-31","income":"100","sourceContributionRaw":"8"}]});
  finance_summary(&mut item,&rule);
  let text=item["financeSummary"]["missing"].to_string();
  assert!(text.contains("台電 2026-01-01～2026-01-31"));
  assert!(text.contains("台電 2026-04-01～2026-06-30"));
  assert!(text.contains("轉供 2026-01-01～2026-06-30"));
  assert!(item["grossRent"].is_null());
 }
 #[test] fn identical_document_page_counts_once_but_changed_values_and_pages_stay() {
  let first=json!({"id":1,"attachmentId":10,"sourceHash":"same","page":2,"docType":"retailerSale","start":"2026-10-01","end":"2026-10-31","electricityFeeTotal":"149069","purchaseEnergyFee":"141970","kwh":"28394"});
  let mut duplicate=first.clone();duplicate["id"]=json!(2);duplicate["attachmentId"]=json!(20);
  let mut changed=duplicate.clone();changed["electricityFeeTotal"]=json!("149070");
  let mut next_page=duplicate.clone();next_page["page"]=json!(4);
  let mut no_page=duplicate.clone();no_page["page"]=Value::Null;
  let sources=unique_document_sources(vec![first,duplicate,changed,next_page,no_page.clone(),no_page]);
  assert_eq!(sources.len(),5);
  assert_eq!(sources[0]["id"],1);
 }
}
pub async fn list(core:Core,user:CurrentUser,path:web::Path<(i64,i64)>)->ApiResult<HttpResponse>{
 let(org,sid)=path.into_inner();core.rbac.authorize_org(&user,org,gates::FLOW_VIEW).await?;
 let exists:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM tbl_energy_station WHERE id=$1 AND organization_id=$2 AND deleted_at IS NULL)").bind(sid).bind(org).fetch_one(&core.pool).await?;if !exists{return Err(err(404,"station_not_found"))}
 let mut items=load(&core,org,sid).await?;
 for row in &mut items {row["assessment"]=eo_domain::rent_rules::assess(&row["rule"],&json!({}));}
 let can_manage=core.rbac.authorize_org(&user,org,gates::MASTER_MANAGE).await.is_ok();
 Ok(HttpResponse::Ok().insert_header(("Cache-Control","no-store")).json(json!({"items":items,"canManage":can_manage})))
}
async fn load(core:&CoreRef,org:i64,sid:i64)->ApiResult<Vec<Value>>{
 Ok(sqlx::query_scalar("SELECT jsonb_build_object('id',id,'version',version,'rule',rule) FROM tbl_energy_station_rent_rule WHERE organization_id=$1 AND station_id=$2 ORDER BY valid_from NULLS LAST,id").bind(org).bind(sid).fetch_all(&core.pool).await?)
}
pub async fn save(core:Core,user:CurrentUser,meta:RequestMeta,path:web::Path<(i64,i64)>,body:web::Json<Value>)->ApiResult<HttpResponse>{
 let(org,sid)=path.into_inner();let access=core.rbac.authorize_org(&user,org,gates::MASTER_MANAGE).await?;let ctx=Ctx::new(&core,access,&meta);
 let mut rule=body.into_inner();let id=rule["id"].as_i64();let expected=rule["expectedVersion"].as_i64();
 if let Some(o)=rule.as_object_mut(){o.remove("id");o.remove("expectedVersion");}

 let mut tx=core.pool.begin().await?;
 let station:Option<i64>=sqlx::query_scalar("SELECT id FROM tbl_energy_station WHERE id=$1 AND organization_id=$2 AND deleted_at IS NULL FOR UPDATE").bind(sid).bind(org).fetch_optional(&mut *tx).await?;if station.is_none(){return Err(err(404,"station_not_found"))}
 let change=rule.get("recipientChange").cloned();
 let prior=if let Some(id)=id{
  sqlx::query_scalar::<_,Value>("SELECT rule FROM tbl_energy_station_rent_rule WHERE organization_id=$1 AND station_id=$2 AND id=$3 AND version=$4 FOR UPDATE")
    .bind(org).bind(sid).bind(id).bind(expected).fetch_optional(&mut *tx).await?.ok_or_else(||err(409,"rent_rule_changed"))?
 }else{Value::Null};
 if let Some(change)=change{
  if prior.is_null(){return Err(err(422,"rent_rule_required"))}
  rule=prior;
  let frozen:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM tbl_energy_station s CROSS JOIN LATERAL jsonb_array_elements(s.data->'rentApplications') d WHERE s.organization_id=$1 AND s.id=$2 AND d->'ruleId'=$3 AND d->>'state'='dataConfirmed' AND (d->'periodStart'=$4 OR d->>'periodEnd'>=$5))").bind(org).bind(sid).bind(json!(id)).bind(&change["periodStart"]).bind(change["effectiveFrom"].as_str()).fetch_one(&mut *tx).await?;
  if frozen{return Err(err(409,"recipient_period_confirmed"))}
  if let Some(code)=super::rent_recipients::project(&rule){
   sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))").bind(format!("agency:{org}:{code}")).execute(&mut *tx).await?;
   let duplicate:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM tbl_energy_station_rent_rule r JOIN tbl_energy_station s ON s.id=r.station_id WHERE r.organization_id=$1 AND r.rule->>'sourceProjectCode'=$2 AND s.deleted_at IS NULL AND (r.station_id<>$3 OR r.id<>$4) AND (s.project_code=$2 OR r.rule ? 'recipientHistory'))").bind(org).bind(code).bind(sid).bind(id).fetch_one(&mut *tx).await?;
   if duplicate{return Err(err(409,"use_original_project_station"))}
  }
  super::rent_recipients::change(&mut rule,&change,expected.unwrap() as i32,ctx.user_id()).map_err(|m|err_d(422,"recipient_invalid",json!({"message":m})))?;
 }else if prior["recipientHistory"]!=rule["recipientHistory"] || (!prior["recipientHistory"].is_null() && ["payee","sourceProjectCode"].iter().any(|k|prior[*k]!=rule[*k])){
  return Err(err(409,"recipient_history_protected"))
 }
 if rule["paymentGroup"].is_object(){
  let g=&rule["paymentGroup"];
  if !g["stationIds"].is_null(){
   let ids=super::rent_groups::fixed_members(g).map_err(|message|err_d(422,"rent_group_invalid",json!({"message":message})))?;
   if !ids.contains(&sid)||rule["calculationType"]!="fixed"||rule["paymentMode"]=="separate"||
      ["key","source"].iter().any(|k|!g[*k].as_str().is_some_and(|s|!s.trim().is_empty())){
    return Err(err(422,"rent_group_invalid"))
   }
   let count:i64=sqlx::query_scalar("SELECT COUNT(*) FROM tbl_energy_station WHERE organization_id=$1 AND deleted_at IS NULL AND id=ANY($2)")
    .bind(org).bind(ids.iter().copied().collect::<Vec<_>>()).fetch_one(&mut *tx).await?;
   if count!=ids.len() as i64{return Err(err(422,"rent_group_station_missing"))}
  }else{
  let numbers:std::collections::BTreeSet<_>=g["meters"].as_array().into_iter().flatten().map(super::rent_groups::meter).collect();
  if rule["paymentMode"]=="separate"||!g["key"].as_str().is_some_and(|v|!v.trim().is_empty())||!g["source"].as_str().is_some_and(|v|!v.trim().is_empty())
   || !(2..=20).contains(&numbers.len())||numbers.len()!=g["meters"].as_array().map_or(0,Vec::len)||numbers.iter().any(|n|n.len()!=11)
   || (g["representativeMeter"].is_string()&&!numbers.contains(&super::rent_groups::meter(&g["representativeMeter"])))
   || (super::rent_groups::is_monthly(g)&&(rule["calculationType"]!="percentage"||rule["taxMode"]!="added"))
   || (g["calculation"]=="fixedGroupOnce"&&rule["calculationType"]!="fixed"){
    return Err(err_d(422,"rent_group_invalid",json!({"message":"請核對付款模式、合約來源、群組代碼及不重複的成員電號，代表電號須在組內"})))
  }
  }
 }
 eo_domain::rent_rules::validate(&rule).map_err(|m|err_d(422,"rent_rule_invalid",json!({"message":m})))?;
 for id in rule["leaseEvidence"]["attachmentIds"].as_array().unwrap(){crate::attachments::service::attachment_in_org(&mut tx,org,id.as_i64().unwrap()).await?;}
 let from=rule["validFrom"].as_str();let to=rule["validTo"].as_str();
 if rule["status"]=="confirmed"{
 let overlap:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM tbl_energy_station_rent_rule WHERE station_id=$1 AND organization_id=$2 AND status='confirmed' AND (NULLIF(btrim(rule->>'payee'),'') IS NULL OR NULLIF(btrim($6::text),'') IS NULL OR btrim(rule->>'payee')=btrim($6::text)) AND ($3::bigint IS NULL OR id<>$3) AND (valid_to IS NULL OR valid_to >= $4::text::date) AND ($5::text IS NULL OR valid_from <= $5::text::date))").bind(sid).bind(org).bind(id).bind(from).bind(to).bind(rule["payee"].as_str()).fetch_one(&mut *tx).await?;
 if overlap{return Err(err(409,"rent_rule_overlap"))}}
 let (id,version)=if let Some(id)=id{
 let row:Option<(i64,i32)>=sqlx::query_as("UPDATE tbl_energy_station_rent_rule SET version=version+1,rule=$1,lease_evidence=$2,valid_from=$3::text::date,valid_to=$4::text::date,status=$5,updated_at=clock_timestamp() WHERE id=$6 AND station_id=$7 AND organization_id=$8 AND version=$9 RETURNING id,version")
 .bind(&rule).bind(&rule["leaseEvidence"]).bind(from).bind(to).bind(rule["status"].as_str()).bind(id).bind(sid).bind(org).bind(expected).fetch_optional(&mut *tx).await?;
 row.ok_or_else(||err(409,"rent_rule_changed"))?
 }else{sqlx::query_as::<_,(i64,i32)>("INSERT INTO tbl_energy_station_rent_rule(station_id,organization_id,rule,lease_evidence,valid_from,valid_to,status) VALUES($1,$2,$3,$4,$5::text::date,$6::text::date,$7) RETURNING id,version")
 .bind(sid).bind(org).bind(&rule).bind(&rule["leaseEvidence"]).bind(from).bind(to).bind(rule["status"].as_str()).fetch_one(&mut *tx).await?};
 sqlx::query("INSERT INTO tbl_energy_station_rent_rule_revision(rule_id,version,rule) VALUES($1,$2,$3)").bind(id).bind(version).bind(&rule).execute(&mut *tx).await?;
 audit::record(&mut tx,&ctx,AuditInput::new("station.rent_rule_saved",sid,"儲存可重用租金規則與獨立租約附件狀態").payload(json!({"ruleId":id,"version":version,"rule":rule}))).await?;
 tx.commit().await?;Ok(HttpResponse::Ok().json(json!({"id":id,"version":version,"rule":rule})))
}
/// Auto candidates never merge into manual historical worksheets.
pub async fn append(core:&CoreRef,org:i64,sid:i64,station:&Value,items:&mut Vec<Value>,filter:Option<(chrono::NaiveDate,chrono::NaiveDate)>)->ApiResult<()>{
 let scheduled:Vec<(i64,chrono::NaiveDate)>=sqlx::query_as("SELECT rule_id,period_start FROM tbl_energy_rent_schedule_period WHERE organization_id=$1 AND station_id=$2").bind(org).bind(sid).fetch_all(&core.pool).await?;
 let mut rules=load(core,org,sid).await?;
 // Shared meters retain project-specific candidates; never pick an arbitrary rate.
 let related:Vec<Value>=sqlx::query_scalar("SELECT jsonb_build_object('id',r.id,'version',r.version,'rule',r.rule,'relatedProject',s.project_code,'relatedStationId',s.id) FROM tbl_energy_station_rent_rule r JOIN tbl_energy_station s ON s.id=r.station_id AND s.organization_id=r.organization_id AND s.deleted_at IS NULL JOIN tbl_energy_station current ON current.id=$2 AND current.organization_id=r.organization_id WHERE r.organization_id=$1 AND r.station_id<>$2 AND NULLIF(regexp_replace(r.rule->>'sourceMeter','[^0-9]','','g'),'')=current.customer_number_key ORDER BY r.id")
 .bind(org).bind(sid).fetch_all(&core.pool).await?;
 let mut groups:std::collections::BTreeSet<String>=rules.iter().filter_map(|row|row["rule"]["settlesSharedGroup"].as_str().map(str::to_owned)).collect();
 for row in related {let group=row["rule"]["sharedGroupKey"].as_str().map(str::to_owned);if group.is_none_or(|g|groups.insert(g)){rules.push(row);}}

 let bills:Vec<BillRow>=sqlx::query_as(&format!("SELECT {BILL_COLS} FROM tbl_energy_bill b WHERE organization_id=$1 AND station_id=$2 AND deleted_at IS NULL AND NOT (COALESCE(b.data,'{{}}'::jsonb) ? 'supersededByRecognitionBillId') AND (NOT EXISTS(SELECT 1 FROM tbl_energy_ingest_item i WHERE i.organization_id=b.organization_id AND i.bill_id=b.id) OR EXISTS(SELECT 1 FROM tbl_energy_ingest_item i WHERE i.organization_id=b.organization_id AND i.bill_id=b.id AND i.deleted_at IS NULL AND i.status<>'discarded')) ORDER BY billing_period_start,id")).bind(org).bind(sid).fetch_all(&core.pool).await?;
 let mut sources=Vec::new();
 let attachment_ids:Vec<i64>=bills.iter().filter_map(|b|b.source_attachment_id).collect();
 let hashes:std::collections::HashMap<i64,String>=sqlx::query_as::<_,(i64,String)>("SELECT id,hash FROM tbl_energy_attachment WHERE organization_id=$1 AND id=ANY($2) AND deleted_at IS NULL AND status='active'").bind(org).bind(&attachment_ids).fetch_all(&core.pool).await?.into_iter().collect();
 for b in &bills{
  let attached=if let Some(id)=b.source_attachment_id{let mut tx=core.pool.begin().await?;crate::attachments::service::attachment_in_org(&mut tx,org,id).await.is_ok()}else{false};
  let page=eo_domain::taipower_extractor::as_canonical_record(&b.ocr_raw).and_then(|record|record.fields.get("electricityFeeTotal").or_else(||record.fields.get("purchaseEnergyFee")).and_then(|f|f.evidence.as_ref()).and_then(|ev|ev.page_number)).filter(|p|*p>0);
  sources.push(json!({"id":b.id,"approval":b.approval_state,"businessKey":b.business_key,"page":page,"docType":b.effective_doc_type().as_str(),"start":b.billing_period_start,"end":b.billing_period_end,"electricityFeeTotal":b.field_value("electricityFeeTotal"),"purchaseEnergyFee":b.field_value("purchaseEnergyFee"),"unitPrice":b.ocr_raw.pointer("/record/fields/purchaseRate").filter(|f|matches!(f["status"].as_str(),Some("extracted"|"ocr_extracted"|"edited"))).map(|f|f["value"].clone()).unwrap_or(Value::Null),"purchaseKwh":b.field_value("purchaseKwh"),"kwh":if b.generation_kwh.is_some(){b.field_value("generationKwh")}else{b.field_value("purchaseKwh")},"attachmentId":if attached{b.source_attachment_id}else{None}}));
 }
 for source in &mut sources{source["sourceHash"]=source["attachmentId"].as_i64().and_then(|id|hashes.get(&id)).map(|h|json!(h)).unwrap_or(Value::Null);}
 let sources=unique_document_sources(sources);
 for row in &rules{
 let rule=&row["rule"];
 // Outside the requested period, even the no-bills placeholder is misleading.
 if let Some((start,end))=filter {
    if rule["validFrom"].as_str().is_some_and(|x| x>end.to_string().as_str()) ||
       rule["validTo"].as_str().is_some_and(|x| x<start.to_string().as_str()) {continue}
 }
 if super::rent_recipients::project(rule).is_some() && row["relatedProject"].is_null(){
  let agency=super::rent_recipients::agency(row,sid,station,filter);
  if !agency.is_empty(){items.extend(agency);continue}
  let mut item=eo_domain::rent_rules::pending("請在案場租金規則填入本期全案地主面積及收款人");
  decorate(&mut item,row,sid,station);items.push(item);continue
 }
 let saved_dates=station["data"]["rentApplications"].as_array().into_iter().flatten().filter(|app|app["ruleId"]==row["id"]).filter_map(|app|app["periodStart"].as_str().and_then(|day|chrono::NaiveDate::parse_from_str(day,"%Y-%m-%d").ok()));
 let cycles=candidate_cycles(rule,bills.iter().filter_map(|bill|bill.billing_period_start).chain(saved_dates).chain(scheduled.iter().filter(|(rid,_)|Some(*rid)==row["id"].as_i64()).map(|(_,day)|*day)),filter);
 if cycles.is_empty(){let mut item=eo_domain::rent_rules::assess(rule,&json!({}));
 if rule["calculationType"]=="fixed" {
    let reference=eo_domain::rent_rules::assess(rule,&json!({"periodMonths":rule["cycleMonths"]}));
    item["systemRentReferenceAmount"]=reference["grossRent"].clone();
 }
 item["grossRent"]=Value::Null;item["inputMode"]=json!("autoBills");item["inputMethod"]=json!("autoBills");item["sourceBlockers"]=if ["fixed","areaRate"].contains(&rule["calculationType"].as_str().unwrap_or("")){json!([])}else{json!(["尚無可組成完整週期的來源或週期錨點待確認"])};item["sourceContributions"]=eo_domain::rent_rules::source_contributions(rule,&sources.iter().filter(|s|filter.is_none_or(|(a,b)|s["start"].as_str().is_some_and(|x|x<=b.to_string().as_str())&&s["end"].as_str().is_some_and(|x|x>=a.to_string().as_str()))).cloned().collect::<Vec<_>>());decorate(&mut item,row,sid,station);items.push(item);continue}
 for(a,b)in cycles{
 let scoped=super::rent_recipients::scoped(row,b);let row=&scoped;let rule=&row["rule"];
 let manual=station["data"]["rentPaymentDrafts"].as_array().is_some_and(|drafts|drafts.iter().any(|d|d["periodStart"].as_str().is_some_and(|x|x<=b.to_string().as_str())&&d["periodEnd"].as_str().is_some_and(|x|x>=a.to_string().as_str())));
 let overlap=rules.iter().any(|other|other["id"]!=row["id"]&&same_payee(&other["rule"],rule)&&other["rule"]["status"]=="confirmed"&&other["rule"]["validFrom"].as_str().is_some_and(|x|x<=b.to_string().as_str())&&other["rule"]["validTo"].as_str().is_none_or(|x|x>=a.to_string().as_str()));
 let mut item=if manual{eo_domain::rent_rules::pending("此期間已有人工歷史草稿，未合併自動來源")}else if overlap{eo_domain::rent_rules::pending("同期間規則衝突") }else{eo_domain::rent_rules::preview(rule,&a.to_string(),&sources)};
 item["sourceContributions"]=eo_domain::rent_rules::source_contributions(rule,&sources.iter().filter(|s|s["start"].as_str().is_some_and(|x|x<=b.to_string().as_str())&&s["end"].as_str().is_some_and(|x|x>=a.to_string().as_str())).cloned().collect::<Vec<_>>());item["periodStart"]=json!(a.to_string());item["periodEnd"]=json!(b.to_string());decorate(&mut item,row,sid,station);items.push(item);
 }}Ok(())
}
fn candidate_cycles(rule:&Value,dates:impl IntoIterator<Item=chrono::NaiveDate>,filter:Option<(chrono::NaiveDate,chrono::NaiveDate)>)->std::collections::BTreeSet<(chrono::NaiveDate,chrono::NaiveDate)> {
 let mut cycles=std::collections::BTreeSet::new();
 let selected=filter.filter(|_|super::rent_groups::is_monthly(&rule["paymentGroup"])||["fixed","areaRate"].contains(&rule["calculationType"].as_str().unwrap_or(""))).map(|(start,_)|start);
 for day in dates.into_iter().chain(selected) {if let Ok((a,b))=eo_domain::rent_rules::cycle(rule,&day.to_string()){
  if rule["validFrom"].as_str().is_some_and(|x|b.to_string().as_str()<x)||rule["validTo"].as_str().is_some_and(|x|a.to_string().as_str()>x){continue}
  if filter.is_some_and(|(x,y)|a>y||b<x){continue}cycles.insert((a,b));
 }}cycles
}

/// Financial summary of actual sources, independent of whether a complete cycle
/// can be paid. Never promotes a partial contribution into grossRent.
fn finance_summary(item:&mut Value,rule:&Value){
 use chrono::{NaiveDate,Days};
 let amounts:Vec<Value>=item["sourceContributions"].as_array().into_iter().flatten().filter(|c|{
  let v=if c["income"].is_null(){&c["sourceContributionRaw"]}else{&c["income"]};let s=v.as_str().map(str::to_owned).unwrap_or_else(||v.to_string());
  s.parse::<rust_decimal::Decimal>().is_ok()
 }).cloned().collect();
 if !amounts.is_empty(){
  for target in ["issues","requirements","missingInputs"] {
   if let Some(a)=item[target].as_array_mut(){a.retain(|v|!v.as_str().is_some_and(|s|s.contains("incomeAmount")||s.contains("尚無可計算的售電收入")));}
   if let Some(a)=item["assessment"][target].as_array_mut(){a.retain(|v|!v.as_str().is_some_and(|s|s.contains("incomeAmount")||s.contains("尚無可計算的售電收入")));}
  }
 }
 let mut missing:Vec<String>=Vec::new();
 let parse=|v:&Value|v.as_str().and_then(|s|NaiveDate::parse_from_str(s,"%Y-%m-%d").ok());
 if item["grossRent"].is_null() && rule["rentRequired"]!=false {
  if let (Some(start),Some(end))=(parse(&item["periodStart"]),parse(&item["periodEnd"])) {
   if !["fixed","areaRate"].contains(&rule["calculationType"].as_str().unwrap_or("")){
    for source in if rule["transfer"]==true {vec!["taipower","transfer"]}else{vec!["taipower"]}{
     let label=if source=="taipower"{"台電"}else{"轉供"};
     let mut ranges:Vec<_>=amounts.iter().filter(|c|c["source"]==source).filter_map(|c|parse(&c["start"]).zip(parse(&c["end"]))).filter(|(a,b)|a<=b&&*a<=end&&*b>=start).collect();ranges.sort();
     let mut cursor=start;
     for(a,b)in ranges {if a<start||b>end{missing.push(format!("{label}單據 {a}～{b} 跨越本次結算期，請確認歸屬；不自行按天分攤。"));}
      if a>cursor{missing.push(format!("請補 {label} {cursor}～{} 的電費單（以實際帳單涵蓋日期為準）。",a.pred_opt().unwrap()));}
      if b>=cursor{cursor=b.checked_add_days(Days::new(1)).unwrap_or(end);}
     }
     if cursor<=end{missing.push(format!("請補 {label} {cursor}～{end} 的電費單（以實際帳單涵蓋日期為準）。"));}
    }
   }
  }else{
   missing.push(match rule["cycleMonths"].as_u64(){Some(n)=>format!("每 {n} 個月結算一次；請確認本次結算的起訖日期，才能列出還缺哪些期間的電費單。"),None=>"請確認租金結算週期與起訖日期，才能列出還缺哪些期間的電費單。".into()});
   if amounts.iter().any(|c|parse(&c["start"]).zip(parse(&c["end"])).is_some_and(|(a,b)|a.format("%Y-%m").to_string()!=b.format("%Y-%m").to_string())){missing.push("已收到跨月帳單；若跨越結算日，請確認收入歸屬，不自行按天分攤。".into());}
  }
  if item["historicalRuleConfirmed"]!=true&&rule["validFrom"].is_null(){missing.push("請確認這份租金規則從哪一期開始適用。".into());}
  let documented_no_transfer=rule["sourceValues"]["AF"].as_str().is_some_and(|s|["尚未轉供","未轉供"].contains(&s.trim()));
  if item["historicalRuleConfirmed"]!=true&&rule["transfer"].is_null()&&!documented_no_transfer&&!["fixed","areaRate"].contains(&rule["calculationType"].as_str().unwrap_or("")){missing.push("請確認本期是否還有轉供電費收入需一起計算。".into());}
  if rule["rounding"].is_null()&&rule["calculationType"]!="annualReference"{missing.push("請確認租金小數如何取整；已算出的未進位金額會保留。".into());}
  if rule["taxPercent"].is_null(){missing.push("請確認租金稅額如何處理；未自行加稅或當作免稅。".into());}
  for v in item["sourceBlockers"].as_array().into_iter().flatten(){if let Some(s)=v.as_str(){if !s.contains("週期錨點")&&!(s.contains("incomeAmount")||s.contains("尚無可計算的售電收入"))&&!missing.iter().any(|x|x==s){missing.push(s.into());}}}
 }
 if rule["rentRequired"]!=false&&!rule["leaseEvidence"]["attachmentIds"].as_array().is_some_and(|a|!a.is_empty()){missing.push("付款申請附件尚未連結合約租金頁；不影響上述金額試算。".into());}
 item["financeSummary"]=json!({"amounts":amounts,"missing":missing,"complete":!item["grossRent"].is_null()});
}

pub(super) fn decorate(item:&mut Value,row:&Value,sid:i64,station:&Value){
 let rule=&row["rule"];
 for key in ["paymentGroup","payee","basis","percent","taxPercent","taxMode","rounding","ruleSource","invoiceTiming","paymentDeadline","paymentDate","calculationType","notes","rentRequired","payeeKind","paymentEvidencePatterns","paymentEvidenceSource","requiredEvidenceKinds"] {
  if item[key].is_null(){item[key]=rule[key].clone();}
 }
 if !item["paymentDeadline"].as_str().is_some_and(|s|!s.trim().is_empty()) {
  if let Some(s)=rule["sourceValues"]["BD"].as_str().filter(|s|!s.trim().is_empty()&&*s!="N/A"){item["paymentDeadline"]=json!(s);}
 }
 if item["lines"].is_null(){item["lines"]=json!([]);}
 if item["issues"].is_null(){item["issues"]=json!([]);}
 if rule["paymentMode"]=="separate"{item["paymentMode"]=json!("separate");}
 if item["paymentGroup"]["calculation"]=="fixedGroupOnce"&&rule["calculationType"]=="fixed"{item["amountScope"]=json!("sharedGroup");}
 item["customerNumber"]=station["customerNumber"].clone();
 // A deadline printed for a historical payment applies only to that exact
 // documented period. Do not turn it into a recurring date or today's default.
 if item["paymentDate"].is_null() && item["periodStart"].is_string() && item["periodEnd"].is_string() && rule["verifiedWorksheet"]["periodStart"]==item["periodStart"] && rule["verifiedWorksheet"]["periodEnd"]==item["periodEnd"] {
  if let Some(day)=rule["verifiedWorksheet"]["paymentDeadline"].as_str().filter(|s|chrono::NaiveDate::parse_from_str(s,"%Y-%m-%d").is_ok()) {
   item["paymentDate"]=json!(day);
  }
 }
 if item["periodStart"].is_string()&&item["periodEnd"].is_string()&&rule["verifiedWorksheet"]["periodStart"]==item["periodStart"]&&rule["verifiedWorksheet"]["periodEnd"]==item["periodEnd"] {
  if rule["verifiedWorksheet"]["voucherSource"].is_string(){item["verifiedVoucherFilename"]=rule["verifiedWorksheet"]["file"].clone();}
  for key in ["voucherStatus","invoiceTiming"] {if rule["verifiedWorksheet"][key].as_str().is_some_and(|s|!s.trim().is_empty()){item[key]=rule["verifiedWorksheet"][key].clone();}}
 }
 if let Some(record)=rule["historicalPaymentRecords"].as_array().and_then(|rs|rs.iter().find(|r|r["periodStart"]==item["periodStart"]&&r["periodEnd"]==item["periodEnd"]&&r["recorded"]==true)) {
  if record["partial"]==true {
   item["sourceBlockers"]=json!(["本月部分地主已有付款單號，合計含試算尾差，請核對未付明細，勿整筆重送"]);
   item["paymentAllowed"]=json!(false);item["amountReadyForReview"]=json!(false);
  }
  item["historicalPayment"]=record.clone();item["paymentDate"]=record["paymentDate"].clone();
  if record["receivedDate"].is_string(){item["mailReceivedDate"]=record["receivedDate"].clone();item["mailDateEvidence"]=json!([record["receivedDateSource"]]);}
  // An actual ledger total is evidence for this historical example, not a future tax rule.
  if item["grossRent"].is_null()&&item["baseRent"]==record["amount"]{item["grossRent"]=record["amount"].clone();item["historicalAmountFromRecord"]=json!(true);}
 }
 item["assessment"]=eo_domain::rent_rules::assess(rule,&json!({}));item["status"]=rule["status"].clone();item["ruleId"]=row["id"].clone();item["ruleVersion"]=row["version"].clone();item["stationId"]=json!(sid);item["stationName"]=station["name"].clone();item["evidenceStatus"]=rule["leaseEvidence"]["status"].clone();item["leaseEvidence"]=rule["leaseEvidence"].clone();
 if let Some(group)=rule["settledThroughMeter"].as_str(){
  item["grossRent"]=Value::Null;item["amountReadyForReview"]=json!(false);item["paymentAllowed"]=json!(false);
  item["issues"]=json!([]);item["requirements"]=json!([]);item["missingInputs"]=json!([]);
  item["sourceBlockers"]=if let Some(project)=rule["settledThroughProject"].as_str(){
   item["settledThroughProject"]=json!(project);
   item["formulaSummary"]=json!(format!("併入一期專案 {project}，不另計租金"));
   json!([format!("一期、二期共用年租金，請至一期專案 {project}（電號 {group}）核對，不重複付款")])
  }else{json!([format!("由共用電號 {group} 按地主到期月份統一處理，不重複付款")])};
 }
 if !row["relatedProject"].is_null(){
  item["relatedProjectCode"]=row["relatedProject"].clone();item["relatedStationId"]=row["relatedStationId"].clone();
  item["stationName"]=json!(format!("{}（專案 {}）",station["name"].as_str().unwrap_or(""),row["relatedProject"].as_str().unwrap_or("")));
  item["grossRent"]=Value::Null;item["paymentAllowed"]=json!(false);
  let reason=json!("同電號有不同專案租金條件；此處呈現公式試算，需確認本張單據所屬專案，不重複申請付款");
  for key in ["sourceBlockers","issues"]{let mut a=item[key].as_array().cloned().unwrap_or_default();a.push(reason.clone());item[key]=json!(a);}
 }
 if rule["recipient"].is_object(){
  item["originalPayee"]=rule["originalPayee"].clone();item["recipient"]=rule["recipient"].clone();
  item["payee"]=rule["payee"].clone();item["payeeKind"]=rule["payeeKind"].clone();
 }
 finance_summary(item,rule);
}

#[cfg(test)] mod preview_metadata_tests {
 use super::*;
 #[test] fn original_deadline_only_applies_to_exact_documented_period(){
  let row=json!({"id":1,"version":1,"rule":{"verifiedWorksheet":{"periodStart":"2026-07-16","periodEnd":"2026-10-18","paymentDeadline":"2026-11-30","voucherStatus":"有，發票 TEST","invoiceTiming":"before"}}});
  for (end,expected) in [("2026-10-18",json!("2026-11-30")),("2026-10-19",Value::Null)] {
   let mut item=json!({"periodStart":"2026-07-16","periodEnd":end});
   decorate(&mut item,&row,1,&json!({"name":"原件案場"}));
   assert_eq!(item["paymentDate"],expected);
   assert_eq!(item["voucherStatus"],if end=="2026-10-18"{json!("有，發票 TEST")}else{Value::Null});
  }
 }
 #[test] fn historical_ledger_does_not_supply_dates_or_amounts_to_other_periods(){
 let row=json!({"id":1,"version":1,"rule":{"historicalPaymentRecords":[{"periodStart":"2026-09-01","periodEnd":"2026-09-30","recorded":true,"amount":"43161","paymentDate":"2026-10-30","receivedDate":"2026-10-27","applicationNumber":"old-1"}]}});
 for end in ["2026-09-30","2026-10-31"]{
 let mut item=json!({"periodStart":"2026-09-01","periodEnd":end,"baseRent":"43161"});decorate(&mut item,&row,1,&json!({"name":"test"}));
 if end=="2026-09-30"{assert_eq!(item["grossRent"],"43161");assert_eq!(item["paymentDate"],"2026-10-30");assert_eq!(item["historicalPayment"]["applicationNumber"],"old-1");}else{assert!(item["grossRent"].is_null());assert!(item["paymentDate"].is_null());assert!(item["historicalPayment"].is_null());}
 }
 }
 #[test] fn finance_preview_keeps_partial_income_without_claiming_full_payment() {
  let rule=json!({"percent":"15.09","basis":"untaxed","cycleMonths":6,"status":"pending","sourceValues":{"AF":"尚未轉供"},"leaseEvidence":{"status":"missing"}});
  for income in ["127848","0"] {
   let mut item=eo_domain::rent_rules::assess(&rule,&json!({}));
   item["sourceContributions"]=json!([{"billId":18,"start":"2026-06-09","end":"2026-08-10","income":income,"sourceContributionRaw":if income=="0"{"0"}else{"19292.2632"}}]);
   decorate(&mut item,&json!({"id":10,"version":1,"rule":rule}),100,&json!({"name":"立法院"}));
   assert!(!item["issues"].to_string().contains("incomeAmount"));
   assert!(!item["assessment"]["issues"].to_string().contains("incomeAmount"));
   assert_eq!(item["financeSummary"]["amounts"][0]["income"],income);
   assert!(item["financeSummary"]["missing"].to_string().contains("起訖"));
   assert!(!item["financeSummary"]["missing"].to_string().contains("還有轉供"));
   assert!(item["grossRent"].is_null());
   assert_eq!(item["paymentAllowed"],false);
  }
 }
 #[test] fn selected_fixed_period_needs_no_electricity_bill(){
  let day=chrono::NaiveDate::from_ymd_opt(2026,11,15).unwrap();
  for kind in ["fixed","areaRate"] {
   let rule=json!({"calculationType":kind,"cycleAnchor":"2026-01-01","cycleMonths":3,"validFrom":"2026-01-01"});
   let cycles=candidate_cycles(&rule,[],Some((day,day)));
   assert_eq!(cycles.len(),1);let (a,b)=cycles.first().unwrap();assert_eq!(a.to_string(),"2026-10-01");assert_eq!(b.to_string(),"2026-12-31");
   assert!(candidate_cycles(&rule,[],None).is_empty());
  }
  let rule=json!({"calculationType":"percentage","cycleAnchor":"2026-01-01","cycleMonths":1});assert!(candidate_cycles(&rule,[],Some((day,day))).is_empty());
  let expired=json!({"calculationType":"fixed","cycleAnchor":"2026-01-01","cycleMonths":1,"validTo":"2026-09-30"});assert!(candidate_cycles(&expired,[],Some((day,day))).is_empty());
 }
 #[test] fn pending_cycle_keeps_known_rule_values_and_lease_evidence(){
  let row=json!({"id":16,"version":2,"rule":{"payee":"力寶","percent":"8","invoiceTiming":"later","leaseEvidence":{"status":"excerpt","attachmentIds":[42]}}});
  let mut item=json!({"grossRent":null});
  decorate(&mut item,&row,70,&json!({"name":"麻豆","customerNumber":"20-72-7017-93-7"}));
  assert_eq!(item["payee"],"力寶");assert_eq!(item["percent"],"8");assert_eq!(item["invoiceTiming"],"later");assert_eq!(item["customerNumber"],"20-72-7017-93-7");assert!(item["grossRent"].is_null());assert_eq!(item["leaseEvidence"]["attachmentIds"][0],42);
 }
}

/// Stateless trial: does not create a bill, worksheet or payment instruction.
pub async fn trial(core:Core,user:CurrentUser,path:web::Path<(i64,i64,i64)>,body:web::Json<Value>)->ApiResult<HttpResponse>{
 let(org,sid,rid)=path.into_inner();core.rbac.authorize_org(&user,org,gates::FLOW_VIEW).await?;
 let rule:Option<Value>=sqlx::query_scalar("SELECT r.rule FROM tbl_energy_station_rent_rule r JOIN tbl_energy_station s ON s.id=r.station_id AND s.organization_id=r.organization_id WHERE r.id=$1 AND r.station_id=$2 AND r.organization_id=$3 AND s.deleted_at IS NULL").bind(rid).bind(sid).bind(org).fetch_optional(&core.pool).await?;
 let rule=rule.ok_or_else(||err(404,"rent_rule_not_found"))?;
 let mut result=eo_domain::rent_rules::assess(&rule,&body.into_inner());result["ruleId"]=json!(rid);result["stationId"]=json!(sid);
 Ok(HttpResponse::Ok().insert_header(("Cache-Control","no-store")).json(result))
}
