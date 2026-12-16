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
   // 核定清冊可保留逐筆進位與找補。未提供時沿用原本全案加總取整。
   let optional=|k:&str|->Result<Option<Decimal>,&'static str>{
     if r[k].is_null()||r[k]==""{return Ok(None)}
     Decimal::from_str_exact(text(r,k)?).ok().filter(|n|n.fract().is_zero()&&n.abs()<=Decimal::from(3_000_000_000_i64))
       .map(Some).ok_or("租金與差額請填整數元")
   };
   let calculated=area*Decimal::from(300000);
   let approved=optional("approvedRent")?;
   if approved.is_some_and(|v|(v-calculated).abs()>Decimal::ONE){return Err("清冊年租與面積計算相差超過一元，請核對單位或另列找補")}
   let adjustment=optional("adjustment")?.unwrap_or_default();
   let prior=optional("priorAdjustment")?.unwrap_or_default();
   let amount=approved.unwrap_or(calculated)+adjustment+prior;
   base+=amount;
   lines.push(json!({"parcel":key,"owner":text(r,"owner")?,"payee":text(r,"payee")?,"area":area.normalize().to_string(),"approvedRent":approved.map(|v|v.to_string()),"adjustment":adjustment.to_string(),"priorAdjustment":prior.to_string(),"amount":amount.normalize().to_string()}));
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
   "formulaSummary":format!("{code} 承租公頃 × 300,000 元（有清冊採逐筆核定年租），加計本期與前期找補，合計四捨五入 {} 元，另加 5% 營業稅 {} 元",h["baseRent"].as_str().unwrap_or(""),h["tax"].as_str().unwrap_or("")),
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

#[test]
fn agency_adjustments_and_rounding(){
 let mut rule=json!({"sourceProjectCode":"111BNF0002","calculationType":"areaRate","areaUnit":"hectare","rateAreaUnit":"hectare","ratePeriod":"year","unitRate":"300000"});
 let mut c=json!({"periodStart":"2026-12-23","periodEnd":"2027-12-22","reason":"核對","owners":[{"parcel":"1","owner":"甲","payee":"甲","area":"0.078458","approvedRent":"23537","adjustment":"107","priorAdjustment":"9"}]});
 change(&mut rule,&c,1,None).unwrap();
 assert_eq!(rule["recipientHistory"][0]["baseRent"],"23653");
 c["owners"][0]["approvedRent"]=json!("235370");
 assert!(change(&mut rule,&c,2,None).is_err());
}
#[test]
#[ignore="requires anonymized source rows"]
fn agency_source_rows(){
 let Ok(path)=std::env::var("EO_AGENCY_ROWS") else{return};
 let data:Value=serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
 for (j,code,start,end,net,tax,gross) in [(0usize,"111BNF0001","2026-12-16","2027-12-15","34054954","1702748","35757702"),(1,"111BNF0002","2026-12-23","2027-12-22","8617437","430872","9048309")]{
 let mut rule=json!({"sourceProjectCode":code,"calculationType":"areaRate","areaUnit":"hectare","rateAreaUnit":"hectare","ratePeriod":"year","unitRate":"300000"});
 change(&mut rule,&json!({"periodStart":start,"periodEnd":end,"reason":"核對清冊","owners":data[j]}),1,None).unwrap();
 let v=&rule["recipientHistory"][0];
 assert_eq!(v["baseRent"],net);assert_eq!(v["tax"],tax);assert_eq!(v["grossRent"],gross);
 }
}
