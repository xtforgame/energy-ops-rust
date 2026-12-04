//! R07 reports: stored generation and canonical system rent; payment evidence is separate.
use serde_json::{json, Value};
use rust_decimal::Decimal;
use serde::Deserialize;
use chrono::NaiveDate;
use eo_platform::error::ApiResult;
use crate::common::err;
#[derive(Default, Deserialize)]
#[serde(rename_all="camelCase", deny_unknown_fields)]
pub struct Filters { pub station_id:Option<i64>, pub company_id:Option<i64>, pub year:Option<i32>, pub month:Option<u32>, pub payment_state:Option<String> }
impl Filters {
 fn validate(&self)->ApiResult<()> {
  if self.station_id.is_some_and(|v|v<=0)||self.company_id.is_some_and(|v|v<=0)||self.year.is_some_and(|y|!(1900..=9999).contains(&y))||self.month.is_some_and(|m|!(1..=12).contains(&m)||self.year.is_none())||self.payment_state.as_deref().is_some_and(|s|!["unknown","paid","unpaid"].contains(&s)){return Err(err(400,"invalid_report_filter"));}Ok(())
 }
 fn matches_period(&self,start:Option<&str>)->bool {
  use chrono::Datelike;
  if self.year.is_none(){return true;}
  start.and_then(|s|NaiveDate::parse_from_str(s,"%Y-%m-%d").ok()).is_some_and(|d|self.year==Some(d.year())&&self.month.is_none_or(|m|m==d.month()))
 }
}
fn exact_summary(rows:&[Value],key:&str)->ApiResult<Value> {
 use std::str::FromStr;
 let mut total=Decimal::ZERO;let mut known=0;let mut missing=0;
 for row in rows {if let Some(s)=row[key].as_str(){let n=Decimal::from_str(s).map_err(|_|err(422,"invalid_report_decimal"))?;total=total.checked_add(n).ok_or_else(||err(422,"report_total_overflow"))?;known+=1;}else{missing+=1;}}
 Ok(json!({"knownTotal":if known>0{Some(total.to_string())}else{None},"knownCount":known,"missingCount":missing,"complete":missing==0&&known>0}))
}
fn csv_cell(value:&str)->String {
 let unsafe_start=value.trim_start().starts_with(['=','+','-','@'])||value.starts_with(['\t','\r','\n']);
 format!("\"{}{}\"",if unsafe_start{"'"}else{""},value.replace('"',"\"\""))
}
fn unique_generation(rows:Vec<Value>)->Vec<Value>{
 let mut seen=std::collections::HashSet::new();
 rows.into_iter().filter(|r|{
  if !r["sourceHash"].as_str().is_some_and(|h|!h.is_empty())||!r["page"].as_i64().is_some_and(|p|p>0){return true;}
  seen.insert(json!([r["sourceHash"],r["page"],r["docType"],r["periodStart"],r["periodEnd"],r["generationKwh"]]).to_string())
 }).collect()
}
#[cfg(test)] mod tests {
 use super::*;
 #[test] fn rejects_invalid_filters(){
  assert!(Filters{month:Some(13),..Default::default()}.validate().is_err());
  assert!(Filters{month:Some(2),..Default::default()}.validate().is_err());
  assert!(Filters{year:Some(2026),month:Some(2),..Default::default()}.validate().is_ok());
  assert!(Filters{payment_state:Some("confirmed".into()),..Default::default()}.validate().is_err());
  assert!(Filters{station_id:Some(-1),..Default::default()}.validate().is_err());
 }
 #[test] fn assigns_whole_cycles_to_start_month_without_proration(){
  let f=Filters{year:Some(2026),month:Some(10),..Default::default()};
  assert!(f.matches_period(Some("2026-10-01")));assert!(!f.matches_period(Some("2026-09-30")));assert!(!f.matches_period(None));
 }
 #[test] fn sums_decimal_exactly_and_discloses_unknown(){
  let total=exact_summary(&[json!({"amount":"9007199254740993.10"}),json!({"amount":"0.20"}),json!({"amount":null})],"amount").unwrap();
  assert_eq!(total["knownTotal"],"9007199254740993.30");assert_eq!(total["missingCount"],1);assert_eq!(total["complete"],false);
  assert!(exact_summary(&[],"amount").unwrap()["knownTotal"].is_null());
 }
 #[test] fn csv_quotes_untrusted_formula_and_multiline(){
  assert_eq!(csv_cell(" =SUM(A1:A2)"),"\"' =SUM(A1:A2)\"");
  assert_eq!(csv_cell("a,\"b\"\nc"),"\"a,\"\"b\"\"\nc\"");
  assert_eq!(csv_cell("123.20"),"\"123.20\"");
 }
 #[test] fn repeated_pdf_page_once_but_distinct_page_or_revision_preserved(){
  let row=json!({"sourceHash":"abc","page":1,"periodStart":"2026-10-01","periodEnd":"2026-10-31","generationKwh":"1.20","docType":"generation"});
  let mut next=row.clone();next["page"]=json!(2);let mut revision=row.clone();revision["generationKwh"]=json!("1.30");
  assert_eq!(unique_generation(vec![row.clone(),row,next,revision]).len(),3);
 }
}

use actix_web::{web,HttpResponse};
use eo_platform::{auth::CurrentUser,core::CoreRef};
use crate::ingest::bills::{BillRow,BILL_COLS};
/// No durable payment ledger exists for these rental applications. Confirmation,
/// EF handoff and a calculated amount cannot establish either paid or unpaid.
async fn report(core:&CoreRef,user:&CurrentUser,org:i64,f:&Filters)->ApiResult<Value>{
 core.rbac.authorize_org(user,org,crate::gates::FLOW_VIEW).await?;f.validate()?;
 let stations:Vec<Value>=sqlx::query_scalar("SELECT jsonb_build_object('id',s.id,'name',s.name,'customerNumber',s.customer_number,'data',s.data,'companyId',p.id,'companyName',p.name) FROM tbl_energy_station s LEFT JOIN tbl_energy_landowner p ON p.id=s.spv_payee_id AND p.organization_id=s.organization_id AND p.deleted_at IS NULL WHERE s.organization_id=$1 AND s.deleted_at IS NULL ORDER BY s.name,s.id").bind(org).fetch_all(&core.pool).await?;
 let mut companies=std::collections::BTreeMap::new();let mut rows=Vec::new();
 for s in &stations{if let Some(id)=s["companyId"].as_i64(){companies.insert(id,json!({"id":id,"name":s["companyName"]}));}}
 for s in &stations {
  let sid=s["id"].as_i64().unwrap();
  if f.station_id.is_some_and(|id|id!=sid)||f.company_id.is_some_and(|id|s["companyId"].as_i64()!=Some(id)){continue;}
  if f.payment_state.as_deref().is_some_and(|p|p!="unknown"){continue;}
  let bills:Vec<BillRow>=sqlx::query_as(&format!("SELECT {BILL_COLS} FROM tbl_energy_bill b WHERE organization_id=$1 AND station_id=$2 AND deleted_at IS NULL AND (NOT EXISTS(SELECT 1 FROM tbl_energy_ingest_item i WHERE i.organization_id=b.organization_id AND i.bill_id=b.id) OR EXISTS(SELECT 1 FROM tbl_energy_ingest_item i WHERE i.organization_id=b.organization_id AND i.bill_id=b.id AND i.deleted_at IS NULL AND i.status<>'discarded')) ORDER BY billing_period_start,id")).bind(org).bind(sid).fetch_all(&core.pool).await?;
  let ids:Vec<i64>=bills.iter().filter_map(|b|b.source_attachment_id).collect();
  let hashes:std::collections::HashMap<i64,String>=sqlx::query_as::<_,(i64,String)>("SELECT id,hash FROM tbl_energy_attachment WHERE organization_id=$1 AND id=ANY($2) AND deleted_at IS NULL AND status='active'").bind(org).bind(&ids).fetch_all(&core.pool).await?.into_iter().collect();
  let mut generation=Vec::new();
  for b in bills {
   let start=b.billing_period_start.map(|d|d.to_string());if !f.matches_period(start.as_deref()){continue;}
   let page=eo_domain::taipower_extractor::as_canonical_record(&b.ocr_raw).and_then(|r|r.fields.get("generationKwh").and_then(|v|v.evidence.as_ref()).and_then(|e|e.page_number));
   generation.push(json!({"kind":"generation","billId":b.id,"stationId":sid,"stationName":s["name"],"companyId":s["companyId"],"companyName":s["companyName"],"periodStart":start,"periodEnd":b.billing_period_end,"generationKwh":b.generation_kwh.map(|v|v.to_string()),"systemRentAmount":null,"actualPaidAmount":null,"paymentState":"unknown","sourceHash":b.source_attachment_id.and_then(|id|hashes.get(&id)),"page":page,"docType":b.effective_doc_type().as_str()}));
  }
  rows.extend(unique_generation(generation));
  let mut rental=crate::ingest::rent_payment::station_items(core,org,sid,s,None).await?;
  // Fixed contracts may have no bills. Explicit month anchors discover their
  // cycles; de-duplication below prevents repeating quarterly/yearly rent.
  if let Some(year)=f.year {for month in 1..=12 {if f.month.is_some_and(|m|m!=month){continue;}let day=NaiveDate::from_ymd_opt(year,month,1).unwrap();rental.extend(crate::ingest::rent_payment::station_items(core,org,sid,s,Some((day,day))).await?);}}
  let mut seen=std::collections::HashSet::new();
  for r in rental {
   if r["rentRequired"]==false||!f.matches_period(r["periodStart"].as_str()){continue;}
   let key=json!([r["ruleId"],r["periodStart"],r["periodEnd"],r["payee"]]).to_string();if !seen.insert(key){continue;}
   // The canonical API also exposes formula-only assessments when no cycle has
   // been discovered. Their numeric reference is not another payable period.
   let dated=r["periodStart"].as_str().and_then(crate::common::parse_day)
    .zip(r["periodEnd"].as_str().and_then(crate::common::parse_day)).is_some_and(|(a,b)|a<=b);
   let mut issues=r["issues"].as_array().cloned().unwrap_or_default();
   if !dated {issues.push(json!("未確認完整計算期間；公式參考金額未計入系統租金合計"));}
   // Canonical preview nulls an auto candidate overlapping a manual worksheet.
   // Keep that missing/conflicting source visible, but never invent an amount.
   rows.push(json!({"kind":"rent","stationId":sid,"stationName":s["name"],"companyId":s["companyId"],"companyName":s["companyName"],"periodStart":r["periodStart"],"periodEnd":r["periodEnd"],"payee":r["payee"],"ruleId":r["ruleId"],"generationKwh":null,"systemRentAmount":if dated{r["grossRent"].clone()}else{Value::Null},"systemRentReferenceAmount":if dated{Value::Null}else{r["grossRent"].clone()},"actualPaidAmount":null,"paymentState":"unknown","issues":issues}));
  }
 }
 let generation:Vec<_>=rows.iter().filter(|r|r["kind"]=="generation").cloned().collect();let rental:Vec<_>=rows.iter().filter(|r|r["kind"]=="rent").cloned().collect();
 let summary=json!({"generationKwh":exact_summary(&generation,"generationKwh")?,"systemRentAmount":exact_summary(&rental,"systemRentAmount")?});
 Ok(json!({"items":rows,"summary":summary,"stations":stations.iter().map(|s|json!({"id":s["id"],"name":s["name"]})).collect::<Vec<_>>(),"companies":companies.values().collect::<Vec<_>>(),"periodBasis":"periodStart","paymentEvidenceAvailable":false}))
}
pub async fn list(core:web::Data<CoreRef>,user:CurrentUser,org:web::Path<i64>,q:web::Query<Filters>)->ApiResult<HttpResponse>{
 Ok(HttpResponse::Ok().insert_header(("Cache-Control","no-store")).json(report(&core,&user,org.into_inner(),&q).await?))
}
fn to_csv(data:&Value)->String {
 let columns=[("kind","類型"),("stationName","案場"),("companyName","公司"),("periodStart","期間起日（歸屬年月）"),("periodEnd","期間迄日"),("payee","收款對象"),("generationKwh","實際發電量 kWh"),("systemRentAmount","系統計算租金（非實付）"),("actualPaidAmount","實付金額（未串接）"),("paymentState","付款狀態"),("issues","缺項說明")];
 let mut csv=String::from("\u{feff}");csv.push_str(&columns.iter().map(|(_,title)|csv_cell(title)).collect::<Vec<_>>().join(","));csv.push_str("\r\n");
 for row in data["items"].as_array().into_iter().flatten(){csv.push_str(&columns.iter().map(|(key,_)|{
  if *key=="issues"{csv_cell(&row["issues"].as_array().into_iter().flatten().filter_map(Value::as_str).collect::<Vec<_>>().join("；"))}
  else{csv_cell(match *key {"kind"=>if row[*key]=="rent"{"租金"}else{"發電"},"paymentState"=>"未知",_=>row[*key].as_str().unwrap_or("")})}
 }).collect::<Vec<_>>().join(","));csv.push_str("\r\n");}csv
}
pub async fn export(core:web::Data<CoreRef>,user:CurrentUser,org:web::Path<i64>,q:web::Query<Filters>)->ApiResult<HttpResponse>{
 let data=report(&core,&user,org.into_inner(),&q).await?;
 Ok(HttpResponse::Ok().insert_header(("Cache-Control","no-store")).insert_header(("Content-Disposition","attachment; filename=energy-report.csv")).content_type("text/csv; charset=utf-8").body(to_csv(&data)))
}
