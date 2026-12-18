use serde_json::{json,Value};
use eo_domain::rent_rules::{preview,assess};

#[test]
fn rent_days_and_leap_year(){
    let rule=json!({"fixedAmount":1700000,"cycleMonths":6,"fixedUnit":"year","calculationType":"fixed","cycleAnchor":"2024-01-01","periodAllocationMethod":"calendarHalfDays","rounding":"total","taxMode":"included","taxPercent":"5"});
    halves(&rule);
    assert!(assess(&rule,&json!({}))["grossRent"].is_null());
}
fn halves(rule:&Value){
    for (day,amount) in [("2024-01-01","845355"),("2024-07-01","854645"),("2026-01-01","843014"),("2026-07-01","856986")] {
        let out=preview(rule,day,&[]);
        assert_eq!(out["grossRent"],amount,"{day} {:?}",out["issues"]);
    }
}
#[test]
fn rent_inward_band(){
    let r=json!({"sourceProjectCode":"107RJC0038","annualRent":169708,"cycleMonths":12,"basis":"gross","percent":"10","calculationType":"annualReference","tierSchedule":"school-inward-5","tolerancePercent":5,"taxSourceValue":"N/A","sourceValues":{"AZ":"N/A"}});
    for (ratio,amount) in [(94,"161223"),(100,"169708"),(108,"178193"),(112,"186679")]{
        assert_eq!(assess(&r,&json!({"incomeAmount":format!("{}.{:01}",169708*ratio/10,169708*ratio%10)}))["grossRent"],amount);
    }
    for income in [0,1781934,3394160]{
        assert!(assess(&r,&json!({"incomeAmount":income}))["grossRent"].is_null());
    }
}
#[test]
#[ignore="requires verified rental delta from reconcile-rent-1217.mjs"]
fn rent_contract_1217(){
    let input=std::fs::read(std::env::var("EO_VERIFIED_DELTA").unwrap()).unwrap();
    let package:Value=serde_json::from_slice(&input).unwrap();
    let rule=|n:i64|&package["items"].as_array().unwrap().iter().find(|e|e["after"]["evidence1217"]["case"]==n).unwrap()["after"];
    halves(rule(26));
    let q=rule(28);
    for (m,total,first,second) in [(1,"116180",104175,12005),(4,"116180",104175,12005),(7,"116180",104175,12005),(10,"116183",104176,12007)]{
        let r=preview(q,&format!("2026-{m:02}-01"),&[]);
        assert_eq!(r["grossRent"],total,"{:?}",r["issues"]);
        assert_eq!(r["ownerInstallmentsDue"][0]["amount"],first);
        assert_eq!(r["ownerInstallmentsDue"][1]["amount"],second);
    }
    let mut bad=q.clone();bad["fixedAmount"]=json!(512745);
    assert!(preview(&bad,"2026-01-01",&[])["grossRent"].is_null());
    assert_eq!(rule(18)["installmentReference"]["annual"],169708);
    assert!(assess(rule(18),&json!({"incomeAmount":1900000}))["grossRent"].is_null());
    assert_eq!(rule(27)["ownerAnnualAmounts"].as_array().unwrap().iter().map(|v|v.as_u64().unwrap()).sum::<u64>(),66630);
    assert!(assess(rule(27),&json!({}))["grossRent"].is_null());
    // 相符級距反查，不以反推值冒充原始年度收入。
    for (id,income,total) in [(19,1099025,"87922"),(20,1900000,"186679")]{
        assert_eq!(assess(rule(id),&json!({"incomeAmount":income}))["grossRent"],total);
    }
    let base=rule(20)["annualRent"].to_string().trim_matches('"').parse::<i64>().unwrap();
    assert_eq!(base-(198745-base),140671);
    // 靜宜實表僅列全校轉供度數。以整校輸入核對，不虛構兩案拆分。
    let mut bills=vec![];
    for (m,units,end) in [(1,82982,31),(2,87386,28),(3,111329,31),(4,91506,30),(5,119172,31),(6,101573,30)]{
        for (kind,kwh) in [("renewableNoSurplus",0),("retailerSale",units)]{
            let id=bills.len()+1;
            bills.push(json!({"id":id,"attachmentId":id,"start":format!("2026-{m:02}-01"),"end":format!("2026-{m:02}-{end}"),"docType":kind,"kwh":kwh}));
        }
    }
    assert_eq!(rule(24)["paymentGroup"],rule(25)["paymentGroup"]);
    for id in [24,25]{
        let r=preview(rule(id),"2026-01-01",&bills);
        assert_eq!(r["grossRent"],"452537","{:?}",r["issues"]);
        assert_eq!(r["baseRent"],"430988");assert_eq!(r["tax"],"21549");
        assert_eq!(r["amountReadyForReview"],true,"{:?}",r["issues"]);
    }
    bills.pop();
    assert_ne!(preview(rule(24),"2026-01-01",&bills)["amountReadyForReview"],true);
}
