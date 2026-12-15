use eo_domain::rent_rules::{assess,source_contributions};
use serde_json::json;
#[test]
fn beigang_two_meter_page_is_allocated_once_and_preserves_original_totals(){
 let text="天能綠電股份有限公司\n2026 年 9 月 售電電費單\n未稅電能費 586,180\n營業稅 29,309\n總計電費(含稅) 615,489\n應付總金額(含稅) 615,489\n計費期間 2026/09/01~2026/09/30\n電號 轉供度數 購售電費率 未稅電能費\n19-44-1548-06-2 67,224 5.0000 336,120\n19-44-1548-07-3 50,012 5.0000 250,060";
 let raw=json!({"record":{"fields":{},"sourcePages":[{"pageNumber":4,"text":text}]}});
 let parts=eo_domain::retailer_bills::split_bill_pages(&raw);assert_eq!(parts.len(),2);
 let mapped:Vec<_>=parts.iter().map(|p|eo_domain::retailer_bills::recognize_greenet_source(p).unwrap()).collect();
 assert_eq!(mapped[0]["record"]["fields"]["purchaseEnergyFee"]["value"],336120.0);
 assert_eq!(mapped[1]["record"]["fields"]["purchaseEnergyFee"]["value"],250060.0);
 assert_eq!(mapped[0]["record"]["fields"]["electricityFeeTotal"]["value"],352926.0);
 assert_eq!(mapped[1]["record"]["fields"]["electricityFeeTotal"]["value"],262563.0);
 assert_eq!(mapped[0]["record"]["sourcePages"],raw["record"]["sourcePages"]);
 assert_eq!(mapped[0]["meterGroup"]["grossTotal"],615489.0);
 let pairing=eo_domain::invoice_pairing::pair("19441548062","2026-09",1,&[json!({"id":1,"hash":"original","pages":[{"pageNumber":4,"text":text},{"pageNumber":5,"text":"2026年9月 發電電號 發電表號 費用清單 12345678901 AA12345678 19441548062 BB12345678"}]})]);
 assert_eq!(pairing["state"],"matched","{pairing}");
 assert_eq!(pairing["parts"][0]["pages"],json!([4]));

 let mut bad=raw.clone();bad["record"]["sourcePages"][0]["text"]=json!(text.replace("29,309","29,310"));
 assert!(eo_domain::retailer_bills::split_bill_pages(&bad).is_empty());
}
#[test]
fn legislature_receipt_half_year_uses_documented_cross_year_sources(){
 let rule=json!({"status":"pending","leaseEvidence":{"status":"missing","attachmentIds":[]},"calculationType":"generationTariff","basis":"untaxed","percent":"15.09","rounding":"perReceipt","cycleMonths":6,"payee":"立法院","ruleSource":"會計師原件","verifiedSettlementPeriods":[{"start":"2025-12-10","end":"2026-06-08"}]});
 let bills=[("2025-12-10","2026-02-04",11156),("2026-02-05","2026-04-08",16234),("2026-04-09","2026-06-08",19752)].into_iter().enumerate().map(|(i,(a,b,n))|json!({"id":i+1,"docType":"renewableSurplus","start":a,"end":b,"kwh":n,"unitPrice":"6.0672","attachmentId":i+1})).collect::<Vec<_>>();
 let r=eo_domain::rent_rules::preview(&rule,"2025-12-10",&bills);
 assert_eq!(r["periodTrialBase"],"43161","{r}");assert!(r["grossRent"].is_null());
}
#[test]
fn historical_period_calculates_from_real_sources_without_inventing_contract_dates(){
 let rule=json!({"status":"pending","leaseEvidence":{"status":"missing","attachmentIds":[]},"calculationType":"percentage","basis":"untaxed","percent":"8","taxPercent":"5","taxMode":"added","rounding":"total","cycleMonths":3,"payee":"原件收款人","ruleSource":"歷史原件","verifiedSettlementPeriods":[{"start":"2026-07-16","end":"2026-10-18"}]});
 let bills=[("2026-07-16","2026-08-16",393631),("2026-08-17","2026-09-15",241015),("2026-09-16","2026-10-18",290220)].into_iter().enumerate().map(|(i,(a,b,n))|json!({"id":i+1,"docType":"renewableSurplus","start":a,"end":b,"purchaseEnergyFee":n,"electricityFeeTotal":n,"kwh":1,"attachmentId":i+1})).collect::<Vec<_>>();
 let r=eo_domain::rent_rules::preview(&rule,"2026-07-16",&bills);
 assert_eq!(r["periodTrialGross"],"77688","{r}");
 assert!(r["grossRent"].is_null());
 assert!(r["warnings"].to_string().contains("適用起日"));
 assert!(r["sourceBlockers"].to_string().contains("轉供來源範圍"));
 assert_eq!(r["paymentAllowed"],false);
 assert!(rule["cycleAnchor"].is_null());
}
#[test]
fn rental_cover_and_taipower_bill_are_separated_even_without_greenet() {
 let bill="台灣電力公司 再生能源電能躉購電費通知單 電號 00-60-1600-79-5 購電度數 購電電費";
 let raw=json!({"record":{"sourcePages":[{"pageNumber":1,"text":"永大租金計算表 租金含稅 172673"},{"pageNumber":2,"text":bill},{"pageNumber":3,"text":"存摺影本"}]}});
 let parts=eo_domain::retailer_bills::split_bill_pages(&raw);
 assert_eq!(parts.len(),1);assert_eq!(parts[0]["sourcePageNumbers"],json!([2]));
 assert_eq!(parts[0]["record"]["fields"],json!({}));
}
#[test]
fn several_taipower_periods_in_one_packet_are_not_aggregated() {
 let bill="台灣電力公司 再生能源電能躉購電費通知單 電號 00-60-1600-79-5 購電度數 購電電費";
 let raw=json!({"record":{"sourcePages":[{"pageNumber":1,"text":"蘇澳付款公文"},{"pageNumber":6,"text":bill},{"pageNumber":7,"text":bill},{"pageNumber":8,"text":bill}]}});
 assert_eq!(eo_domain::retailer_bills::split_bill_pages(&raw).len(),3);
}
#[test]
fn suao_original_ocr_page_with_variant_characters_is_not_lost() {
 let raw=json!({"record":{"sourcePages":[{"pageNumber":1,"text":"租金試算"},{"pageNumber":6,"text":"台灣電力公司 115年08月再生能源電能購電費通知單 電號 03-43-2888-88-6 購電度数 75414 購電電費 393,631元"}]}});
 let p=eo_domain::retailer_bills::split_bill_pages(&raw);assert_eq!(p.len(),1);assert_eq!(p[0]["sourcePageNumbers"],json!([6]));
 let raw=json!({"record":{"sourcePages":[{"pageNumber":1,"text":"會計師計算表"},{"pageNumber":6,"text":"台湾電力公司 再生能源電能躉購電費通知單 重號 00-60-1600-79-5 購電度數 購電電費"}]}});
 assert_eq!(eo_domain::retailer_bills::split_bill_pages(&raw).len(),1);
}

#[test]
fn known_cycle_fee_is_visible_without_an_anchor_but_not_payable() {
 let rule=json!({"calculationType":"fixed","fixedAmount":37500,"fixedUnit":"cycle","cycleMonths":3});
 let rows=source_contributions(&rule,&[]);
 assert_eq!(rows[0]["sourceContributionRaw"],"37500");
 assert_eq!(rows[0]["trialLabel"],"每期固定租金參考");
 assert_eq!(rows[0]["paymentAllowed"],false);
}
#[test]
fn original_irregular_settlement_is_used_only_within_its_documented_dates() {
 let v=json!({"cycleMonths":3,"verifiedSettlementPeriods":[{"start":"2026-07-16","end":"2026-10-18"}]});
 let (a,b)=eo_domain::rent_rules::cycle(&v,"2026-10-18").unwrap();assert_eq!(a.to_string(),"2026-07-16");assert_eq!(b.to_string(),"2026-10-18");
 assert!(eo_domain::rent_rules::cycle(&v,"2026-10-19").is_err());
}
#[test]
fn contradictory_source_does_not_become_a_payable_but_keeps_formula_reference() {
 let rule=json!({"calculationType":"percentage","basis":"untaxed","percent":"10.5","taxMode":"added","taxPercent":"5","rounding":"total","sourceConflicts":["合約10.5%，付款表按10%計算"]});
 let r=assess(&rule,&json!({"incomeAmount":"74860"}));
 assert_eq!(r["referenceRent"],"7860.3");
 assert!(r["grossRent"].is_null());
 assert!(r["issues"].to_string().contains("合約10.5%"));
}
#[test]
fn yongda_original_worksheet_reproduces_172673() {
 let rule=json!({"calculationType":"generationTariff","percent":"18","taxMode":"added","taxPercent":"5","rounding":"total"});
 let r=assess(&rule,&json!({"generationKwh":"175196","feedInTariff":"5.2148"}));
 assert_eq!(r["baseRent"],"164450");assert_eq!(r["tax"],"8223");assert_eq!(r["grossRent"],"172673");
 let rows=source_contributions(&rule,&[json!({"docType":"renewableSurplus","kwh":175196,"unitPrice":"5.2148","purchaseEnergyFee":913612})]);
 assert_eq!(rows[0]["sourceContributionGross"],"172673");
 assert_eq!(rows[0]["paymentAllowed"],false);
}
#[test]
fn beijang_original_combined_amount_is_a_reference_not_two_site_payments() {
 let rule=json!({"calculationType":"percentage","basis":"gross","percent":"8","taxMode":"added","taxPercent":"5","rounding":"total"});
 let r=assess(&rule,&json!({"incomeAmount":"615489"}));
 assert_eq!(r["grossRent"],"51701");assert_eq!(r["paymentAllowed"],false);
}
#[test]
fn imported_shijia_rule_uses_the_same_tiers_as_contract_calculator() {
 let rule=json!({"calculationType":"annualReference","basis":"gross","percent":"10","annualRent":100000,"tolerancePercent":5,"tierSchedule":"shijia-115-original","taxPercent":0,"taxMode":"included","rounding":"total"});
 assert_eq!(assess(&rule,&json!({"incomeAmount":1160000}))["grossRent"],"120000");
 assert_eq!(assess(&rule,&json!({"incomeAmount":1710000}))["grossRent"],"175000");
 assert!(assess(&rule,&json!({"incomeAmount":1150000}))["grossRent"].is_null());
}
#[test]
fn suao_income_tax_is_not_taken_from_rental_invoice_footer() {
 let raw=json!({"record":{"fields":{"businessTax":{"value":13},"electricityFeeTotal":{"value":null}},"sourcePages":[{"pageNumber":8,"text":"台灣電力公司\n本期電費合計 304,731 元\n購電電費 290,220元\n本期電表租费營業税 14,511元\n發票資訊\n營業稅 13元"}]},"issues":[{"code":"missing_electricityFeeTotal","blocking":true}]});
 let out=eo_domain::retailer_bills::reconcile_taipower_source(&raw).unwrap();
 assert_eq!(out["record"]["fields"]["businessTax"]["value"],14511.0);
 assert_eq!(out["record"]["fields"]["electricityFeeTotal"]["value"],304731.0);
 assert_eq!(out["sourceReconciliation"][1]["previous"]["value"],13);
 assert_eq!(out["issues"],json!([]));
 let mut bad=raw.clone();bad["record"]["sourcePages"][0]["text"]=json!("台灣電力公司 本期電費合計 304,732 元 購電電費 290,220元 營業稅 14,511元");
 assert!(eo_domain::retailer_bills::reconcile_taipower_source(&bad).is_none());
 let mut truncated=raw;truncated["record"]["sourcePages"][0]["text"]=json!("台灣電力公司\n本期電费合计 413,313 元\n購電電費 393,631元\n營 19,682元\n發票資訊\n營業稅 13元");
 assert_eq!(eo_domain::retailer_bills::reconcile_taipower_source(&truncated).unwrap()["record"]["fields"]["businessTax"]["value"],19682.0);
 truncated["record"]["sourcePages"][0]["text"]=json!("台湾電力公司\n本期電费合计 71.070 元\n購電電費 67,686元\n營業税 3,384元\n發票資訊\n營業稅 24元");
 assert_eq!(eo_domain::retailer_bills::reconcile_taipower_source(&truncated).unwrap()["record"]["fields"]["electricityFeeTotal"]["value"],71070.0);
 truncated["record"]["sourcePages"][0]["text"]=json!("台灣電力公司\n本期電費合計 103,420 元\n購電電費 98,495元\n營業稅 4,925元\n本期電表租費 -496元\n意付總金额 102,924元\n發票資訊");
 assert_eq!(eo_domain::retailer_bills::reconcile_taipower_source(&truncated).unwrap()["record"]["fields"]["payableTotal"]["value"],102924.0);
}

#[test]
fn explicitly_verified_historical_formula_is_reviewable_only_in_its_source_period(){
 let rule=json!({"status":"pending","leaseEvidence":{"status":"missing","attachmentIds":[]},"calculationType":"percentage","basis":"untaxed","percent":"8","taxPercent":"5","taxMode":"added","rounding":"total","cycleMonths":3,"payee":"原件收款人","ruleSource":"歷史原件","verifiedSettlementPeriods":[{"start":"2026-07-16","end":"2026-10-18","formulaConfirmed":true,"transfer":false,"source":"已核對原件第1、4、5頁"}]});
 let bills=[("2026-07-16","2026-08-16",393631),("2026-08-17","2026-09-15",241015),("2026-09-16","2026-10-18",290220)].into_iter().enumerate().map(|(i,(a,b,n))|json!({"id":i+1,"docType":"renewableSurplus","start":a,"end":b,"purchaseEnergyFee":n,"electricityFeeTotal":n,"kwh":1,"attachmentId":i+1})).collect::<Vec<_>>();
 let r=eo_domain::rent_rules::preview(&rule,"2026-07-16",&bills);
 assert_eq!(r["grossRent"],"77688","{r}");assert_eq!(r["historicalRuleConfirmed"],true);
 assert!(r["issues"].as_array().unwrap().is_empty());assert!(rule["validFrom"].is_null());
 assert!(eo_domain::rent_rules::preview(&rule,"2026-10-19",&bills)["historicalRuleConfirmed"].is_null());
 assert!(eo_domain::rent_rules::preview(&rule,"2026-07-16",&bills[..2])["grossRent"].is_null());
 let mut conflicting=rule.clone();conflicting["sourceConflicts"]=json!(["原件比例衝突"]);
 assert!(eo_domain::rent_rules::preview(&conflicting,"2026-07-16",&bills)["grossRent"].is_null());
}

#[test]
fn school_renewals_keep_individual_tier_directions() {
 let schools:Vec<serde_json::Value>=serde_json::from_str(include_str!("../../../scripts/data-import/school-terms-20261215.json")).unwrap();
 assert_eq!(schools.len(),8);
 for s in schools {
    let mut rule=json!({"calculationType":"annualReference","basis":"gross","annualRent":s["annualBase"],
        "sourceProjectCode":s["project"],"cycleMonths":12,"tierSchedule":s["tierSchedule"],"percent":s["referenceRatePercent"],
        "taxMode":"included","rounding":"total"});
    if s["tierSchedule"].is_null(){
        assert!(assess(&rule,&json!({"incomeAmount":1000000}))["grossRent"].is_null());
        continue;
    }
    rule["tolerancePercent"]=json!(5);
    let (income,amount)=if s["id"]==7 {(3558720,"458645")} else {(1739652,"143971")};
    assert_eq!(assess(&rule,&json!({"incomeAmount":income}))["grossRent"],amount);
    assert!(assess(&rule,&json!({"incomeAmount":income,"periodMonths":1}))["grossRent"].is_null());
    rule["annualRent"]=json!(100000);
    rule["percent"]=json!(10);
    for x in [0,950000,1050000,1150000,2000000] {
        assert!(assess(&rule,&json!({"incomeAmount":x}))["grossRent"].is_null());
    }
    for (x,y) in [(910000,"95000"),(1010000,"100000"),(1160000,if s["id"]==7 {"115000"} else {"120000"})] {
        assert_eq!(assess(&rule,&json!({"incomeAmount":x}))["grossRent"],y);
    }
 }
}
