use eo_domain::site_readiness::{assess, SiteFacts};
use serde_json::{json, Value};

fn facts(v: Value) -> SiteFacts { serde_json::from_value(v).unwrap() }

#[test]
fn no_meter_waits_for_first_bill_and_rent_needs_contract() {
    let out = assess(&facts(json!({"stationId":1,"name":"甲","enabled":true,"meterCount":0,"easyflowDefaults":{}})));
    assert_eq!(out["bill"]["state"], "waitBill");
    assert_eq!(out["rent"]["state"], "todo");
    assert_eq!(out["rent"]["next"]["task"], "contract");
    assert_eq!(out["onboarding"]["step"], 2);
}

#[test]
fn confirmed_fixed_rule_is_schedulable_without_bills() {
    let out = assess(&facts(json!({"stationId":2,"name":"乙","enabled":true,"meterCount":1,"easyflowDefaults":{},
        "activeContracts":[{"id":9,"contractNo":"C","rentCalcCode":"R-A"}],
        "rule":{"id":1,"version":1,"status":"confirmed","calculationType":"fixed"}})));
    assert_eq!(out["rent"]["state"], "ready");
    assert!(out["onboarding"].is_null());
}
