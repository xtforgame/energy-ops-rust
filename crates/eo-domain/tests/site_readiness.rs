//! 卡 20261209-0450：兩條線判定。案例照研究卡第七節十個具名案場的資料形態（本機 eo_lanes_1209 實際欄位），不放真實姓名。
use eo_domain::site_readiness::{assess, payee_differs, SiteFacts};
use serde_json::{json, Value};

fn facts(v: Value) -> SiteFacts { serde_json::from_value(v).unwrap() }
fn base(extra: Value) -> Value {
    let mut b = json!({"stationId":1,"name":"案場","enabled":true,"meterCount":1,"hasMainMeter":false,"spvName":"京承能源","easyflowDefaults":{},
        "owners":[{"id":10,"name":"地主甲","hasTaxId":false},{"id":11,"name":"地主乙","hasTaxId":false}]});
    for (k, v) in extra.as_object().unwrap() { b[k] = v.clone(); }
    b
}
fn contract(code: &str, owners: &[i64]) -> Value {
    json!({"id":9,"contractNo":"ASSET:X:R1","validFrom":"2022-01-27","validTo":"2043-01-17","rentCalcCode":code,"landownerIds":owners})
}
fn flags(v: &Value) -> Vec<String> { v["flags"].as_array().unwrap().iter().map(|f| f["key"].as_str().unwrap().to_string()).collect() }

/// 32172 形態：有電號、匯入沒補主電號、EF 預設空、合約 R-B 沒電費代號、單一地主 100%、沒有規則。
#[test]
fn benchmark_site_bill_can_be_submitted_but_handoff_and_auto_flow_are_listed_separately() {
    let out = assess(&facts(base(json!({"activeContracts":[contract("R-B",&[10])],"allocations":[{"landownerId":10,"hasShare":true}]}))));
    let bill = &out["bill"];
    assert_eq!(bill["collect"]["state"], "ready");
    assert_eq!(bill["state"], "todo");
    // 有 SPV：公司不缺；公司代碼與付款類 4 欄沒有系統預設；申請人、部門、日期、摘要不列。
    let keys: Vec<&str> = bill["handoff"]["missing"].as_array().unwrap().iter().map(|m| m["key"].as_str().unwrap()).collect();
    assert_eq!(keys, ["companyCode", "paymentMethod", "paymentTerms", "voucherStatus", "contractOption"]);
    // Q1：電費代號只在自動流程綁定一行，不改變送審狀態。
    let auto: Vec<&str> = bill["autoFlow"]["missing"].as_array().unwrap().iter().map(|m| m["key"].as_str().unwrap()).collect();
    assert_eq!(auto, ["billCode", "mainMeter"]);
    assert!(bill["autoFlow"]["text"].as_str().unwrap().contains("現行電費送審不需要"));
    assert_eq!(out["rent"]["state"], "todo");
    assert_eq!(out["rent"]["next"]["task"], "rentRule");
    assert!(flags(&out["rent"]).is_empty(), "建規則前不提示租約影本");
    assert_eq!(out["context"]["contract"]["rentCalcCode"], "R-B");
}

#[test]
fn complete_station_defaults_make_handoff_ready() {
    let out = assess(&facts(base(json!({"easyflowDefaults":{"companyCode":"002","paymentMethod":"匯款","paymentTerms":"月結","voucherStatus":"有","contractOption":"有合約／簽呈"},
        "activeContracts":[contract("R-A",&[10])],"allocations":[{"landownerId":10,"hasShare":true}]}))));
    assert_eq!(out["bill"]["state"], "ready");
    assert_eq!(out["bill"]["handoff"]["state"], "ready");
}

#[test]
fn no_spv_adds_company_gap() {
    let mut b = base(json!({}));
    b["spvName"] = Value::Null;
    let out = assess(&facts(b));
    assert_eq!(out["bill"]["handoff"]["missing"][0]["key"], "companyName");
}

/// 台南大內頭社段形態：沒有電號、4 位地主沒有比例。
#[test]
fn no_meter_waits_for_first_bill_and_multi_owner_without_share_waits_for_asset() {
    let out = assess(&facts(base(json!({"meterCount":0,"activeContracts":[contract("R-A",&[10,11])],
        "allocations":[{"landownerId":10,"hasShare":false},{"landownerId":11,"hasShare":false}]}))));
    assert_eq!(out["bill"]["state"], "waitBill");
    assert_eq!(out["bill"]["next"]["owner"], "collector");
    assert_eq!(out["rent"]["state"], "waitOthers");
    assert_eq!(out["rent"]["next"]["owner"], "asset");
    // 取得比例的人可以直接補，不是只能等。
    assert_eq!(out["rent"]["actions"][0]["task"], "allocation");
}

/// 獅甲／小港形態：合約已到期、沒有接續合約 → 建檔人員可直接補接續合約。
#[test]
fn expired_contract_without_successor_is_directly_fixable() {
    let out = assess(&facts(base(json!({"expiredContracts":1,"latestExpiredTo":"2026-09-23","allocations":[{"landownerId":10,"hasShare":true}]}))));
    assert_eq!(out["rent"]["state"], "todo");
    assert_eq!(out["rent"]["next"]["task"], "contract");
    assert!(out["rent"]["text"].as_str().unwrap().contains("2026-09-23"));
    assert!(out["onboarding"].is_null(), "曾有合約的案場不算首次建檔");
}

/// 屏東峰漁形態（有地主、從沒有合約）與監控電費形態（沒地主、沒合約）。
#[test]
fn never_contracted_site_shows_onboarding_step_and_direct_task() {
    let with_owner = assess(&facts(base(json!({"allocations":[{"landownerId":10,"hasShare":true}]}))));
    assert_eq!(with_owner["rent"]["next"]["task"], "contract");
    assert_eq!(with_owner["onboarding"]["step"], 3);
    let bare = assess(&facts(base(json!({}))));
    assert_eq!(bare["rent"]["next"]["task"], "landowner");
    assert_eq!(bare["onboarding"]["step"], 2);
    assert!(bare["bill"]["autoFlow"]["missing"].as_array().unwrap().iter().any(|m| m["key"] == "contract"));
}

/// Q11（24/94）：合約出租方與分配表土地所有權人不同 → 待核實，不給建規則的捷徑（不代選收款人）。
#[test]
fn lessor_and_land_owner_differ_is_pending_verification_without_choosing_payee() {
    let f = facts(base(json!({"activeContracts":[contract("R-B",&[10])],"allocations":[{"landownerId":11,"hasShare":true}]})));
    assert!(payee_differs(&f));
    let out = assess(&f);
    assert_eq!(out["rent"]["state"], "waitOthers");
    assert!(out["rent"]["actions"].as_array().unwrap().is_empty());
    let flag = &out["rent"]["flags"][0];
    assert_eq!(flag["key"], "payeeUnverified");
    assert!(flag["detail"].as_str().unwrap().contains("地主甲") && flag["detail"].as_str().unwrap().contains("地主乙"));
    assert_eq!(out["context"]["payeeUnverified"], true);
    // 同一批人（順序不同）不算差異。
    let same = facts(base(json!({"activeContracts":[contract("R-B",&[11,10])],"allocations":[{"landownerId":10,"hasShare":true},{"landownerId":11,"hasShare":true}]})));
    assert!(!payee_differs(&same));
}

#[test]
fn confirmed_fixed_rule_is_schedulable_and_percentage_waits_for_bills() {
    let fixed = assess(&facts(base(json!({"activeContracts":[contract("R-A",&[10])],"allocations":[{"landownerId":10,"hasShare":true}],
        "rule":{"id":1,"version":1,"status":"confirmed","calculationType":"fixed","leaseStatus":"missing"}}))));
    assert_eq!(fixed["rent"]["state"], "ready");
    assert_eq!(fixed["rent"]["label"], "可排期");
    let f = flags(&fixed["rent"]);
    assert!(f.contains(&"leaseMissing".to_string()), "規則建好後才提示租約影本");
    assert!(f.contains(&"payeeKindUnknown".to_string()), "受款人沒有統編時，付款交接憑證要人工選");
    let pct = assess(&facts(base(json!({"activeContracts":[contract("R-B",&[10])],"allocations":[{"landownerId":10,"hasShare":true}],
        "rule":{"id":1,"version":1,"status":"confirmed","calculationType":"percentage"}}))));
    assert_eq!(pct["rent"]["state"], "waitBill");
    assert!(pct["rent"]["text"].as_str().unwrap().contains("不會自動排期"));
}

#[test]
fn pending_rule_is_a_resumable_draft() {
    let out = assess(&facts(base(json!({"activeContracts":[contract("R-B",&[10])],"allocations":[{"landownerId":10,"hasShare":true}],
        "rule":{"id":7,"version":2,"status":"pending"}}))));
    assert_eq!(out["rent"]["state"], "todo");
    assert_eq!(out["rent"]["next"]["task"], "rentRule");
    assert_eq!(out["context"]["ruleId"], 7);
}

#[test]
fn self_built_and_r0_are_not_applicable_and_disabled_is_off() {
    let sb = assess(&facts(base(json!({"category":"業主自建案"}))));
    assert_eq!(sb["rent"]["state"], "notApplicable");
    let r0 = assess(&facts(base(json!({"activeContracts":[contract("R-0",&[10])]}))));
    assert_eq!(r0["rent"]["state"], "notApplicable");
    let off = assess(&facts(base(json!({"enabled":false,"activeContracts":[contract("R-A",&[10])]}))));
    assert_eq!(off["rent"]["state"], "off");
    assert_eq!(off["bill"]["collect"]["state"], "ready", "停用不影響電費配對");
}

/// 首次建檔第 3 步填了未來起日的合約：不再要求補合約，可以先建規則（生效後才排期）。
#[test]
fn upcoming_contract_counts_as_contracted_and_allows_rule_first() {
    let out = assess(&facts(base(json!({"allocations":[{"landownerId":10,"hasShare":true}],
        "upcomingContracts":[{"id":5,"contractNo":"C-NEW","validFrom":"2027-01-01","rentCalcCode":"R-A","landownerIds":[10]}]}))));
    assert!(out["onboarding"].is_null());
    assert_eq!(out["rent"]["next"]["task"], "rentRule");
    assert!(out["rent"]["text"].as_str().unwrap().contains("2027-01-01 起生效"));
    assert_eq!(out["context"]["contract"]["id"], 5);
}
