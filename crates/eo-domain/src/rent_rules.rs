//! Recurring rental worksheets use final bill fields, never payable totals or lease-file presence.
mod contract_payments;
use chrono::{Datelike,Days,Months,NaiveDate};
use serde_json::{json,Value};
#[cfg(test)] mod request_amount_tests { include!("rent_request_amount_tests.rs"); }
fn date(v:&Value)->Result<NaiveDate,String>{NaiveDate::parse_from_str(v.as_str().unwrap_or(""),"%Y-%m-%d").map_err(|_|"日期格式不正確".into())}
pub fn validate(v:&Value)->Result<(),String>{
 if v["calculationType"]=="annualReference" && v["rounding"].is_null(){return validate(&resolved_amount_rule(v));}
 if v["calculationType"]=="generationTariff" {let mut mapped=v.clone();mapped["calculationType"]=json!("percentage");mapped["basis"]=json!("untaxed");return validate(&mapped);}

 if !["pending","confirmed"].contains(&v["status"].as_str().unwrap_or("")){return Err("規則狀態不正確".into())}
 if !["missing","excerpt","complete"].contains(&v["leaseEvidence"]["status"].as_str().unwrap_or("")){return Err("租約附件狀態不正確".into())}
 let ids=v["leaseEvidence"]["attachmentIds"].as_array().ok_or("缺少附件清單")?;
 if ids.len()>100 || ids.iter().any(|i|i.as_i64().unwrap_or(0)<=0){return Err("附件清單不正確".into())}
 if v["leaseEvidence"]["status"]!="missing"&&ids.is_empty(){return Err("節錄或完整租約須指定附件".into())}
 if !v["validFrom"].is_null(){date(&v["validFrom"])?;}
 if !v["validTo"].is_null(){let end=date(&v["validTo"])?;if !v["validFrom"].is_null()&&end<date(&v["validFrom"])?{return Err("規則生效期間不正確".into())}}
 if !v["ownerInstallments"].is_null(){installment_lines(v,1)?;}
 if v["status"]=="pending"{return Ok(())}
 if v["sourceConflicts"].as_array().is_some_and(|a|!a.is_empty()){return Err("原始資料有衝突，請先確認適用規則".into())}
 date(&v["validFrom"])?;
 let kind=v["calculationType"].as_str().unwrap_or("percentage");
 if !["percentage","fixed","areaRate","percentageFloor","annualReference"].contains(&kind){return Err("此類型尚待確認，請儲存待確認規則".into())}
 let anchor=date(&v["cycleAnchor"])?;
 if anchor.day()>28||!(1..=12).contains(&v["cycleMonths"].as_u64().unwrap_or(0)){return Err("週期須為1至12個月，錨點日期須為1至28日".into())}
 let mut sample=v.clone();sample["periodStart"]=json!(anchor.to_string());sample["periodEnd"]=json!(anchor.to_string());sample["receipts"]=json!([]);
 if kind=="percentage" {crate::rent_payment::calculate(&sample)?;} else {
  if !["total","perReceipt"].contains(&v["rounding"].as_str().unwrap_or(""))||number(&v["taxPercent"]).is_none_or(|n|n>rust_decimal::Decimal::from(100)){return Err("取整或稅率待確認".into())}
  for key in ["payee","ruleSource"]{if v[key].as_str().unwrap_or("").trim().is_empty(){return Err(format!("缺少 {key}"))}}
  let mut probe=v.clone();
  if matches!(v["periodAllocationMethod"].as_str(),Some("calendarHalfDays"|"ownerQuarterBalance")) && kind=="fixed" {contract_payments::fixed(v,anchor.to_string().as_str())?;return Ok(())}
  // Validate annual parameters without inventing adjustment tiers or using actual revenue.
  if kind=="annualReference" {
   if number(&v["annualRent"]).is_none_or(|n|n<rust_decimal::Decimal::new(1,2))||number(&v["tolerancePercent"]).is_none_or(|n|n<=rust_decimal::Decimal::ZERO||n>rust_decimal::Decimal::from(100))||v["rounding"]!="total"||v["cycleMonths"]!=12{return Err("年租金、年度週期或調整門檻不正確".into())}
   probe["calculationType"]=json!("percentage");
  }
  let assessment=assess(&probe,&json!({"incomeAmount":"0","periodMonths":v["cycleMonths"]}));
  if let Some(issue)=assessment["missingInputs"].as_array().and_then(|a|a.first()){return Err(issue.as_str().unwrap_or("公式參數未完整").into())}
  if assessment["baseRentRaw"].is_null(){return Err("公式仍有分攤或分期條件待確認".into())}
  if ["percentageFloor","annualReference"].contains(&kind)&&!v["transfer"].is_boolean(){return Err("未指定轉供狀態".into())}
 }Ok(())
}
pub fn cycle(v:&Value,day:&str)->Result<(NaiveDate,NaiveDate),String>{
 // A dated original payment worksheet establishes this historical settlement only.
 // Never extrapolate an irregular period into future calendar cycles.
 let requested=date(&json!(day))?;
 let known:Vec<_>=v["verifiedSettlementPeriods"].as_array().into_iter().flatten().filter_map(|p|date(&p["start"]).ok().zip(date(&p["end"]).ok())).filter(|(a,b)|a<=b&&*a<=requested&&requested<=*b).collect();
 if known.len()==1{return Ok(known[0]);}
 if known.len()>1{return Err("原件結算區間重疊，請核對適用期間".into());}
 let anchor=date(&v["cycleAnchor"])?;let day=date(&json!(day))?;
 let months=v["cycleMonths"].as_u64().filter(|n|(1..=12).contains(n)).ok_or("週期未確認")? as u32;
 let delta=(day.year()-anchor.year())*12+day.month() as i32-anchor.month() as i32;
 let mut n=delta.div_euclid(months as i32);if day.day()<anchor.day(){n=(delta-1).div_euclid(months as i32)}
 let offset=n*months as i32;
 let start=if offset>=0{anchor.checked_add_months(Months::new(offset as u32))}else{anchor.checked_sub_months(Months::new((-offset) as u32))}.ok_or("日期超界")?;
 let end=start.checked_add_months(Months::new(months)).and_then(|d|d.checked_sub_days(Days::new(1))).ok_or("日期超界")?;Ok((start,end))
}
pub fn pending(issue:&str)->Value{json!({"state":"pending","inputMethod":"autoBills","paymentAllowed":false,"baseRent":null,"tax":null,"grossRent":null,"issues":[issue],"requirements":[issue],"lines":[]})}
fn strict_preview(v:&Value,day:&str,bills:&[Value])->Value{
 let run=||->Result<Value,String>{validate(v)?;if v["status"]!="confirmed"{return Err("租金規則待確認".into())}
 let(a,b)=cycle(v,day)?;
 if a<date(&v["validFrom"])?||(!v["validTo"].is_null()&&b>date(&v["validTo"])?){return Err("規則未涵蓋完整計算週期".into())}
 let mut input=v.clone();input["periodStart"]=json!(a.to_string());input["periodEnd"]=json!(b.to_string());let mut rows=Vec::new();
 for bill in bills{
 let kind=bill["docType"].as_str().unwrap_or("");if !["renewableSurplus","renewableNoSurplus","retailerSale"].contains(&kind){continue}
 if date(&bill["end"]).is_ok_and(|end|end<a)||date(&bill["start"]).is_ok_and(|start|start>b){continue}
 let start=date(&bill["start"]).map_err(|_|format!("單據 {} 缺少有效起日",bill["id"]))?;let end=date(&bill["end"]).map_err(|_|format!("單據 {} 缺少有效迄日",bill["id"]))?;if end<a||start>b{continue}
 let key=if v["basis"]=="gross"{"electricityFeeTotal"}else{"purchaseEnergyFee"};
 let amount=&bill[key];let text=|x:&Value|if x.is_number(){json!(x.to_string())}else{x.clone()};
 if bill["kwh"].is_null(){return Err("缺少來源單據度數".into())}
 rows.push(json!({"source":if kind=="retailerSale"{"transfer"}else{"taipower"},"start":bill["start"],"end":bill["end"],"amount":text(amount),"kwh":text(&bill["kwh"]),"attachmentId":bill["attachmentId"],"page":bill["page"].as_u64().unwrap_or(1),"sourceRow":format!("bill:{}",bill["id"])}));
 }
 input["receipts"]=json!(rows);let mut result=crate::rent_payment::calculate(&input)?;result["inputMethod"]=json!("autoBills");result["requirements"]=result["issues"].clone();result["note"]=json!("依已確認規則與電費單最終欄位自動試算；非審核通過或已付款。");Ok(result)};
 let mut result=run().unwrap_or_else(|e|pending(&e));
 if let Some(lines)=result["lines"].as_array_mut(){for line in lines{let original=bills.iter().find(|b|line["sourceRow"]==format!("bill:{}",b["id"]));line["page"]=original.map(|b|b["page"].clone()).unwrap_or(Value::Null);line["billId"]=original.map(|b|b["id"].clone()).unwrap_or(Value::Null);}}
 result["sourceBillIds"]=json!(bills.iter().filter(|b|["renewableSurplus","renewableNoSurplus","retailerSale"].contains(&b["docType"].as_str().unwrap_or(""))).filter(|b|cycle(v,day).is_ok_and(|(a,z)|b["start"].as_str().is_some_and(|s|s<=z.to_string().as_str())&&b["end"].as_str().is_some_and(|s|s>=a.to_string().as_str()))).map(|b|b["id"].clone()).collect::<Vec<_>>());
 result["evidenceStatus"]=v["leaseEvidence"]["status"].clone();result["leaseEvidence"]=v["leaseEvidence"].clone();result
}

// Formula capability is independent of administrative approval and lease evidence.
fn number(v:&Value)->Option<rust_decimal::Decimal>{use std::str::FromStr;let s=if let Some(s)=v.as_str(){s.to_owned()}else{v.to_string()};rust_decimal::Decimal::from_str(&s).ok().filter(|d|*d>=rust_decimal::Decimal::ZERO&&*d<=rust_decimal::Decimal::from(1_000_000_000_000i64))}
fn amount(v:Option<rust_decimal::Decimal>)->Value{v.map(|d|json!(d.normalize().to_string())).unwrap_or(Value::Null)}
#[cfg(test)] mod documented_gross_floor_tests {
 use super::*;
 #[test] fn explicit_tax_inclusive_minimum_compares_after_tax(){
  let rule=json!({"calculationType":"percentageFloor","basis":"untaxed","percent":"12","minimumRent":"10000","minimumUnit":"cycle","minimumBasis":"gross","minimumComparison":"grossAfterTax","cycleMonths":1,"taxMode":"added","taxPercent":"5","rounding":"total"});
  assert_eq!(assess(&rule,&json!({"incomeAmount":"50000","periodMonths":1}))["grossRent"],"10000");
  assert_eq!(assess(&rule,&json!({"incomeAmount":"100000","periodMonths":1}))["grossRent"],"12600");
  let mut unknown=rule.clone();unknown["taxPercent"]=Value::Null;
  assert!(assess(&unknown,&json!({"incomeAmount":"50000","periodMonths":1}))["baseRentRaw"].is_null());
 }
}
fn resolved_amount_rule(v:&Value)->Value {
 let mut rule=v.clone();
 // A missing rounding choice must not hide an unambiguous annual base.
 if v["calculationType"]=="annualReference" && v["rounding"].is_null() {
  rule["rounding"]=json!("total");
  rule["roundingSource"]=json!("年度試算預設總額四捨五入至元；契約另有指定時依契約");
 }
 let payee=v["payee"].as_str().unwrap_or("").trim();
 if v["taxMode"]=="added" && v["taxPercent"].is_null() && (payee.contains("股份有限公司")||payee.ends_with("有限公司")||payee.contains("(股)公司")||payee.contains("（股）公司")) {
  rule["taxPercent"]=json!("5");rule["taxPercentSource"]=json!("已確認作業：公司租金明列外加時帶入5%；含分公司，不套用個人或其他機構");
 }
 rule
}
fn amount_ready(v:&Value,gross:Option<rust_decimal::Decimal>,missing:&[String])->bool {
 gross.is_some() && missing.is_empty() && ["payee","ruleSource"].iter().all(|k|v[*k].as_str().is_some_and(|s|!s.trim().is_empty()))
}
pub fn assess(v:&Value,input:&Value)->Value{
 if !v["ownerInstallments"].is_null(){
  if let Err(e)=installment_lines(v,1){return pending(&e)}
  return json!({"status":v["status"],"knownInputs":v,"grossRent":null,"annualRentReference":amount(number(&v["fixedAmount"])),"formulaSummary":"依各地主到期月份及分期金額加總，選擇月份查看當期金額","paymentAllowed":false,"amountReadyForReview":false,"issues":[],"lines":[]});
 }
 let resolved=resolved_amount_rule(v);let v=&resolved;
 if v["calculationType"]=="generationTariff" {
  let mut mapped=v.clone();mapped["calculationType"]=json!("percentage");mapped["basis"]=json!("untaxed");
  let kwh=number(&input["generationKwh"]);let tariff=number(&v["feedInTariff"]).or_else(||number(&input["feedInTariff"]));
  let mut params=input.clone();params["incomeAmount"]=amount(kwh.zip(tariff).and_then(|(a,b)|a.checked_mul(b)));
  let mut out=assess(&mapped,&params);let mut missing=Vec::new();
  if kwh.is_none(){missing.push(json!("缺少發電度數"));}if tariff.is_none(){missing.push(json!("缺少躉購費率"));}
  if !missing.is_empty(){for key in ["missingInputs","requirements","issues"]{let mut items=out[key].as_array().cloned().unwrap_or_default();items.retain(|x|!x.as_str().is_some_and(|s|s.contains("incomeAmount")));items.extend(missing.clone());out[key]=json!(items);}}
  out["knownInputs"]=v.clone();out["formulaSummary"]=json!(format!("發電度數 × 躉購費率 × {}%",v["percent"].as_str().unwrap_or("待補")));return out;
 }
 use rust_decimal::{Decimal,RoundingStrategy};
 if v["calculationType"]=="notApplicable"&&v["rentRequired"]==false {
 return json!({"status":v["status"],"state":"notApplicable","readiness":"notApplicable","formulaSummary":"業主自建案，不需付租金；不影響電費流程","rentRequired":false,"knownInputs":v,"missingInputs":[],"requirements":[],"issues":[],"warnings":[],"baseRentRaw":null,"baseRent":null,"taxRaw":null,"tax":null,"grossRentRaw":null,"grossRent":null,"paymentAllowed":false,"inputMode":"manualTrial","inputMethod":"manualTrial","lines":[]});
 }
 let mut missing:Vec<String>=Vec::new();let mut warnings:Vec<String>=Vec::new();
 if let Some(note)=v["roundingSource"].as_str(){warnings.push(note.into());}
 let kind=v["calculationType"].as_str().unwrap_or("percentage");
 let mut get=|key:&str|{let n=number(&v[key]);if n.is_none(){missing.push(format!("缺少 {key}"));}n};
 let rate=if ["percentage","percentageFloor","annualReference"].contains(&kind){get("percent").filter(|n|*n<=Decimal::from(100))}else{None};
 let invalid_rate=rate.is_none()&&["percentage","percentageFloor","annualReference"].contains(&kind)&&number(&v["percent"]).is_some();
 let fixed=if kind=="fixed"{get("fixedAmount")}else{None};
 let area=if kind=="areaRate"{get("area")}else{None};let unit_rate=if kind=="areaRate"{get("unitRate")}else{None};
 let minimum=if kind=="percentageFloor"{get("minimumRent")}else{None};
 let annual=if kind=="annualReference"{get("annualRent")}else{None};let tolerance=if kind=="annualReference"{get("tolerancePercent")}else{None};
 if invalid_rate{missing.push("比例必須介於 0 與 100".into())}
 let months=number(&input["periodMonths"]).or_else(||number(&v["cycleMonths"])).filter(|m|*m>Decimal::ZERO&&*m<=Decimal::from(120));
 let factor=|unit:&Value|->Option<Decimal>{match unit.as_str(){Some("month")=>months,Some("year")=>months.map(|m|m/Decimal::from(12)),Some("cycle")=>Some(Decimal::ONE),_=>None}};
 let basis_ok=["gross","untaxed"].contains(&v["basis"].as_str().unwrap_or(""));
 let income=number(&input["incomeAmount"]);
 if rate.is_some()&&!basis_ok{missing.push("缺少收入基底 basis".into())}
 if rate.is_some()&&income.is_none(){missing.push("尚無可計算的售電收入；需同案場、對應期間的台電售電或轉供電費單，用電支出不能當作租金收入".into())}
 let proportional=if basis_ok{income.zip(rate).map(|(i,r)|i*r/Decimal::from(100))}else{None};
 let mut raw=match kind{
 "percentage"=>proportional,
 "fixed"=>{if factor(&v["fixedUnit"]).is_none(){missing.push("缺少固定租金單位或試算月數 fixedUnit / periodMonths".into())}fixed.zip(factor(&v["fixedUnit"])).map(|(a,b)|a*b)},
 "areaRate"=>{if v.get("rateAreaUnit").unwrap_or(&v["rateUnit"]).as_str().is_none(){missing.push("缺少單價面積單位 rateAreaUnit".into());None}else if v.get("rateAreaUnit").unwrap_or(&v["rateUnit"]).as_str().is_some_and(|u|Some(u)!=v["areaUnit"].as_str()){missing.push("面積與單價單位不同，缺少換算依據".into());None}else if v["areaUnit"].as_str().unwrap_or("").is_empty(){missing.push("缺少面積單位 areaUnit".into());None}else{if factor(&v["ratePeriod"]).is_none(){missing.push("缺少單價期間或試算月數 ratePeriod / periodMonths".into())}area.zip(unit_rate).zip(factor(&v["ratePeriod"])).map(|((a,r),f)|a*r*f)}},
 "percentageFloor" if v["minimumComparison"]=="grossAfterTax" => {
  // Only explicit source-backed inclusive floors use this comparison. Never
  // interpret an unrelated income basis as the rental minimum tax treatment.
  let tax_rate=number(&v["taxPercent"]).filter(|t|*t<=Decimal::from(100));
  if v["taxMode"]!="added" || v["minimumBasis"]!="gross" || tax_rate.is_none(){missing.push("含稅最低額比較缺少明確外加稅率".into());None}
  else if let Some(f)=factor(&v["minimumUnit"]){proportional.zip(minimum).map(|(p,m)|p.max(m*f/(Decimal::ONE+tax_rate.unwrap()/Decimal::from(100))))}
  else{missing.push("缺少最低額期間或試算月數 minimumUnit / periodMonths".into());None}
 },
 "percentageFloor"=>{if !["gross","untaxed"].contains(&v["minimumBasis"].as_str().unwrap_or("")){missing.push("最低額收入基底 minimumBasis 待確認".into());None}else if v["minimumBasis"].as_str().is_some_and(|b|Some(b)!=v["basis"].as_str()){missing.push("最低額與比例租金稅基不同，待確認稅務及比較方式".into());None}else{if factor(&v["minimumUnit"]).is_none(){missing.push("缺少最低額期間或試算月數 minimumUnit / periodMonths".into())}proportional.zip(minimum.zip(factor(&v["minimumUnit"]))).map(|(p,(m,f))|p.max(m*f))}},
 "annualReference" if matches!(v["tierSchedule"].as_str(),Some("guochang-renewal-115"|"dengfa-renewal-115"|"school-inward-5"))=>{
    let guochang=v["tierSchedule"]=="guochang-renewal-115";
    let inward=v["tierSchedule"]=="school-inward-5";
    let code_ok=match v["tierSchedule"].as_str(){
        Some("school-inward-5")=>matches!(v["sourceProjectCode"].as_str(),Some("107RCY0010"|"107RJC0038")),
        Some("guochang-renewal-115")=>v["sourceProjectCode"]=="106RLS0003",
        _=>v["sourceProjectCode"]=="106RCY0013",
    };
    if !code_ok || tolerance!=Some(Decimal::from(5)) || months!=Some(Decimal::from(12)) {
        missing.push("年度級距須與專案、5% 門檻及完整年度相符".into());
        None
    } else if let (Some(p),Some(a))=(proportional,annual.filter(|a|*a>Decimal::ZERO)) {
        let ratio=p*Decimal::from(100)/a;
        // 依各案第五條以未取整比值分檔；整 5% 的文字空隙及 200% 以上沿用人工核對。
        match crate::rent_cycle::tier_percent(ratio) {
            Ok(upper)=>{
                let tier=if (guochang || inward) && ratio>Decimal::from(105) {upper-Decimal::from(5)} else {upper};
                Some(a*tier/Decimal::from(100))
            }
            Err(e)=>{missing.push(e.into());None}
        }
    } else {None}
 },
 "annualReference" if v["tierSchedule"]=="shijia-115-original"=>{match (proportional,annual){(Some(p),Some(a)) if a>Decimal::ZERO=>{match crate::rent_cycle::tier_percent(p*Decimal::from(100)/a){Ok(t)=>Some(a*t/Decimal::from(100)),Err(e)=>{missing.push(e.into());None}}},_=>None}},
 "annualReference"=>{match (proportional,annual,tolerance){(Some(p),Some(a),Some(t)) if a>=Decimal::new(1,2)&&t>Decimal::ZERO&&t<=Decimal::from(100)=>{if v["rounding"]!="total"{missing.push("年度調整需確認總額取整方式".into());None}else if (p.round_dp_with_strategy(0,RoundingStrategy::MidpointAwayFromZero)*Decimal::from(100)/a-Decimal::from(100)).abs()<t{Some(a)}else{missing.push("年度調整級距及邊界適用方式待確認".into());None}},_=>None}},
 _=>{missing.push("計算類型尚未支援".into());None}};
 let cycle_reference=if kind=="fixed"&&v["fixedUnit"]=="cycle"{fixed}else{None};
 if cycle_reference.is_some()&&input.get("periodMonths").is_some_and(|m|!m.is_null())&&number(&input["periodMonths"])!=number(&v["cycleMonths"]) {
 missing.push("試算月數與付款週期不同；每期金額僅供參考，請依原付款週期試算，不推定跨期加總或比例分攤".into());raw=None;
 }
 let annual_reference=if kind=="fixed"&&v["fixedUnit"]=="year"{fixed}else{None};
 if (v["periodAllocationUnknown"]==true || matches!(v["periodAllocationMethod"].as_str(),Some("calendarHalfDays"|"ownerQuarterBalance")))&&annual_reference.is_some()&&number(&input["periodMonths"])!=Some(Decimal::from(12)) {
 missing.push(if matches!(v["periodAllocationMethod"].as_str(),Some("calendarHalfDays"|"ownerQuarterBalance")){"請選擇結算日期，依當期天數或分戶尾差計算"}else{"分期算法待確認；已知年額不推定平均分期"}.into());raw=None;
 }
 let group_reference=if v["groupAllocationMissing"]==true&&kind=="fixed"{raw}else{None};
 if v["groupAllocationMissing"]==true {
 if group_reference.is_some(){warnings.push("尚未提供個別分攤；整組金額只計一次，不列為本案場應付".into());}
 else if kind!="fixed"{missing.push("共同地主整組金額，個別案場分配待確認".into());}
 raw=None;
 }
 // Preserve the known proportional reference, but do not choose between conflicting originals.
 if let Some(conflicts)=v["sourceConflicts"].as_array().filter(|a|!a.is_empty()) {
  for conflict in conflicts {missing.push(format!("原始資料需確認：{}",conflict.as_str().unwrap_or("資料不一致")));}
  raw=None;
 }
 let rounding=v["rounding"].as_str().unwrap_or("");
 let rounded=if rounding=="total"{raw.map(|n|n.round_dp_with_strategy(0,RoundingStrategy::MidpointAwayFromZero))}else if rounding=="perReceipt"&&rate.is_some(){warnings.push("逐筆取整須提供逐筆收入；目前顯示未取整基數".into());None}else{if rounding!="perReceipt"{warnings.push("取整方式待確認；先顯示未取整基數".into())}raw};
 let base=rounded.or(raw);
 let tax_rate=number(&v["taxPercent"]).filter(|n|*n<=Decimal::from(100));
 let stated_amount=v["taxMode"].is_null()&&v["taxSourceValue"]=="N/A"&&["AV","AZ"].iter().any(|k|v["sourceValues"][*k]=="N/A");
 if tax_rate.is_none(){warnings.push(if v["taxMode"]=="included"||stated_amount{"依原表金額產生租金申請；稅額與扣繳拆分另列，不宣稱稅額為零".into()}else{"外加稅額尚無依據，不能認定申請總額".into()})}
 let tax_raw=base.zip(tax_rate).map(|(b,t)|if v["taxMode"]=="included"{b-b/(Decimal::ONE+t/Decimal::from(100))}else{b*t/Decimal::from(100)});
 let gross_raw=if v["taxMode"]=="included"||stated_amount{base}else{base.zip(tax_raw).map(|(b,t)|b+t)};
 let final_rounding=rounding=="total"||(rounding=="perReceipt"&&rate.is_none());
 // Exact integral amounts are invariant under rounding; do not invent a policy.
 let exact_whole=base.is_some_and(|n|n.fract().is_zero()) && tax_raw.is_some_and(|n|n.fract().is_zero()) && ["added","included"].contains(&v["taxMode"].as_str().unwrap_or(""));
 let tax=if final_rounding{tax_raw.map(|t|t.round_dp_with_strategy(0,RoundingStrategy::MidpointAwayFromZero))}else if exact_whole||rounding.is_empty(){tax_raw}else{None};
 let unrounded_gross=if v["taxMode"]=="included"||stated_amount{base}else{base.zip(tax).map(|(a,b)|a+b)};
 let gross=if rounding.is_empty(){if unrounded_gross.is_some_and(|n|n.scale()>2){warnings.push("未設定契約進位方式；申請總額採系統貨幣精度小數2位四捨五入，未進位原值另存，供財務核對".into());}unrounded_gross.map(|n|n.round_dp_with_strategy(2,RoundingStrategy::MidpointAwayFromZero))}else{unrounded_gross};
 if v["status"]!="confirmed"{warnings.push("規則尚待確認；試算不代表核准付款".into())}
 if v["validFrom"].is_null(){warnings.push("適用起日待確認".into())}
 if v["cycleAnchor"].is_null(){warnings.push("週期錨點待確認；無法自動組成整期".into())}
 if v["leaseEvidence"]["status"]!="complete"{warnings.push("租約附件尚未完整".into())}
 let val=|k:&str|v[k].as_str().map(str::to_owned).unwrap_or_else(||if v[k].is_null(){"待確認".into()}else{v[k].to_string()});
 let summary=match kind{
 "percentage" if v["saleRates"].is_object()=>format!("（台電購電度數 × {} ＋ 轉供度數 × {}）× {}%",v["saleRates"]["taipower"].as_str().unwrap_or("待補"),v["saleRates"]["transfer"].as_str().unwrap_or("待補"),val("percent")),"percentage"=>format!("{}收入 × {}%",if v["basis"]=="untaxed"{"未稅"}else if v["basis"]=="gross"{"含稅"}else{"基底待確認"},val("percent")),"fixed"=>format!("固定租金 {} / {}",val("fixedAmount"),val("fixedUnit")),"areaRate"=>format!("{} {} × {} / {}",val("area"),val("areaUnit"),val("unitRate"),val("ratePeriod")),"percentageFloor"=>format!("收入 × {}%，最低 {} / {}",val("percent"),val("minimumRent"),val("minimumUnit")),"annualReference"=>format!("收入 × {}%，參考年租金 {}，調整門檻 {}%",val("percent"),val("annualRent"),val("tolerancePercent")),_=>"公式待確認".into()};
 for x in v["sourceMissing"].as_array().into_iter().flatten(){if let Some(t)=x.as_str(){warnings.push(format!("來源待補：{t}"));}}
 for x in v["sourceWarnings"].as_array().into_iter().flatten(){if let Some(t)=x.as_str(){warnings.push(t.to_owned());}}
 json!({"status":v["status"],"state":if raw.is_some(){"provisionalCalculation"}else if group_reference.is_some(){"groupReference"}else{"pending"},"formulaSummary":summary,"readiness":if raw.is_some(){"calculable"}else if group_reference.is_some(){"groupReference"}else if annual_reference.is_some()&&v["periodAllocationUnknown"]==true{"annualReference"}else{"missingInputs"},"knownInputs":v,"missingInputs":missing,"requirements":missing,"issues":missing,"warnings":warnings,"baseRentRaw":amount(raw.take()),"baseRent":amount(base),"tax":amount(tax),"grossRent":amount(gross),"amountReadyForReview":amount_ready(v,gross,&missing),"amountPrecision":if rounding.is_empty(){"systemCurrency2dp"}else{rounding},"amountTaxBasis":if stated_amount{"原表稅務欄N/A，申請額依原表；不另加未知稅額"}else{v["taxMode"].as_str().unwrap_or("unknown")},"taxRaw":amount(tax_raw),"grossRentRaw":amount(gross_raw),"referenceRent":amount(proportional),"annualRent":v["annualRent"],"partyGroup":v["partyGroup"],"groupReferenceRent":amount(group_reference),"annualRentReference":amount(annual_reference),"cycleRentReference":amount(cycle_reference),"groupAllocationMissing":v["groupAllocationMissing"],"periodAllocationUnknown":v["periodAllocationUnknown"],"sharedGroupKey":v["sharedGroupKey"],"sharedGroupLabel":v["sharedGroupLabel"],"sharedGroupMembers":v["sharedGroupMembers"],"paymentAllowed":false,"inputMode":"manualTrial","inputMethod":"manualTrial","lines":[],"income":amount(income),"periodMonths":input["periodMonths"]})
}

mod owner_installments;
use owner_installments::installment_lines;
pub fn preview(v:&Value,day:&str,bills:&[Value])->Value {
 if !v["ownerInstallments"].is_null(){return owner_installments::preview_due(v,day,bills);}

 let resolved=resolved_amount_rule(v);let v=&resolved;
 // A verified original can establish one historical formula without inventing
 // the complete lease validity or the next settlement anchor. Never persist the
 // scoped validation values, and never extend them to another period.
 if v["status"]!="confirmed" {
  if let Ok((a,b))=cycle(v,day) {
   let periods:Vec<_>=v["verifiedSettlementPeriods"].as_array().into_iter().flatten().filter(|p|p["start"]==a.to_string()&&p["end"]==b.to_string()&&p["formulaConfirmed"]==true&&p["transfer"].is_boolean()&&p["source"].as_str().is_some_and(|s|!s.trim().is_empty())).collect();
   if periods.len()==1 && v["sourceConflicts"].as_array().is_none_or(|x|x.is_empty()) {
    let mut scoped=v.clone();scoped["status"]=json!("confirmed");scoped["validFrom"]=json!(a.to_string());scoped["validTo"]=json!(b.to_string());scoped["cycleAnchor"]=json!(a.with_day(1).unwrap().to_string());scoped["transfer"]=periods[0]["transfer"].clone();
    // Preserve partial calculations when an unrelated term (e.g. tax) is unknown.
    {
     if validate(&scoped).is_err(){scoped["status"]=json!("pending");}
     let mut result=preview_inner(&scoped,day,bills);result["knownInputs"]=v.clone();result["status"]=v["status"].clone();result["historicalRuleConfirmed"]=json!(true);result["historicalRuleEvidence"]=periods[0].clone();
     if let Some(w)=result["warnings"].as_array_mut(){w.push(json!("本期公式已由歷史原件核對；不代表完整租約或下一期結算規則已確認"));}return result;
    }
   }
  }
 }
 preview_inner(v,day,bills)
}
fn preview_inner(v:&Value,day:&str,bills:&[Value])->Value {
 if v["transfer"].is_null() {if let Ok((a,b))=cycle(v,day) {
  let has_transfer=bills.iter().any(|r|r["docType"]=="retailerSale"&&date(&r["start"]).is_ok_and(|d|d<=b)&&date(&r["end"]).is_ok_and(|d|d>=a));
  let af=v["sourceValues"]["AF"].as_str().unwrap_or("").trim();
  let transfer=if has_transfer||NaiveDate::parse_from_str(af,"%Y-%m-%d").is_ok_and(|d|d<=b){Some(true)}else if ["尚未轉供","未轉供","無轉供"].contains(&af)||v["sourceValues"]["AC"]=="無轉供"{Some(false)}else{None};
  if let Some(t)=transfer {let mut mapped=v.clone();mapped["transfer"]=json!(t);return preview_inner(&mapped,day,bills);}
 }}

 if v["calculationType"]=="fixed" && v["groupAllocationMissing"]==true && v["sharedGroupKey"].as_str().is_some_and(|s|!s.is_empty()) {
  let meters:Vec<String>=v["groupMembers"].as_array().into_iter().flatten().filter_map(|m|m["customerNumber"].as_str()).map(|s|s.chars().filter(char::is_ascii_digit).collect()).collect();
  if meters.len()>=2 && meters.iter().all(|m|m.len()==11) && meters.iter().collect::<std::collections::BTreeSet<_>>().len()==meters.len() {
   let mut mapped=v.clone();mapped["groupAllocationMissing"]=json!(false);
   let mut result=preview_inner(&mapped,day,bills);
   result["amountScope"]=json!("sharedGroup");result["paymentGroup"]=json!({"key":v["sharedGroupKey"],"meters":meters,"source":format!("資產表已載合併年額：{}",v["sharedGroupKey"].as_str().unwrap()),"calculation":"fixedGroupOnce"});
   result["note"]=json!("此為整組年租金，非個別案場分攤；所有成員核對後只建立一張合併付款單。");return result;
  }
 }

 if v["calculationType"]=="generationTariff" {
  let mut mapped=v.clone();mapped["calculationType"]=json!("percentage");mapped["basis"]=json!("untaxed");
  let sources:Vec<Value>=bills.iter().map(|b|{let mut x=b.clone();let tariff=number(&v["feedInTariff"]).or_else(||number(&b["unitPrice"]));let value=amount(number(&b["kwh"]).zip(tariff).and_then(|(a,r)|a.checked_mul(r)));x["purchaseEnergyFee"]=value.clone();x["electricityFeeTotal"]=value;x}).collect();
  let mut result=preview(&mapped,day,&sources);result["calculationType"]=json!("generationTariff");result["formulaSummary"]=assess(v,&json!({}))["formulaSummary"].clone();
  if sources.iter().any(|b|b["purchaseEnergyFee"].is_null()){for key in ["issues","requirements"]{if let Some(a)=result[key].as_array_mut(){a.push(json!("來源單據缺少發電度數或躉購費率，不以售電收入代替"));}}}return result;
 }
 if let Ok((a,b))=cycle(v,day) {
  if date(&v["validFrom"]).is_ok_and(|from|a<from)||date(&v["validTo"]).is_ok_and(|to|b>to){return pending("規則未涵蓋完整計算週期")}
 }
 if v["calculationType"]=="fixed" && matches!(v["periodAllocationMethod"].as_str(),Some("calendarHalfDays"|"ownerQuarterBalance")){
  return contract_payments::fixed(v,day).unwrap_or_else(|e|pending(&e));
 }
 let mut assessment=assess(v,&json!({}));
 if assessment["state"]=="notApplicable"{assessment["inputMode"]=json!("autoBills");assessment["inputMethod"]=json!("autoBills");return assessment;}
 if v["status"]=="confirmed" {
  if let Err(e)=validate(v){return pending(&e)}
  match cycle(v,day){Ok((a,b)) if a>=date(&v["validFrom"]).unwrap()&&(v["validTo"].is_null()||b<=date(&v["validTo"]).unwrap())=>{assessment["periodStart"]=json!(a.to_string());assessment["periodEnd"]=json!(b.to_string());},_=>return pending("規則未涵蓋完整計算週期")}
 }
 for key in ["payee","basis","percent","taxPercent","taxMode","rounding","calculationType","paymentDeadline","ruleSource","leaseEvidence"]{assessment[key]=v[key].clone();}
 assessment["evidenceStatus"]=v["leaseEvidence"]["status"].clone();
 if v["status"]=="confirmed"&&!assessment["grossRent"].is_null(){assessment["state"]=json!("calculatedDraft");}
 assessment["inputMode"]=json!("autoBills");assessment["inputMethod"]=json!("autoBills");
 if ["fixed","areaRate"].contains(&v["calculationType"].as_str().unwrap_or("")){return assessment;}
 let (a,b)=match cycle(v,day){Ok(c)=>c,Err(_)=>{assessment["sourceBlockers"]=json!(["缺少可用週期或錨點，無法自動組成整期"]);return assessment}};
 let mut checker=v.clone();checker["status"]=json!("confirmed");checker["calculationType"]=json!("percentage");checker["percent"]=json!("0");checker["taxPercent"]=json!("0");checker["rounding"]=json!("total");checker["payee"]=json!("來源覆蓋檢查");checker["ruleSource"]=json!("來源覆蓋檢查");
 // A surrogate checks source coverage only, never supplies missing business terms.
 if checker["validFrom"].is_null(){checker["validFrom"]=json!(a.to_string());}
 // The coverage-only surrogate needs an anchor for validation. Historical
 // settlement dates do not establish the real contract's future anchor.
 if checker["cycleAnchor"].is_null(){checker["cycleAnchor"]=json!(a.with_day(1).unwrap().to_string());}
 if checker["transfer"].is_null(){checker["transfer"]=json!(false);}
 checker["leaseEvidence"]=json!({"status":"missing","attachmentIds":[]});checker["taxMode"]=json!("added");
 let rated;
 let bills=if v["saleRates"].is_object(){
  rated=contract_payments::rate_sources(v,bills);
  rated.as_slice()
 }else{bills};
 let checked=strict_preview(&checker,day,bills);
 let source_coverage_complete=checked["issues"].as_array().is_some_and(|a|a.is_empty());
 let mut blockers=checked["issues"].as_array().cloned().unwrap_or_default();
 // Unknown lease metadata is a review note, not a missing formula. Explicit dates above remain enforced.
 if v["transfer"].is_null(){blockers.push(json!("轉供來源範圍待確認"));}
 let mut calculated=assess(v,&json!({"incomeAmount":checked["income"],"periodMonths":v["cycleMonths"]}));
 if source_coverage_complete && v["rounding"]=="total" {
  calculated["periodTrialGross"]=calculated["grossRent"].clone();
  calculated["periodTrialTax"]=calculated["tax"].clone();
 }
 let mut lines=checked["lines"].as_array().cloned().unwrap_or_default();
 // Coverage uses a zero-rate surrogate; expose only actual rule contributions in source lines.
 for line in &mut lines {
  use rust_decimal::{Decimal,RoundingStrategy};
  let contribution=number(&line["income"]).zip(number(&v["percent"]).filter(|rate|*rate<=Decimal::from(100))).filter(|_|["percentage","percentageFloor","annualReference","generationTariff"].contains(&v["calculationType"].as_str().unwrap_or("percentage"))).map(|(income,rate)|income*rate/Decimal::from(100));
  line["proportionalRent"]=amount(contribution);line["roundedRent"]=amount(contribution.map(|n|n.round_dp_with_strategy(0,RoundingStrategy::MidpointAwayFromZero)));
  line["contributionOnly"]=json!(true);line["note"]=json!("單筆收入的比例租金貢獻，非整期應付；最低額及年度調整須按完整週期計算");
 }
 if source_coverage_complete && v["calculationType"]=="percentage" && v["rounding"]=="perReceipt" && !lines.is_empty() {
  let amounts:Option<Vec<_>>=lines.iter().map(|line|number(&line["roundedRent"])).collect();
  if let Some(values)=amounts {calculated["periodTrialBase"]=amount(Some(values.into_iter().sum()));}
 }
 if !blockers.is_empty(){calculated["partialSourceBase"]=if blockers.iter().any(|b|b.as_str().is_some_and(|s|s.contains("重複")||s.contains("重疊"))){Value::Null}else{calculated["referenceRent"].clone()};for key in ["baseRentRaw","baseRent","tax","grossRent","taxRaw","grossRentRaw"]{calculated[key]=Value::Null;}calculated["state"]=json!("missingOrConflictingSources");}
 else if !calculated["baseRentRaw"].is_null()&&v["rounding"]=="perReceipt"&&["percentage","percentageFloor"].contains(&v["calculationType"].as_str().unwrap_or("percentage")){
   use rust_decimal::{Decimal,RoundingStrategy};
   if let Some(rate)=number(&v["percent"]).filter(|n|*n<=Decimal::from(100)){let sum:Decimal=lines.iter().filter_map(|l|number(&l["income"])).map(|n|(n*rate/Decimal::from(100)).round_dp_with_strategy(0,RoundingStrategy::MidpointAwayFromZero)).sum();
   let base=if v["calculationType"]=="percentageFloor"{number(&assess(v,&json!({"incomeAmount":"0","periodMonths":v["cycleMonths"]}))["baseRentRaw"]).map(|n|n.max(sum))}else{Some(sum)};
   let tax_raw=base.zip(number(&v["taxPercent"]).filter(|n|*n<=Decimal::from(100))).map(|(n,t)|if v["taxMode"]=="included"{n-n/(Decimal::ONE+t/Decimal::from(100))}else{n*t/Decimal::from(100)});
   let tax=tax_raw.map(|n|n.round_dp_with_strategy(0,RoundingStrategy::MidpointAwayFromZero));
   calculated["baseRent"]=amount(base);calculated["taxRaw"]=amount(tax_raw);calculated["grossRentRaw"]=amount(if v["taxMode"]=="included"||calculated["amountTaxBasis"].as_str().is_some_and(|s|s.starts_with("原表稅務欄N/A")){base}else{base.zip(tax_raw).map(|(n,t)|n+t)});calculated["tax"]=amount(tax);calculated["grossRent"]=amount(if v["taxMode"]=="included"||calculated["amountTaxBasis"].as_str().is_some_and(|s|s.starts_with("原表稅務欄N/A")){base}else{base.zip(tax).map(|(n,t)|n+t)});
   if let Some(warnings)=calculated["warnings"].as_array_mut(){warnings.retain(|w|!w.as_str().is_some_and(|s|s.starts_with("逐筆取整須")));}}
 }
 for key in ["payee","basis","percent","taxPercent","taxMode","rounding","calculationType","paymentDeadline","minimumRent","minimumUnit","minimumBasis","tolerancePercent","ruleSource","leaseEvidence"]{calculated[key]=v[key].clone();}
 calculated["evidenceStatus"]=v["leaseEvidence"]["status"].clone();
 if v["calculationType"]=="annualReference" {
  use rust_decimal::{Decimal,RoundingStrategy};
  calculated["referenceRatioPercent"]=amount(number(&calculated["referenceRent"]).zip(number(&v["annualRent"]).filter(|n|*n>Decimal::ZERO)).map(|(r,a)|(r.round_dp_with_strategy(0,RoundingStrategy::MidpointAwayFromZero)*Decimal::from(100)/a).round_dp_with_strategy(2,RoundingStrategy::MidpointAwayFromZero)));
 }
 if v["status"]=="confirmed"&&!calculated["grossRent"].is_null(){calculated["state"]=json!("calculatedDraft");}
 calculated["amountReadyForReview"]=json!(blockers.is_empty() && amount_ready(v,number(&calculated["grossRent"]),&calculated["missingInputs"].as_array().into_iter().flatten().map(|v|v.to_string()).collect::<Vec<_>>()));
 calculated["sourceBlockers"]=json!(blockers);let mut issues=calculated["missingInputs"].as_array().cloned().unwrap_or_default();issues.extend(blockers);calculated["issues"]=json!(issues);calculated["lines"]=json!(lines);calculated["sourceBillIds"]=checked["sourceBillIds"].clone();calculated["periodStart"]=json!(a.to_string());calculated["periodEnd"]=json!(b.to_string());calculated["inputMode"]=json!("autoBills");calculated["inputMethod"]=json!("autoBills");calculated
}

/// Contributions are individually identified; they must never be summed as a full cycle.
pub fn source_contributions(v:&Value,bills:&[Value])->Value {
 if !v["ownerInstallments"].is_null(){return json!([]);}
 let kind=v["calculationType"].as_str().unwrap_or("percentage");
 if ["fixed","areaRate"].contains(&kind){
  // A monthly reference is independent of when the customer settles. Never prorate a cycle fee.
  let unit=if kind=="fixed"{&v["fixedUnit"]}else{&v["ratePeriod"]};
  if unit=="cycle" {
   return json!([{"sourceContributionRaw":if kind=="fixed"{amount(number(&v["fixedAmount"]))}else{Value::Null},"formulaSummary":assess(v,&json!({}))["formulaSummary"],"trialLabel":"每期固定租金參考","paymentAllowed":false,"note":"這是合約每期金額，尚未選定本次結算區間；不自行換算成月租或認定應付。"}]);
  }
  if unit!="month" && unit!="year" {return json!([])}
  let trial=assess(v,&json!({"periodMonths":if unit=="year"{12}else{1}}));
  return json!([{"sourceContributionRaw":if v["groupAllocationMissing"]==true{trial["groupReferenceRent"].clone()}else{trial["baseRentRaw"].clone()},"formulaSummary":trial["formulaSummary"],"trialLabel":if unit=="year"{if v["groupAllocationMissing"]==true{"年度固定租金參考（整組只計一次）"}else{"年度租金參考"}}else{"每月固定租金試算"},"missingInputs":trial["missingInputs"],"paymentAllowed":false,"note":"依已知時間單位列出基準金額；不代表本期應付，不自行推定跨期分攤。"}]);
 }
 if !["percentage","percentageFloor","annualReference","generationTariff"].contains(&kind){return json!([]);}
 let rated;
 let bills=if v["saleRates"].is_object(){rated=contract_payments::rate_sources(v,bills);rated.as_slice()}else{bills};
 json!(bills.iter().filter(|b|["renewableSurplus","renewableNoSurplus","retailerSale"].contains(&b["docType"].as_str().unwrap_or(""))).filter(|b|{
  !v["validFrom"].as_str().zip(b["end"].as_str()).is_some_and(|(from,end)|end<from)&&!v["validTo"].as_str().zip(b["start"].as_str()).is_some_and(|(to,start)|start>to)
 }).map(|b|{
 let key=if v["basis"]=="untaxed"{"purchaseEnergyFee"}else{"electricityFeeTotal"};
 let mut result=assess(v,&json!({"incomeAmount":b[key],"generationKwh":b["kwh"],"feedInTariff":b["unitPrice"]}));
 if !["percentage","percentageFloor","annualReference","generationTariff"].contains(&v["calculationType"].as_str().unwrap_or("percentage")){result["baseRentRaw"]=Value::Null;result["baseRent"]=Value::Null;}
 // Floors and annual adjustments apply to a whole period, never to one bill.
 let contribution=if ["percentage","percentageFloor","annualReference","generationTariff"].contains(&v["calculationType"].as_str().unwrap_or("percentage")){result["referenceRent"].clone()}else{Value::Null};
 let note=if kind=="percentage"{"依本張帳單收入先試算；整期金額另依結算區間彙整，不重複加總。"}else{"僅顯示本張收入的比例計算；最低租金、年度級距需整期資料才能結算。"};
 json!({"source":if b["docType"]=="retailerSale"{"transfer"}else{"taipower"},"billId":b["id"],"attachmentId":b["attachmentId"],"page":b["page"],"start":b["start"],"end":b["end"],"income":if ["gross","untaxed"].contains(&v["basis"].as_str().unwrap_or("")){b[key].clone()}else{Value::Null},"sourceContributionRaw":contribution,"sourceContributionGross":if ["percentage","generationTariff"].contains(&kind){result["grossRent"].clone()}else{Value::Null},"sourceContributionTax":if ["percentage","generationTariff"].contains(&kind){result["tax"].clone()}else{Value::Null},"formulaSummary":result["formulaSummary"],"missingInputs":result["missingInputs"],"trialLabel":"本張電費單租金試算","inputMode":"actualBillContribution","paymentAllowed":false,"note":note})
 }).collect::<Vec<_>>())
}
