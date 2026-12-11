//! Explicit, source-backed cross-station rental applications. No grouping by similar names.
use serde_json::{json,Value};
use crate::common::{Ctx,err};
use eo_platform::error::ApiResult;
use std::collections::BTreeSet;
pub fn meter(v:&Value)->String {v.as_str().unwrap_or("").chars().filter(char::is_ascii_digit).collect()}
pub fn validate(items:&[Value])->Result<bool,String>{
 let Some(first)=items.first() else{return Ok(false)};
 if items.iter().all(|i|i["paymentGroup"].is_null()){return Ok(false)}
 let g=&first["paymentGroup"];
 if !g["key"].as_str().is_some_and(|s|!s.is_empty())||!g["source"].as_str().is_some_and(|s|!s.is_empty()){return Err("合併付款缺少明確來源或群組識別".into())}
 let expected:BTreeSet<String>=g["meters"].as_array().into_iter().flatten().map(meter).collect();
 if expected.len()<2||expected.len()>20||expected.iter().any(|m|m.len()!=11){return Err("合併付款電號設定不完整".into())}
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
 let g=&origin["paymentGroup"];let meters=g["meters"].as_array().ok_or_else(||err(422,"rent_group_meters_missing"))?;
 if meters.len()<2||meters.len()>20{return Err(err(422,"rent_group_meters_invalid"))}
 let period=origin["periodStart"].as_str().and_then(crate::common::parse_day).zip(origin["periodEnd"].as_str().and_then(crate::common::parse_day));let mut result=Vec::new();
 for m in meters {
  let number=meter(m);
  let stations:Vec<Value>=sqlx::query_scalar("SELECT jsonb_build_object('id',s.id,'name',s.name,'customerNumber',s.customer_number,'data',s.data) FROM tbl_energy_station s WHERE s.organization_id=$1 AND s.deleted_at IS NULL AND (regexp_replace(s.customer_number,'[^0-9]','','g')=$2 OR EXISTS(SELECT 1 FROM tbl_energy_station_meter sm WHERE sm.station_id=s.id AND sm.organization_id=s.organization_id AND sm.deleted_at IS NULL AND regexp_replace(sm.customer_number,'[^0-9]','','g')=$2)) ORDER BY s.id").bind(ctx.org_id()).bind(&number).fetch_all(&ctx.core.pool).await?;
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
 validate(&items)?;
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
