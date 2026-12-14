use super::*;
#[test] fn included_amount_does_not_require_tax_breakdown_or_rounding_policy(){
 let r=json!({"calculationType":"percentage","percent":"8","basis":"gross","taxMode":"included","payee":"個人地主","ruleSource":"資產表","cycleMonths":1});
 let a=assess(&r,&json!({"incomeAmount":"100007.31","periodMonths":1}));
 assert_eq!(a["grossRent"],"8000.58");assert_eq!(a["grossRentRaw"],"8000.5848");assert!(a["knownInputs"]["rounding"].is_null());assert!(a["tax"].is_null());
 assert_eq!(a["amountReadyForReview"],true);
}
#[test] fn existing_company_added_tax_rule_covers_branch_names(){
 let r=json!({"calculationType":"percentage","percent":"8","basis":"untaxed","taxMode":"added","payee":"臺灣港務股份有限公司基隆港務分公司","ruleSource":"資產表","cycleMonths":1});
 assert_eq!(assess(&r,&json!({"incomeAmount":"100000"}))["grossRent"],"8400");
}
#[test] fn unknown_added_tax_for_noncompany_is_not_invented(){
 let r=json!({"calculationType":"fixed","fixedAmount":"10000","fixedUnit":"cycle","taxMode":"added","payee":"個人地主","ruleSource":"資產表"});
 let a=assess(&r,&json!({}));assert!(a["grossRent"].is_null());assert_eq!(a["amountReadyForReview"],false);
}
#[test] fn pending_metadata_is_not_a_formula_failure_but_explicit_expiry_is(){
 let mut r=json!({"status":"pending","calculationType":"percentage","percent":"8","basis":"gross","taxMode":"included","payee":"已知地主","ruleSource":"已提供總表","cycleAnchor":"2026-10-01","cycleMonths":1,"transfer":false,"leaseEvidence":{"status":"missing","attachmentIds":[]}});
 let bills=[json!({"id":1,"attachmentId":1,"page":1,"docType":"renewableSurplus","start":"2026-10-01","end":"2026-10-31","purchaseEnergyFee":"100000","electricityFeeTotal":"105000","kwh":"20000"})];
 let a=preview(&r,"2026-10-01",&bills);assert_eq!(a["grossRent"],"8400");assert_eq!(a["amountReadyForReview"],true);assert_eq!(a["paymentAllowed"],false);
 r["validTo"]=json!("2026-09-30");let a=preview(&r,"2026-10-01",&bills);assert!(a["grossRent"].is_null());
}
#[test] fn original_na_tax_instruction_is_not_a_fabricated_tax_rate(){
 let r=json!({"calculationType":"fixed","fixedAmount":"10000","fixedUnit":"cycle","taxSourceValue":"N/A","sourceValues":{"AV":"N/A"},"payee":"埔心鄉公所","ruleSource":"資產表"});
 let a=assess(&r,&json!({}));assert_eq!(a["grossRent"],"10000");assert!(a["tax"].is_null());assert!(a["knownInputs"]["taxPercent"].is_null());
 let mut r=r.clone();r["taxSourceValue"]=Value::Null;assert!(assess(&r,&json!({}))["grossRent"].is_null());
}

#[test] fn shared_fixed_group_keeps_one_explicit_amount_and_all_members(){
 let r=json!({"status":"pending","calculationType":"fixed","fixedAmount":"200000","fixedUnit":"year","cycleMonths":12,"cycleAnchor":"2026-01-01","groupAllocationMissing":true,"sharedGroupKey":"known-group","groupMembers":[{"customerNumber":"12-52-1406-96-4"},{"customerNumber":"12-52-1400-96-8"}],"payee":"恆春鎮公所","ruleSource":"原表合併年額","taxSourceValue":"N/A","sourceValues":{"AV":"N/A"}});
 let a=preview(&r,"2026-01-01",&[]);assert_eq!(a["grossRent"],"200000");assert_eq!(a["amountScope"],"sharedGroup");assert_eq!(a["paymentGroup"]["calculation"],"fixedGroupOnce");
 let mut bad=r.clone();bad["groupMembers"]=json!([]);assert!(preview(&bad,"2026-01-01",&[])["grossRent"].is_null());
}
#[test] fn per_receipt_na_preserves_known_request_total(){
 let r=json!({"status":"pending","calculationType":"generationTariff","percent":"15.09","basis":"untaxed","rounding":"perReceipt","taxSourceValue":"N/A","sourceValues":{"AV":"N/A"},"cycleMonths":1,"cycleAnchor":"2026-01-01","transfer":false,"payee":"立法院","ruleSource":"會計師原表"});
 let b=[json!({"id":1,"attachmentId":1,"docType":"renewableSurplus","start":"2026-01-01","end":"2026-01-31","kwh":"20000","unitPrice":"5"})];
 let a=preview(&r,"2026-01-01",&b);assert_eq!(a["grossRent"],"15090","{a}");assert_eq!(a["amountReadyForReview"],true);
}

#[test] fn existing_transfer_source_is_used_but_missing_partner_bill_stays_blocked(){
 let mut r=json!({"status":"pending","calculationType":"percentage","percent":"8","basis":"gross","taxMode":"included","cycleMonths":1,"cycleAnchor":"2026-01-01","payee":"地主","ruleSource":"資產表","sourceValues":{"AF":"尚未轉供"}});
 let b=[json!({"id":1,"attachmentId":1,"docType":"renewableSurplus","start":"2026-01-01","end":"2026-01-31","electricityFeeTotal":"105000","kwh":"20000"})];
 assert_eq!(preview(&r,"2026-01-01",&b)["grossRent"],"8400");
 r["sourceValues"]["AF"]=json!("2025-01-01");assert!(preview(&r,"2026-01-01",&b)["grossRent"].is_null());
}

#[test]
fn included_rent_matches_two_month_invoice_and_does_not_repeat_history() {
    let rule = json!({
        "status":"pending", "calculationType":"percentage", "cycleMonths":2,
        "basis":"untaxed", "taxMode":"included", "percent":"10.5","taxPercent":"5",
        "rounding":"total","payee":"收款公司","ruleSource":"付款原件",
        "leaseEvidence":{"status":"missing","attachmentIds":[]},
        "verifiedSettlementPeriods":[{"start":"2026-01-16","end":"2026-03-16",
            "source":"付款計算表與電費單","transfer":false,"formulaConfirmed":true}]
    });
    let source = json!({"id":1,"attachmentId":1,"page":2,"docType":"renewableSurplus",
        "start":"2026-01-16","end":"2026-03-16","purchaseEnergyFee":"74860",
        "electricityFeeTotal":"78603","kwh":"13482"});
    let v=preview(&rule,"2026-03-16",&[source]);
    assert_eq!(v["grossRent"],"7860","{:?}",v["sourceBlockers"]);
    assert_eq!(v["tax"],"374");
    assert_eq!(v["amountReadyForReview"],true);
    assert!(preview(&rule,"2026-05-16",&[])["grossRent"].is_null());
}
