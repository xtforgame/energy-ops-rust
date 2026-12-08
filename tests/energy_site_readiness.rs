//! 卡 20261209-0450：`GET /station-readiness` 的判定要和既有送審、排期行為一致；權限只影響按鈕，不影響可見資料。
use crate::support::{TestApp, TestUser};
use eo_domain::workflow_defs::DEPT_BILL_REVIEW;
use serde_json::{json, Value};

async fn readiness(app: &TestApp, u: &TestUser, org: i64) -> Value {
    expect_status!(app.get(u, &app.e(org, "/station-readiness")).await, 200)
}
fn item(v: &Value, sid: i64) -> Value {
    v["items"].as_array().unwrap().iter().find(|i| i["stationId"] == sid).cloned().expect("station in readiness")
}

/// 匯入形態的案場：電號只在電號表、沒有主電號；合約沒有電費代號。
async fn imported_station(app: &TestApp, admin: &TestUser, org: i64, owner: i64, number: &str, name: &str, code: &str) -> i64 {
    let sid = app.station(org, owner, number, name).await;
    sqlx::query("UPDATE tbl_energy_station SET customer_number = NULL WHERE id = $1").bind(sid).execute(&app.core.pool).await.unwrap();
    sqlx::query("INSERT INTO tbl_energy_station_meter (organization_id, station_id, customer_number, usage) VALUES ($1,$2,$3,'wholesale')")
        .bind(org).bind(sid).bind(number).execute(&app.core.pool).await.unwrap();
    expect_status!(app.post(admin, &app.e(org, &format!("/stations/{sid}/allocations")), json!({"landownerId": owner, "method": "ratio", "ratio": 100})).await, 200);
    expect_status!(app.post(admin, &app.e(org, "/contracts"), json!({"contractNo": format!("C-{number}"), "landownerIds": [owner], "stationIds": [sid],
        "validFrom": "2022-01-01", "validTo": "2043-01-01", "rentCalcCode": code})).await, 200);
    sid
}

fn fixed_rule(payee: &str) -> Value {
    json!({"status":"confirmed","validFrom":"2026-11-01","cycleAnchor":"2026-11-01","cycleMonths":1,"calculationType":"fixed","fixedAmount":"8000","fixedUnit":"month",
        "taxPercent":"0","rounding":"total","payee":payee,"ruleSource":"test","leaseEvidence":{"status":"missing","attachmentIds":[]}})
}

#[actix_web::test]
async fn site_readiness_matches_actual_submit_and_schedule() {
    let app = TestApp::new().await;
    let (admin, org) = app.energy_org("site-readiness").await;
    let dept = app.department(org, DEPT_BILL_REVIEW, "電費審核").await;
    app.dept_member(dept, &admin, "member").await;
    let owner = app.landowner(org, "固定地主").await;
    let fixed = imported_station(&app, &admin, org, owner, "11-72-0000-01-1", "固定租金案場", "R-A").await;
    let pct_owner = app.landowner(org, "比例地主").await;
    let pct = imported_station(&app, &admin, org, pct_owner, "11-72-0000-02-2", "比例租金案場", "R-B").await;

    let before = readiness(&app, &admin, org).await;
    let f = item(&before, fixed);
    assert_eq!(f["bill"]["collect"]["state"], "ready");
    assert_eq!(f["bill"]["state"], "todo", "付款交接缺公司代碼等案場預設");
    let auto: Vec<&str> = f["bill"]["autoFlow"]["missing"].as_array().unwrap().iter().map(|m| m["key"].as_str().unwrap()).collect();
    assert_eq!(auto, ["billCode", "mainMeter"]);
    assert_eq!(f["rent"]["next"]["task"], "rentRule");

    // 「可收單送審」是真的：沒有主電號、沒有電費代號、沒有工作流綁定，電費單照樣進平台審核（研究 Q6）。
    let bill = app.bill(org, Some(fixed), "2026-10-01", "2026-10-31", Some("5035"), None).await;
    sqlx::query("UPDATE tbl_energy_bill SET review_status='pendingContract', doc_type='consumptionDevice' WHERE id=$1").bind(bill).execute(&app.core.pool).await.unwrap();
    let batch = expect_status!(app.post(&admin, &app.e(org, "/ingest-batches"), json!({"fileCount": 1})).await, 200);
    let (s, a) = crate::energy_recognition::upload_as(&app, &admin, &app.e(org, &format!("/ingest-batches/{}/attachments", batch["id"])), "source.pdf", "application/pdf", b"%PDF-1.4\n% test\n".to_vec()).await;
    assert_eq!(s, 200);
    sqlx::query("UPDATE tbl_energy_bill SET source_attachment_id=$1 WHERE id=$2").bind(a["id"].as_i64().unwrap()).bind(bill).execute(&app.core.pool).await.unwrap();
    expect_status!(app.post(&admin, &app.e(org, &format!("/bills/{bill}/submit")), json!({})).await, 200);

    // 固定型已確認 → 「可排期」，提醒檢查實際排出一期；比例型已確認 → 「等單」，不排期。
    expect_status!(app.post(&admin, &app.e(org, &format!("/stations/{fixed}/rent-rules")), fixed_rule("固定地主")).await, 200);
    let mut p = fixed_rule("比例地主");
    for k in ["fixedAmount", "fixedUnit"] { p.as_object_mut().unwrap().remove(k); }
    p["calculationType"] = json!("percentage"); p["basis"] = json!("untaxed"); p["percent"] = json!("8"); p["transfer"] = json!(false);
    expect_status!(app.post(&admin, &app.e(org, &format!("/stations/{pct}/rent-rules")), p).await, 200);
    let after = readiness(&app, &admin, org).await;
    assert_eq!(item(&after, fixed)["rent"]["state"], "ready");
    assert_eq!(item(&after, pct)["rent"]["state"], "waitBill");
    let check = expect_status!(app.post(&admin, &app.e(org, "/reminders/run-check"), json!({"asOf": "2026-12-01"})).await, 200);
    assert_eq!(check["rentPeriodsCreated"], 1);
    let periods: Vec<i64> = sqlx::query_scalar("SELECT station_id FROM tbl_energy_rent_schedule_period WHERE organization_id=$1").bind(org).fetch_all(&app.core.pool).await.unwrap();
    assert_eq!(periods, vec![fixed], "只有可排期的那個案場排出租金期");
}

#[actix_web::test]
async fn site_readiness_lessor_differs_is_pending_and_permissions_only_change_buttons() {
    let app = TestApp::new().await;
    let (admin, org) = app.energy_org("site-readiness-perm").await;
    let lessor = app.landowner(org, "出租方").await;
    let land_owner = app.landowner(org, "土地所有權人").await;
    let sid = app.station(org, land_owner, "11-72-0000-03-3", "出租方不同案場").await;
    expect_status!(app.post(&admin, &app.e(org, &format!("/stations/{sid}/allocations")), json!({"landownerId": land_owner, "method": "ratio", "ratio": 100})).await, 200);
    expect_status!(app.post(&admin, &app.e(org, "/contracts"), json!({"contractNo": "C-Q11", "landownerIds": [lessor], "stationIds": [sid],
        "validFrom": "2022-01-01", "rentCalcCode": "R-B"})).await, 200);

    let v = readiness(&app, &admin, org).await;
    assert_eq!((v["canManage"].clone(), v["canAct"].clone()), (json!(true), json!(true)));
    let it = item(&v, sid);
    assert_eq!(it["rent"]["state"], "waitOthers");
    assert!(it["rent"]["actions"].as_array().unwrap().is_empty(), "不給建規則捷徑：收款人不代選");
    assert_eq!(it["rent"]["flags"][0]["key"], "payeeUnverified");

    let operator = app.member(org, "operator", Some("energy:operator")).await;
    let viewer = app.member(org, "viewer", Some("energy:viewer")).await;
    let ov = readiness(&app, &operator, org).await;
    assert_eq!((ov["canManage"].clone(), ov["canAct"].clone()), (json!(false), json!(true)));
    let vv = readiness(&app, &viewer, org).await;
    assert_eq!((vv["canManage"].clone(), vv["canAct"].clone()), (json!(false), json!(false)));
    // 唯讀角色看得到同一份判定（可見範圍＝組織內全部案場），只是不能動。
    assert_eq!(vv["items"], v["items"]);
    // 沒有主檔權的人真的寫不進去：畫面隱藏按鈕不是放寬或收緊授權，只是照實際權限呈現。
    expect_status!(app.post(&operator, &app.e(org, "/contracts"), json!({"contractNo": "X", "landownerIds": [lessor], "stationIds": [sid], "validFrom": "2022-01-01"})).await, 403);
    let outsider_org = app.energy_org("site-readiness-other").await;
    expect_status!(app.get(&outsider_org.0, &app.e(org, "/station-readiness")).await, 403);
}

/// 只持有主檔維護權的自訂建檔角色落在建檔首頁；內建角色落點不變。
#[actix_web::test]
async fn landing_builder_role_goes_to_onboarding_home_and_builtin_roles_unchanged() {
    let app = TestApp::new().await;
    let (admin, org) = app.energy_org("site-readiness-landing").await;
    let role = format!("test:builder-{org}");
    sqlx::query("INSERT INTO tbl_rbac_role (scope, type, unique_name, name, owning_organization_id) VALUES ('organization','user-defined',$1,'建檔（測試）',$2)")
        .bind(&role).bind(org).execute(&app.core.pool).await.unwrap();
    sqlx::query("INSERT INTO mn_rbac_role_permission (role_id, permission_id) SELECT r.id, p.id FROM tbl_rbac_role r, tbl_rbac_permission p
                  WHERE r.unique_name = $1 AND p.unique_name IN ('energy:master:manage','energy:flow:view')")
        .bind(&role).execute(&app.core.pool).await.unwrap();
    let builder = app.member(org, "builder", Some(&role)).await;
    let operator = app.member(org, "operator", Some("energy:operator")).await;
    let land = |v: Value| (v["route"].as_str().unwrap().to_string(), v["reason"].as_str().unwrap().to_string());
    assert_eq!(land(expect_status!(app.get(&builder, &app.e(org, "/me/landing")).await, 200)), ("energyOnboardingConsole".into(), "builder".into()));
    assert_eq!(land(expect_status!(app.get(&admin, &app.e(org, "/me/landing")).await, 200)).1, "admin");
    assert_eq!(land(expect_status!(app.get(&operator, &app.e(org, "/me/landing")).await, 200)).1, "operator");
    // 建檔角色能讀兩條線、也能寫主檔（canManage），但沒有流程操作權。
    let v = readiness(&app, &builder, org).await;
    assert_eq!((v["canManage"].clone(), v["canAct"].clone()), (json!(true), json!(false)));
}
