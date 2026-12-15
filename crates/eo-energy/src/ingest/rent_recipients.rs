//! 原合約不變。普通案件按期末日套用異動，恩富按專案及本期全案清冊計算。
use serde_json::{json,Value};
use rust_decimal::{Decimal,RoundingStrategy};
use chrono::NaiveDate;

pub(super) fn project(r:&Value)->Option<&str>{
 r["sourceProjectCode"].as_str().filter(|s|matches!(*s,"111BNF0001"|"111BNF0002"|"112BNF0003"))
}
fn text<'a>(v:&'a Value,k:&str)->Result<&'a str,&'static str>{
 v[k].as_str().map(str::trim).filter(|s|!s.is_empty()&&s.len()<=500).ok_or("請填寫權利人、收款人與異動原因")
}
fn day(v:&Value,k:&str)->Result<NaiveDate,&'static str>{
 v[k].as_str().and_then(crate::common::parse_day).ok_or("請填正確日期")
}
fn rounded(n:Decimal)->Decimal{n.round_dp_with_strategy(0,RoundingStrategy::MidpointAwayFromZero)}
fn totals(base:Decimal)->(Decimal,Decimal){
 let tax=rounded(base/Decimal::from(20));(tax,base+tax)
}
pub(super) fn change(rule:&mut Value,c:&Value,version:i32,actor:Option<i64>)->Result<(),&'static str>{
 let mut history=rule["recipientHistory"].as_array().cloned().unwrap_or_default();
 let reason=text(c,"reason")?;
 let mut entry=if let Some(code)=project(rule){
  let start=day(c,"periodStart")?;
  let end=day(c,"periodEnd")?;
  if end.succ_opt()!=start.checked_add_months(chrono::Months::new(12))||end<start{return Err("請填一個完整年度")}
  if history.iter().any(|h|h["periodStart"]!=c["periodStart"]&&day(h,"periodStart").is_ok_and(|a|a<=end)&&day(h,"periodEnd").is_ok_and(|b|b>=start)){return Err("期間與已有明細重疊")}
  if rule["calculationType"]!="areaRate"||rule["areaUnit"]!="hectare"||rule["rateAreaUnit"]!="hectare"||rule["ratePeriod"]!="year"||rule["unitRate"].to_string().trim_matches('"')!="300000"{return Err("請先核對公頃年租單價")}
  let rows=c["owners"].as_array().filter(|a|!a.is_empty()&&a.len()<=2000).ok_or("請填全案地主明細")?;
  let mut keys=std::collections::BTreeSet::new();let mut lines=vec![];let mut base=Decimal::ZERO;
  for r in rows {
   let key=text(r,"parcel")?;
   if !keys.insert(key){return Err("地號／持分識別重複")}
   let area=Decimal::from_str_exact(text(r,"area")?).ok().filter(|a|*a>Decimal::ZERO&&*a<=Decimal::from(10000)&&a.scale()<=10).ok_or("請核對每筆承租面積（公頃）")?;
   let amount=area*Decimal::from(300000);base+=amount;
   lines.push(json!({"parcel":key,"owner":text(r,"owner")?,"payee":text(r,"payee")?,"area":area.normalize().to_string(),"amount":amount.normalize().to_string()}));
  }
  let net=rounded(base);if net<=Decimal::ZERO{return Err("全案金額須大於零")}
  let (tax,gross)=totals(net);
  json!({"project":code,"periodStart":start,"periodEnd":end,"owners":lines,"baseRent":net.to_string(),"tax":tax.to_string(),"grossRent":gross.to_string()})
 }else{
  let d=day(c,"effectiveFrom")?;
  if !["individual","company"].contains(&text(c,"kind")?){return Err("請選收款人類型")}
  json!({"effectiveFrom":d,"owner":text(c,"owner")?,"payee":text(c,"payee")?,"kind":c["kind"]})
 };
 entry["reason"]=json!(reason);entry["actor"]=json!(actor);entry["at"]=json!(chrono::Utc::now());
 entry["version"]=json!(version+1);
 history.push(entry);rule["recipientHistory"]=json!(history);Ok(())
}
// 定期快照只採用生效版本。新增未來異動不得使已核對的歷史表單失效。
pub(super) fn scoped(row:&Value,end:NaiveDate)->Value{
 let mut result=row.clone();
 if let Some(list)=row["rule"]["recipientHistory"].as_array(){
  let valid=list.iter().filter(|r|day(r,"effectiveFrom").is_ok_and(|d|d<=end)).max_by_key(|r|(r["effectiveFrom"].as_str(),r["version"].as_i64()));
  let v=row["version"].as_i64().unwrap_or(0);
  let mut version=v;
  for h in list.iter().rev(){
   if h["version"].as_i64()!=Some(version)||!day(h,"effectiveFrom").is_ok_and(|d|d>end){break}
   version-=1;
  }
  result["version"]=json!(version);
  let rule=&mut result["rule"];
  rule.as_object_mut().unwrap().remove("recipientHistory");
  if let Some(h)=valid{
   rule["originalPayee"]=rule["payee"].clone();rule["recipient"]=h.clone();
   rule["payee"]=h["payee"].clone();rule["payeeKind"]=h["kind"].clone();
   rule["invoiceTiming"]=json!("unknown");
   rule["paymentEvidencePatterns"]=json!([]);
  }
 }
 result
}
pub(super) fn agency(row:&Value,sid:i64,station:&Value,filter:Option<(NaiveDate,NaiveDate)>)->Vec<Value>{
 let rule=&row["rule"];let Some(code)=project(rule) else{return vec![]};
 let mut periods=std::collections::BTreeMap::new();
 for h in rule["recipientHistory"].as_array().into_iter().flatten(){
  if let (Ok(a),Ok(b))=(day(h,"periodStart"),day(h,"periodEnd")){
   if filter.is_none_or(|(x,y)|a<=y&&b>=x){periods.insert(a,h);}
  }
 }
 let mut out=vec![];
 for h in periods.values(){
  let mut item=json!({"stationId":sid,"stationName":station["name"],"customerNumber":station["customerNumber"],
   "ruleId":row["id"],"ruleVersion":h["version"],"ruleSource":rule["ruleSource"],"agencyProject":code,
   "periodStart":h["periodStart"],"periodEnd":h["periodEnd"],"ownerDetails":h["owners"],
   "payee":"雲豹能源科技股份有限公司","payeeKind":"company","taxMode":"added","taxPercent":"5","invoiceTiming":"before",
   "calculationType":"areaRate","paymentDeadline":rule["paymentDeadline"],"baseRent":h["baseRent"],"grossRent":h["grossRent"],"tax":h["tax"],
   "formulaSummary":format!("{code} 全案承租面積 × 每公頃年租 300,000 元，合計四捨五入 {} 元，另加 5% 營業稅 {} 元",h["baseRent"].as_str().unwrap_or(""),h["tax"].as_str().unwrap_or("")),
   "state":"calculatedDraft","inputMethod":"autoBills","amountReadyForReview":true,"lines":[],"issues":[],"sourceBlockers":[],"requirements":[],"paymentAllowed":false});
  if code=="112BNF0003" && h["grossRent"]=="9339485" && day(h,"periodStart").unwrap()<=NaiveDate::from_ymd_opt(2026,5,22).unwrap(){
   item["sourceBlockers"]=json!(["2026/05/22 已有付款紀錄 202605060012，請核對，勿重送"]);
  }
  out.push(item)
 }
 out
}

#[test]
fn s2_real_payment_ledger(){
 // 資產管理清單 2-1 第 78、81 列，驗算代付稅額，不由歷史金額反推地主面積。
 let (tax,gross)=totals(Decimal::from(8894748));
 assert_eq!(tax,Decimal::from(444737));assert_eq!(gross,Decimal::from(9339485));
}
