// Opt-in, read-only cohort audit. Test inputs contain real masters, never credentials.
use super::*;
#[test]
#[ignore = "requires local master snapshot and output path"]
fn audit_complete_bill_and_cycle_cohort() {
 let src=std::env::var("EO_COHORT_INPUT").expect("EO_COHORT_INPUT");
 let out=std::env::var("EO_COHORT_OUTPUT").expect("EO_COHORT_OUTPUT");
 let stations:Vec<Value>=serde_json::from_str(&std::fs::read_to_string(src).unwrap()).unwrap();
 assert_eq!(stations.len(),126);
 let today=chrono::NaiveDate::from_ymd_opt(2026,12,11).unwrap();let mut report=Vec::new();
 for s in stations {
  let data=&s["data"];
  let station=json!({"id":s["id"],"name":s["name"],"companyName":s["company"],"companyCode":s["companyData"]["easyflowCompanyCode"],"easyflowDefaults":data["easyflowDefaults"],"counterpartyName":data["invoice"]["counterpartyName"],"counterpartyTaxId":data["invoice"]["counterpartyTaxId"]});
  let mut electric=Vec::new();
  for (kind,purpose) in [("renewableNoSurplus","primary"),("renewableSurplus","primary"),("renewableSurplus","payment"),("retailerSale","primary")] {
   // Explicit synthetic complete PDF fields, with NO hypothetical company code,
   // expected receipt date, invoice policy or rental rate supplied by this audit.
   let bill=json!({"docType":kind,"applicationPurpose":purpose,"customerNumberRaw":s["meter"],"billingPeriodStart":"2026-12-01","billingPeriodEnd":"2026-12-31","approvalState":"approved","totalAmount":"500","detailFields":{"purchaseEnergyFee":"100000","businessTax":"5000","electricityFeeTotal":"105000","meterRentalFee":"500","payableTotal":"500","serviceDepartment":"台灣電力公司台北區營業處","hasPaymentBarcode":kind=="renewableNoSurplus","invoiceNumber":"BBR12345678"},"ocrRaw":{"record":{"fields":{"buyerName":{"value":"天能綠電股份有限公司"},"buyerTaxId":{"value":"50987050"}}}}});
   let mut app=eo_domain::easyflow::build_application(&bill,&station,&json!([{"id":900001,"originalFilename":"ASSUMED-COMPLETE-BILL.pdf"}]));
   eo_domain::easyflow::fill_date_defaults(&mut app,today,data["easyflowDefaults"]["expectedReceiptDays"].as_i64());
   if app["invoiceSop"]["key"]=="tianneng_invoice" {app["invoiceAttachmentPairing"]=json!({"state":"matched","auditAssumption":"same-period fee list supplied"});}
   app["missingHandoffFields"]=json!(eo_domain::easyflow::missing_handoff_fields(&app));
   electric.push(json!({"docType":kind,"purpose":purpose,"application":app}));
  }
  let mut rent=Vec::new();
  for row in s["rules"].as_array().into_iter().flatten() {
   let mut row=row.clone();let r=&mut row["rule"];
   // The user assumes the exact settlement period has been provided. Calendar
   // dates are fixture inputs, not imported lease dates or production defaults.
   let months=r["cycleMonths"].as_u64().filter(|m|(1..=12).contains(m)).unwrap_or(12) as u32;
   let mut start=chrono::NaiveDate::from_ymd_opt(2026,13-months,1).unwrap();
   if let Some(from)=r["validFrom"].as_str().and_then(|s|chrono::NaiveDate::parse_from_str(s,"%Y-%m-%d").ok()){if start<from {start=from;}}
   let end=start.checked_add_months(chrono::Months::new(months)).unwrap().pred_opt().unwrap();
   r["cycleMonths"]=json!(months);r["cycleAnchor"]=json!(start.to_string());
   // Complete source scope is an explicit audit assumption, never a database update.
   if r["transfer"].is_null(){r["transfer"]=json!(true);}

   // No historical paid examples/dates/vouchers may make a new period pass.
   for k in ["verifiedSettlementPeriods","verifiedWorksheet","historicalPaymentRecords"] {r.as_object_mut().unwrap().remove(k);}
   // For annual adjustment rules, test a supported range, not an arbitrary revenue
   // that itself triggers a contractual renegotiation. Boundary guards have separate tests.
   let annual_probe=if r["calculationType"]=="annualReference" {r["annualRent"].as_f64().or_else(||r["annualRent"].as_str().and_then(|x|x.parse::<f64>().ok())).zip(r["percent"].as_str().and_then(|x|x.parse::<f64>().ok())).map(|(a,p)| a * if r["tierSchedule"]=="shijia-115-original" {1.16}else{1.01} / (p/100.0) / months as f64 / if r["transfer"]==true {2.0}else{1.0})}else{None};
   let mut sources=Vec::new();for m in 0..months {
    let a=start.checked_add_months(chrono::Months::new(m)).unwrap();let b=a.checked_add_months(chrono::Months::new(1)).unwrap().pred_opt().unwrap();
    for kind in if r["transfer"]==true {vec!["renewableSurplus","retailerSale"]}else{vec!["renewableSurplus"]} {
     sources.push(json!({"id":900001+sources.len(),"attachmentId":900001,"page":1,"docType":kind,"start":a.to_string(),"end":b.to_string(),"purchaseEnergyFee":annual_probe.map(|v|format!("{v:.2}")).unwrap_or("100000".into()),"electricityFeeTotal":annual_probe.map(|v|format!("{v:.2}")).unwrap_or("105000".into()),"kwh":"20000","unitPrice":"5"}));
    }
   }
   let mut item=eo_domain::rent_rules::preview(r,&start.to_string(),&sources);
   item["periodStart"]=json!(start.to_string());item["periodEnd"]=json!(end.to_string());
   super::super::rent_rules::decorate(&mut item,&row,s["id"].as_i64().unwrap(),&json!({"name":s["name"],"customerNumber":s["meter"]}));
   super::super::rent_payment::form_defaults(&mut item,Some(&json!({"name":s["company"],"code":s["companyData"]["easyflowCompanyCode"]})),&[]);
   item["mailReceivedDate"]=json!(end.succ_opt().unwrap().to_string());item["voucherAttachments"]=json!([{"id":900002,"status":"active","originalFilename":"ASSUMED-CURRENT-VOUCHER.pdf"}]);
   apply_for_today(&mut item,data,true,today);
   // Calculation capability is reported separately from payable final amount.
   let calc=eo_domain::rent_rules::assess(&row["rule"],&json!({"periodMonths":months,"incomeAmount":100000*months,"generationKwh":20000*months,"feedInTariff":"5"}));
   item["auditCalculation"]=calc;item["auditSupportedRangeOnly"]=json!(annual_probe.is_some());
   rent.push(item);
  }
  report.push(json!({"id":s["id"],"name":s["name"],"meter":s["meter"],"electricity":electric,"rent":rent}));
 }
 let mut groups=Vec::new();let mut seen=std::collections::BTreeSet::new();
 for s in &report {for r in s["rent"].as_array().unwrap() {
  if let Some(k)=r["paymentGroup"]["key"].as_str(){if seen.insert(k.to_owned()){
   let mut members:Vec<Value>=report.iter().flat_map(|s|s["rent"].as_array().unwrap()).filter(|v|v["paymentGroup"]["key"]==k).cloned().collect();
   for m in &mut members {m["application"]["state"]=json!("dataConfirmed");m["application"]["stale"]=json!(false);}
   let result=super::super::ef_tasks::merge_rental_items(members);
   groups.push(match result {Ok(v)=>json!({"key":k,"application":v}),Err(e)=>json!({"key":k,"error":e})});
  }}
 }}
 std::fs::write(out,serde_json::to_string_pretty(&json!({"scope":"conditional simulation: complete current/prior bills and known cycle; no customer EF or production data mutations","count":report.len(),"groups":groups,"stations":report})).unwrap()).unwrap();
}
