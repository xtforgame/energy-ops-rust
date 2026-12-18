//! Explicit, source-backed cross-station rental applications. No grouping by similar names.
use serde_json::{json,Value};
use crate::common::{Ctx,err};
use eo_platform::error::ApiResult;
use std::collections::BTreeSet;
pub fn meter(v:&Value)->String {v.as_str().unwrap_or("").chars().filter(char::is_ascii_digit).collect()}
/// Fixed rent is keyed by station, not by meter. Two phases may share one meter.
pub fn fixed_members(g:&Value)->Result<BTreeSet<i64>,String>{
 let ids=g["stationIds"].as_array().ok_or("缺少固定租金案場清單")?;
 let unique:BTreeSet<_>=ids.iter().filter_map(Value::as_i64).filter(|id|*id>0).collect();
 if g["calculation"]!="fixedGroupOnce" || !g["meters"].is_null() || !g["representativeMeter"].is_null()
    || !(2..=20).contains(&ids.len()) || unique.len()!=ids.len()
    || !g["representativeStationId"].as_i64().is_some_and(|id|unique.contains(&id)){
   return Err("整組固定租金須指定不重複的案場及組內代表案場".into())
 }
 Ok(unique)
}
pub fn validate(items:&[Value])->Result<bool,String>{
 let Some(first)=items.first() else{return Ok(false)};
 if items.iter().all(|i|i["paymentGroup"].is_null()){return Ok(false)}
 let g=&first["paymentGroup"];
 if !g["key"].as_str().is_some_and(|s|!s.is_empty())||!g["source"].as_str().is_some_and(|s|!s.is_empty()){return Err("合併付款缺少明確來源或群組識別".into())}
 if !g["stationIds"].is_null(){
  let ids=fixed_members(g)?;
  let present:BTreeSet<_>=items.iter().filter_map(|v|v["stationId"].as_i64()).collect();
  if ids!=present || items.len()!=ids.len(){return Err("固定租金案場有缺漏或重複".into())}
  for i in items {
   if i["paymentGroup"]!=*g || i["calculationType"]!="fixed"{return Err("固定租金群組或計價方式不一致".into())}
   for k in ["payee","companyName","companyCode","taxPercent","taxMode","rounding","periodStart","periodEnd"]{
    if i[k]!=first[k]{return Err(format!("固定租金的 {k} 不一致"))}
   }
  }
  return Ok(true)
 }
 let expected:BTreeSet<String>=g["meters"].as_array().into_iter().flatten().map(meter).collect();
 if expected.len()<2||expected.len()>20||expected.iter().any(|m|m.len()!=11){return Err("合併付款電號設定不完整".into())}
 if g["representativeMeter"].is_string()&&!expected.contains(&meter(&g["representativeMeter"])){return Err("代表電號不在合併群組".into())}
 let mut actual=BTreeSet::new();let mut stations=BTreeSet::new();
 for i in items {
  if i["paymentGroup"]!=*g||!actual.insert(meter(&i["customerNumber"]))||!stations.insert(i["stationId"].as_i64().ok_or("合併付款缺少案場")?){return Err("合併付款群組不一致或有重複案場／電號".into())}
  for k in ["payee","companyName","companyCode","basis","percent","taxPercent","taxMode","rounding","calculationType"]{if i[k]!=first[k]{return Err(format!("合併付款的 {k} 不一致"))}}
 }
 if items.iter().any(|i|i["historicalPayment"]!=first["historicalPayment"]){return Err("合併付款的歷史付款紀錄不一致".into())}
 if expected!=actual{return Err("合併付款尚缺另一電號的完整同期租金，不能先送一半".into())}
 Ok(true)
}
/// Re-read every member from the current DB. An incoming save may overlay only its own locked case.
pub async fn collect(ctx:&Ctx,origin:&Value,overlay:Option<&Value>)->ApiResult<Vec<Value>>{
 let g=&origin["paymentGroup"];let by_id=!g["stationIds"].is_null();
 if by_id{fixed_members(g).map_err(|_|err(422,"rent_group_invalid"))?;}
 let meters=g[if by_id{"stationIds"}else{"meters"}].as_array().ok_or_else(||err(422,"rent_group_meters_missing"))?;
 if meters.len()<2||meters.len()>20{return Err(err(422,"rent_group_meters_invalid"))}
 let period=origin["periodStart"].as_str().and_then(crate::common::parse_day).zip(origin["periodEnd"].as_str().and_then(crate::common::parse_day));let mut result=Vec::new();
 for m in meters {
  let number=meter(m);
  let stations:Vec<Value>=if by_id{
   sqlx::query_scalar("SELECT jsonb_build_object('id',id,'name',name,'customerNumber',customer_number,'data',data) FROM tbl_energy_station WHERE organization_id=$1 AND deleted_at IS NULL AND id=$2")
    .bind(ctx.org_id()).bind(m.as_i64()).fetch_all(&ctx.core.pool).await?
  }else{sqlx::query_scalar("SELECT jsonb_build_object('id',s.id,'name',s.name,'customerNumber',s.customer_number,'data',s.data) FROM tbl_energy_station s WHERE s.organization_id=$1 AND s.deleted_at IS NULL AND (regexp_replace(s.customer_number,'[^0-9]','','g')=$2 OR EXISTS(SELECT 1 FROM tbl_energy_station_meter sm WHERE sm.station_id=s.id AND sm.organization_id=s.organization_id AND sm.deleted_at IS NULL AND regexp_replace(sm.customer_number,'[^0-9]','','g')=$2)) ORDER BY s.id").bind(ctx.org_id()).bind(&number).fetch_all(&ctx.core.pool).await?};
  if stations.len()!=1{return Err(err(422,"rent_group_station_not_unique"))}
  let s=&stations[0];let sid=s["id"].as_i64().unwrap();let mut items=super::rent_payment::station_items(&ctx.core,ctx.org_id(),sid,s,period).await?;
  items.retain(|i|i["paymentGroup"]==*g&&i["periodStart"]==origin["periodStart"]&&i["periodEnd"]==origin["periodEnd"]&&i["rentRequired"]!=false);
  if items.len()!=1{return Err(err(422,"rent_group_period_or_rule_missing"))}
  super::rent_cases::decorate_items(ctx,sid,s,&mut items).await?;
  if let Some(o)=overlay.filter(|o|o["stationId"]==json!(sid)&&o["ruleId"]==items[0]["ruleId"]){items[0]=o.clone();}
  result.extend(items);
 }
 result.sort_by_key(|i|i["stationId"].as_i64());Ok(result)
}
pub fn preview(items:Vec<Value>)->Result<Value,String>{
 if items.is_empty(){return Err("缺少合併付款明細".into())}
 validate(&items)?;
 if is_monthly(&items[0]["paymentGroup"]){monthly(&items,&mut json!({}))?;}
 let mut copies=items.clone();
 for i in &mut copies {i["application"]["state"]=json!("dataConfirmed");i["application"]["stale"]=json!(false);i["application"]["missingFields"]=json!([]);}
 let mut p=super::ef_tasks::merge_rental_items(copies)?;
 let mut missing:BTreeSet<String>=items.iter().flat_map(|i|i["application"]["missingFields"].as_array().cloned().unwrap_or_default()).filter_map(|v|v.as_str().map(str::to_string)).collect();
 for i in &items {if i["application"]["state"]!="dataConfirmed"||i["application"]["stale"]==true{missing.insert(format!("{}尚未核對",i["stationName"].as_str().unwrap_or("案場")));}}
 p["application"]["missingFields"]=json!(missing);p["application"]["state"]=json!("draft");p["components"]=json!(items);p.as_object_mut().unwrap().remove("financeSummary");p["note"]=json!("依原件合併為一張租金付款申請；各案均核對、必填資料與附件齊全後才建立 EF 任務。");Ok(p)
}
pub async fn attach_previews(ctx:&Ctx,items:&mut [Value])->ApiResult<()> {
 for i in items {if i["paymentGroup"].is_object(){
  match collect(ctx,i,None).await {Ok(all)=>match preview(all){Ok(p)=>i["paymentGroupPreview"]=p,Err(e)=>i["paymentGroupIssue"]=json!(e)},Err(_)=>i["paymentGroupIssue"]=json!("合併付款的案場、規則或同期資料未齊，保留個別試算，不拆開送出")}
 }}Ok(())
}

/// Only explicitly configured groups use calendar-month rounding. Never
/// apportion a bill that spans months without authoritative monthly values.
pub fn monthly(items:&[Value], group:&mut Value)->Result<(),String>{
 use rust_decimal::{Decimal,RoundingStrategy};
 use chrono::NaiveDate;
 use std::collections::BTreeMap;
 let num=|v:&Value|v.as_str().and_then(|s|s.parse::<Decimal>().ok()).ok_or("缺少可核對的租金計算數字");
 let round=|n:Decimal|n.round_dp_with_strategy(0,RoundingStrategy::MidpointAwayFromZero);
 let first=items.first().ok_or("缺少逐月付款明細")?;
 let date=|v:&Value|v.as_str().and_then(crate::common::parse_day).ok_or("缺少租金起訖日");
 let from=date(&first["periodStart"])?;
 let end=date(&first["periodEnd"])?;
 if from.format("%d").to_string()!="01" || end.succ_opt().is_none_or(|d|d.format("%d").to_string()!="01")||end<from{return Err("逐月計算須為完整月份".into())}
 let pct=num(&first["percent"])?/Decimal::from(100);
 let rate=num(&first["taxPercent"])?/Decimal::from(100);
 let monthly_tax=first["paymentGroup"]["calculation"]=="monthlyTaxThenSum";
 let mut months=BTreeMap::<NaiveDate,Decimal>::new();
 let mut missing=Vec::new();
 let mut rows=Vec::new();
 for item in items{
  let meter=meter(&item["customerNumber"]);
  let mut amounts=BTreeMap::<NaiveDate,Decimal>::new();
  for line in item["lines"].as_array().into_iter().flatten(){
   let start=date(&line["start"])?;let stop=date(&line["end"])?;
   if start<from||stop>end||start>stop||start.format("%Y-%m").to_string()!=stop.format("%Y-%m").to_string(){return Err(format!("{meter} {start} 至 {stop} 需分月收入明細"))}
   let month=chrono::Datelike::with_day(&start,1).unwrap();
   *amounts.entry(month).or_default()+=num(&line["income"])?;
  }
  let mut day=from;
  while day<=end{
   let ym=day.format("%Y-%m").to_string();
   if let Some(income)=amounts.get(&day){
    let raw=*income*pct;let rounded=round(raw);
    *months.entry(day).or_default()+=rounded;
    rows.push(json!({"month":ym,"meter":meter,"income":income.normalize().to_string(),"percent":first["percent"],"raw":raw.normalize().to_string(),"base":rounded.to_string()}));
   }else{missing.push(format!("{meter} {ym}"))}
   day=day.checked_add_months(chrono::Months::new(1)).ok_or("日期超出範圍")?;
  }
  if item["income"].is_string()&&amounts.values().copied().sum::<Decimal>()!=num(&item["income"])?{return Err(format!("{meter} 分月與本期收入未對平"))}
 }
 if !missing.is_empty(){return Err(format!("缺少電號及月份：{}",missing.join("、")))}
 let base:Decimal=months.values().copied().sum();
 let tax=if monthly_tax{months.values().map(|v|round(*v*rate)).sum()}else{round(base*rate)};
 group["monthlyBreakdown"]=json!(rows);
 group["monthlyTotals"]=json!(months.iter().map(|(d,v)|json!({"month":d.format("%Y-%m").to_string(),"base":v.to_string(),"tax":monthly_tax.then(||round(*v*rate).to_string())})).collect::<Vec<_>>());
 group["baseRent"]=json!(base.to_string());group["tax"]=json!(tax.to_string());group["grossRent"]=json!((base+tax).to_string());
 group["baseRentRaw"]=Value::Null;
 group["rounding"]=first["paymentGroup"]["calculation"].clone();
 group["formulaSummary"]=json!(if monthly_tax{"逐電號逐月計租取整，每月合計計稅取整後加總"}else{"逐電號逐月計租取整，整期合計後計稅取整"});
 Ok(())
}
pub fn is_monthly(g:&Value)->bool{matches!(g["calculation"].as_str(),Some("monthlyThenTax"|"monthlyTaxThenSum"))}

pub fn separate(i:&Value)->bool{i["paymentMode"]=="separate"||i["agencyProject"].is_string()}
pub fn same_payment(i:&Value,origin:&Value)->bool{
 if separate(origin){i["ruleId"]==origin["ruleId"]}else{!separate(i)&&!i["paymentGroup"].is_object()}
}
pub fn leader(items:&[Value])->Option<i64>{
 let g=&items.first()?["paymentGroup"];
 if !g["stationIds"].is_null(){
  let id=g["representativeStationId"].as_i64()?;
  return items.iter().any(|i|i["stationId"]==id).then_some(id)
 }
 if g["representativeMeter"].is_string(){items.iter().find(|i|meter(&i["customerNumber"])==meter(&g["representativeMeter"]))?["stationId"].as_i64()}
 else{items.iter().filter_map(|i|i["stationId"].as_i64()).min()}
}

#[cfg(test)]
mod cycle_tests{
 use super::*;
 #[test]fn three_meters_prior_quarter_tax_modes_and_gap(){
 let mut items=Vec::new();
 for m in ["03432888922","03432888944","03432888966"]{
 let lines:Vec<_>=["10","11","12"].iter().map(|mm|json!({"start":format!("2026-{mm}-01"),"end":format!("2026-{mm}-28"),"income":"44"})).collect();
 items.push(json!({"customerNumber":m,"periodStart":"2026-10-01","periodEnd":"2026-12-31","percent":"7","taxPercent":"5","income":"132","lines":lines,"paymentGroup":{"calculation":"monthlyThenTax"}}));
 }
 let mut g=json!({});
 monthly(&items,&mut g).unwrap();assert_eq!(g["grossRent"],"28");assert_eq!(g["monthlyBreakdown"].as_array().unwrap().len(),9);
 for i in &mut items{i["paymentGroup"]["calculation"]=json!("monthlyTaxThenSum");}
 monthly(&items,&mut g).unwrap();assert_eq!(g["grossRent"],"27");
 items[2]["lines"].as_array_mut().unwrap().pop();items[2]["income"]=json!("88");
 assert!(monthly(&items,&mut g).unwrap_err().contains("03432888966 2026-12"));
 }
}

#[cfg(test)]
#[path="rent_evidence_tests.rs"]
mod rent_evidence_tests;
