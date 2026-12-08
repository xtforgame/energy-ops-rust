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

/// 主電號補值的五種情況（審查第 1 次：多筆、被別的案場用到兩個分支在真實重匯裡沒跑到，要直接測）。
/// 只有「恰好一筆且沒被別人用」會補；其餘回傳原因，主電號維持原狀。
#[actix_web::test]
async fn main_meter_fill_only_when_unique_and_empty() {
    let app = TestApp::new().await;
    let (admin, org) = app.energy_org("main-meter-unique").await;
    let lo = app.landowner(org, "地主").await;
    // 建案場後把主電號清空，再照需要寫電號表。
    let site = |n: &'static str, name: &'static str| {
        let app = &app;
        async move {
            let sid = app.station(org, lo, n, name).await;
            sqlx::query("UPDATE tbl_energy_station SET customer_number = NULL WHERE id = $1").bind(sid).execute(&app.core.pool).await.unwrap();
            sid
        }
    };
    let meter = |sid: i64, n: &'static str| {
        let app = &app;
        async move {
            sqlx::query("INSERT INTO tbl_energy_station_meter (organization_id, station_id, customer_number, usage) VALUES ($1,$2,$3,'wholesale')")
                .bind(org).bind(sid).bind(n).execute(&app.core.pool).await.unwrap();
        }
    };
    let unique = site("00-00-0000-01-1", "唯一").await; meter(unique, "11-11-1111-11-1").await;
    let multiple = site("00-00-0000-02-2", "多筆").await; meter(multiple, "22-22-2222-22-2").await; meter(multiple, "22-22-2222-22-3").await;
    let in_other_meter = site("00-00-0000-03-3", "別人電號表也有").await; meter(in_other_meter, "33-33-3333-33-3").await;
    let other = site("00-00-0000-04-4", "別人").await; meter(other, "33-33-3333-33-3").await;
    let in_other_main = site("00-00-0000-05-5", "別人主電號").await; meter(in_other_main, "44-44-4444-44-4").await;
    let owner_main = app.station(org, lo, "44-44-4444-44-4", "主電號持有者").await;
    let kept = app.station(org, lo, "55-55-5555-55-5", "已有主電號").await; meter(kept, "55-55-5555-55-6").await;
    let shared_row = site("00-00-0000-06-6", "共用電號列").await; meter(shared_row, "66-66-6666-66-6").await;
    let empty = site("00-00-0000-07-7", "沒有電號").await;
    let _ = owner_main;

    let ctx = app.ctx(&admin, org).await;
    let mut got = Vec::new();
    for (sid, shared) in [(unique, false), (multiple, false), (in_other_meter, false), (in_other_main, false), (kept, false), (shared_row, true), (empty, false)] {
        let r = in_tx!(app, tx => eo_energy::master_data::fill_main_meter_if_unique(&mut tx, &ctx, sid, shared, "測試").await).unwrap();
        got.push(r);
    }
    assert_eq!(got, ["filled", "multiple", "shared", "shared", "kept", "shared", "noMeter"]);
    let main = |sid: i64| {
        let app = &app;
        async move { sqlx::query_scalar::<_, Option<String>>("SELECT customer_number FROM tbl_energy_station WHERE id = $1").bind(sid).fetch_one(&app.core.pool).await.unwrap() }
    };
    assert_eq!(main(unique).await.as_deref(), Some("11-11-1111-11-1"));
    for sid in [multiple, in_other_meter, in_other_main, shared_row, empty] {
        assert_eq!(main(sid).await, None, "跳過的案場主電號要維持空值");
    }
    assert_eq!(main(kept).await.as_deref(), Some("55-55-5555-55-5"), "已有主電號不覆蓋");
    // 再跑一次：補過的變 kept，其他維持原因（重匯冪等）。
    let again = in_tx!(app, tx => eo_energy::master_data::fill_main_meter_if_unique(&mut tx, &ctx, unique, false, "測試").await).unwrap();
    assert_eq!(again, "kept");
}

/// 驗收 1：補電費代號只改代號。原本有值的簽約方式、分期數、備註與案場／地主關聯都保留；
/// 別人在讀取後改過代號時回 409，代號維持別人的值，工作流綁定沒有任何變更；沒有主檔權的人 403。
#[actix_web::test]
async fn bill_codes_only_update_keeps_other_fields_and_rejects_stale() {
    let app = TestApp::new().await;
    let (admin, org) = app.energy_org("bill-codes-only").await;
    let lo = app.landowner(org, "地主").await;
    let lo2 = app.landowner(org, "地主二").await;
    let sid = app.station(org, lo, "77-77-7777-77-7", "代號案場").await;
    let sid2 = app.station(org, lo2, "77-77-7777-77-8", "代號案場二").await;
    let c = expect_status!(app.post(&admin, &app.e(org, "/contracts"), json!({"contractNo": "C-BILL", "landownerIds": [lo, lo2], "stationIds": [sid, sid2],
        "validFrom": "2022-01-01", "rentCalcCode": "R-B", "rentPayCode": "RP-1"})).await, 200);
    let cid = c["id"].as_i64().unwrap();
    sqlx::query("UPDATE tbl_energy_contract SET sign_method = '公證', installment_total = 3, note = '原備註' WHERE id = $1").bind(cid).execute(&app.core.pool).await.unwrap();
    let url = app.e(org, &format!("/contracts/{cid}/bill-codes"));
    let operator = app.member(org, "operator", Some("energy:operator")).await;
    expect_status!(app.put(&operator, &url, json!({"billCodes": ["E-A"], "expectedBillCodes": []})).await, 403);

    let ok = expect_status!(app.put(&admin, &url, json!({"billCodes": ["E-A"], "expectedBillCodes": []})).await, 200);
    assert_eq!(ok["billCodes"], json!(["E-A"]));
    assert!(ok["workflowBindings"].is_array(), "與整包編輯合約相同，回傳綁定結果");
    let row: (Option<String>, Option<i32>, Option<String>, Option<String>, Option<String>, Vec<String>) = sqlx::query_as(
        "SELECT sign_method, installment_total, note, rent_calc_code, rent_pay_code, bill_codes FROM tbl_energy_contract WHERE id = $1",
    ).bind(cid).fetch_one(&app.core.pool).await.unwrap();
    assert_eq!(row, (Some("公證".into()), Some(3), Some("原備註".into()), Some("R-B".into()), Some("RP-1".into()), vec!["E-A".to_string()]));
    let stations: i64 = app.scalar_i64(&format!("SELECT count(*) FROM mn_energy_contract_station WHERE contract_id = {cid} AND deleted_at IS NULL")).await;
    let owners: i64 = app.scalar_i64(&format!("SELECT count(*) FROM mn_energy_contract_landowner WHERE contract_id = {cid} AND deleted_at IS NULL")).await;
    assert_eq!((stations, owners), (2, 2), "案場與地主關聯不動");

    // 另一個人先把代號改成 E-B；畫面還停在讀到 E-A 時送出 → 409，不覆蓋，綁定不變。
    expect_status!(app.put(&admin, &url, json!({"billCodes": ["E-B"], "expectedBillCodes": ["E-A"]})).await, 200);
    let bindings_before = app.scalar_i64("SELECT count(*) FROM tbl_energy_workflow_binding WHERE deleted_at IS NULL").await;
    let audits_before = app.scalar_i64(&format!("SELECT count(*) FROM tbl_energy_audit_event WHERE target_id = '{cid}' AND type = 'contract.updated'")).await;
    let stale = app.put(&admin, &url, json!({"billCodes": ["E-A", "E-C"], "expectedBillCodes": ["E-A"]})).await;
    assert_eq!(stale.0.as_u16(), 409, "{:?}", stale.1);
    assert_eq!(stale.1["details"]["current"], json!(["E-B"]));
    let codes: Vec<String> = sqlx::query_scalar("SELECT bill_codes FROM tbl_energy_contract WHERE id = $1").bind(cid).fetch_one(&app.core.pool).await.unwrap();
    assert_eq!(codes, vec!["E-B".to_string()]);
    assert_eq!(app.scalar_i64("SELECT count(*) FROM tbl_energy_workflow_binding WHERE deleted_at IS NULL").await, bindings_before, "衝突時不留工作流變更");
    assert_eq!(app.scalar_i64(&format!("SELECT count(*) FROM tbl_energy_audit_event WHERE target_id = '{cid}' AND type = 'contract.updated'")).await, audits_before);
    // 其他欄位到最後都還在。
    let note: Option<String> = sqlx::query_scalar("SELECT note FROM tbl_energy_contract WHERE id = $1").bind(cid).fetch_one(&app.core.pool).await.unwrap();
    assert_eq!(note.as_deref(), Some("原備註"));
}

/// 驗收 2：只有主檔維護權（沒有檢視權）的帳號，登入落點是建檔首頁（畫面給說明），讀資料仍要 FLOW_VIEW（不放寬）。
#[actix_web::test]
async fn master_only_lands_on_onboarding_but_cannot_read_lanes() {
    let app = TestApp::new().await;
    let (_admin, org) = app.energy_org("master-only").await;
    let role = format!("test:master-only-{org}");
    sqlx::query("INSERT INTO tbl_rbac_role (scope, type, unique_name, name, owning_organization_id) VALUES ('organization','user-defined',$1,'只有主檔',$2)")
        .bind(&role).bind(org).execute(&app.core.pool).await.unwrap();
    sqlx::query("INSERT INTO mn_rbac_role_permission (role_id, permission_id) SELECT r.id, p.id FROM tbl_rbac_role r, tbl_rbac_permission p
                  WHERE r.unique_name = $1 AND p.unique_name = 'energy:master:manage'")
        .bind(&role).execute(&app.core.pool).await.unwrap();
    let u = app.member(org, "master-only", Some(&role)).await;
    let land = expect_status!(app.get(&u, &app.e(org, "/me/landing")).await, 200);
    assert_eq!(land["route"], "energyOnboardingConsole");
    expect_status!(app.get(&u, &app.e(org, "/station-readiness")).await, 403);
}
