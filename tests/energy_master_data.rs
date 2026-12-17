//! 主檔讀取（地主／案場／整合頁／兩條效期軸）、儀表板、地址推估座標。

use crate::support::energy::code_of;
use crate::support::{TestApp, TestUser};
use eo_domain::geocoder::{is_usable_precision, mock_geocoder, GeocodePrecision};
use eo_energy::common::Ctx;
use eo_energy::master_data::{self, landowner_overview, station_overview};
use eo_energy::workbench;
use eo_energy::workflow::model::TaskRow;
use eo_energy::workflow::views;
use reqwest::Method;
use rust_decimal::Decimal;
use serde_json::{json, Value};
use std::fs;

struct Fx {
    app: TestApp,
    org: i64,
    other_org: i64,
    owner: TestUser,
    other_owner: TestUser,
    landowner: i64,
    station: i64,
    bill: i64,
}

async fn fixture() -> Fx {
    let app = TestApp::new().await;
    let (owner, org) = app.energy_org("c1-org").await;
    let (other_owner, other_org) = app.energy_org("c1-other").await;
    let landowner: i64 = sqlx::query_scalar(
        "INSERT INTO tbl_energy_landowner (organization_id, name, tax_id, contact_name, contact_phone, bank_name, bank_branch,
                                            bank_account, bank_account_name, status)
         VALUES ($1, '陳地主', 'A123456789', '陳小姐', '0912-345-678', '台灣銀行', '屏東分行', '001-234-567890', '陳地主', 'active') RETURNING id",
    )
    .bind(org)
    .fetch_one(&app.core.pool)
    .await
    .unwrap();
    let station = app.station(org, landowner, "01-0001", "屏東一號案場").await;
    app.exec_sql(&format!("UPDATE tbl_energy_station SET latitude = 22.6789012, longitude = 120.4881000 WHERE id = {station}")).await;
    let abnormal = app.station(org, landowner, "02-0001", "屏東二號案場").await;
    app.exec_sql(&format!("UPDATE tbl_energy_station SET status = 'abnormal' WHERE id = {abnormal}")).await;
    let contract = app.contract(org, landowner, "CT-C1", "2026-01-01", None).await;
    app.exec_sql(&format!("UPDATE tbl_energy_contract SET stage = 'construction', installment_total = 3 WHERE id = {contract}")).await;
    app.contract_station(contract, station, json!({}), None, None).await;
    for n in 1..=3 {
        let i = app.installment(org, contract, n, &format!("2026-0{n}-15"), "100000.00").await;
        if n == 1 {
            app.exec_sql(&format!("UPDATE tbl_energy_installment SET status = 'paid' WHERE id = {i}")).await;
        }
    }
    app.exec_sql(&format!(
        "INSERT INTO tbl_energy_calendar_event (organization_id, landowner_id, contract_id, event_date, kind, title, status)
         VALUES ({org}, {landowner}, {contract}, '2026-02-15', 'installmentDue', '保證金第 2 期到期', 'pending')"
    ))
    .await;
    let bill = app.bill(org, Some(station), "2026-01-01", "2026-02-28", Some("50000.00"), None).await;
    Fx { app, org, other_org, owner, other_owner, landowner, station, bill }
}

impl Fx {
    async fn ctx(&self) -> Ctx {
        self.app.ctx(&self.owner, self.org).await
    }
    async fn payout(&self, status: &str, amount: &str) {
        let s = self.app.strategy(self.org, "rs", "revenueShare", json!({ "sharePercent": 10 }), "一成分潤").await;
        self.app
            .exec_sql(&format!(
                "INSERT INTO tbl_energy_payout_record (organization_id, bill_id, station_id, strategy_id, strategy_type, params_snapshot,
                   input_snapshot, amount, currency, business_date, computed_at, trigger, status)
                 VALUES ({}, {}, {}, {s}, 'revenueShare', '{{\"sharePercent\":10}}', '{{}}', {amount}, 'TWD', '2026-03-01', now(), 'workflowNode', '{status}')",
                self.org, self.bill, self.station
            ))
            .await;
    }
}

/// 來源：masterData.test.ts「landowner list counts stations and flags the abnormal ones」
/// 來源：masterData.test.ts「another org never sees this landowner」
/// 來源：masterData.test.ts「cross-org detail is 403 — NOT 404 (404 would leak "this id exists")」
/// 來源：masterData.test.ts「station list carries coordinates as STRINGS (不轉 Number，地圖要精度)」
/// 來源：masterData.test.ts「detail returns money AND time in one shot」
/// 來源：masterData.test.ts「only the CURRENT payout shows up — superseded ones belong to the audit trail」
#[actix_web::test]
async fn landowners_and_stations() {
    let f = fixture().await;
    let ctx = f.ctx().await;
    let mut tx = f.app.core.pool.begin().await.unwrap();
    let rows = master_data::list_landowners(&mut tx, &ctx.access, None, None, None).await.unwrap();
    let mine = rows.iter().find(|r| r["id"] == f.landowner).unwrap();
    assert_eq!((mine["stationCount"].clone(), mine["abnormalStationCount"].clone(), mine["contractCount"].clone()), (json!(2), json!(1), json!(1)));
    let other = f.app.ctx(&f.other_owner, f.other_org).await;
    let rows = master_data::list_landowners(&mut tx, &other.access, None, None, None).await.unwrap();
    assert!(!rows.iter().any(|r| r["id"] == f.landowner));
    assert_eq!(code_of(master_data::get_landowner(&mut tx, &other.access, f.landowner).await), (403, "landowner_not_in_org".into()));

    let st = master_data::list_stations(&mut tx, &ctx.access, None, None, None, None, None).await.unwrap();
    let s = st.iter().find(|r| r["id"] == f.station).unwrap();
    assert!(s["latitude"].as_str().unwrap().starts_with("22.678"), "座標回字串");
    assert_eq!(s["landownerName"], "陳地主");
    let q = master_data::list_stations(&mut tx, &ctx.access, Some("二號"), None, None, None, None).await.unwrap();
    assert_eq!(q.len(), 1);

    let d = master_data::get_landowner(&mut tx, &ctx.access, f.landowner).await.unwrap();
    assert_eq!((d["bankName"].clone(), d["bankAccount"].clone()), (json!("台灣銀行"), json!("001-234-567890")));
    assert_eq!(d["stations"].as_array().unwrap().len(), 2);
    let c = &d["contracts"][0];
    assert_eq!((c["stage"].clone(), c["installmentTotal"].clone(), c["installmentPaid"].clone()), (json!("construction"), json!(3), json!(1)));
    assert_eq!(c["installments"].as_array().unwrap().len(), 3);
    assert_eq!(c["stationName"], "屏東一號案場", "契約涵蓋的案場");
    assert_eq!(d["calendarEvents"][0]["kind"], "installmentDue");
    let b = d["recentBills"].as_array().unwrap().iter().find(|b| b["id"] == f.bill).unwrap();
    assert_eq!(b["stationName"], "屏東一號案場");
    assert!(b["payoutAmount"].is_null(), "還沒算應付 → null，不是 0");
    drop(tx);

    f.payout("superseded", "4000.00").await;
    f.payout("active", "5000.00").await;
    let mut tx = f.app.core.pool.begin().await.unwrap();
    let d = master_data::get_landowner(&mut tx, &ctx.access, f.landowner).await.unwrap();
    let b = d["recentBills"].as_array().unwrap().iter().find(|b| b["id"] == f.bill).unwrap();
    assert_eq!((b["payoutAmount"].clone(), b["payoutStrategyType"].clone()), (json!("5000.00"), json!("revenueShare")));
}

async fn task_on(f: &Fx, subject: &str, node_name: &str, state: &str, assignee: Option<i64>) -> TaskRow {
    let def: i64 = sqlx::query_scalar(
        "INSERT INTO tbl_energy_workflow_definition (organization_id, key, version, name, subject_type, status)
         VALUES ($1, $2, 1, '測試流程', 'energyBill', 'published') RETURNING id",
    )
    .bind(f.org)
    .bind(format!("def-{subject}"))
    .fetch_one(&f.app.core.pool)
    .await
    .unwrap();
    f.app.exec_sql(&format!("INSERT INTO tbl_energy_workflow_node (definition_id, node_key, name, node_type) VALUES ({def}, 'gate1', '{node_name}', 'humanTask')")).await;
    let exec: i64 = sqlx::query_scalar(
        "INSERT INTO tbl_energy_workflow_execution (organization_id, definition_id, subject_type, subject_id, business_date, status, current_node_key, station_key, started_at)
         VALUES ($1, $2, 'energyBill', $3, '2026-03-01', 'running', 'gate1', 'test', now()) RETURNING id",
    )
    .bind(f.org)
    .bind(def)
    .bind(subject)
    .fetch_one(&f.app.core.pool)
    .await
    .unwrap();
    let id: i64 = sqlx::query_scalar(
        "INSERT INTO tbl_energy_workflow_task (execution_id, node_key, node_type, seq, state, assignee_user_id, created_at)
         VALUES ($1, 'gate1', 'humanTask', 1, $2, $3, now()) RETURNING id",
    )
    .bind(exec)
    .bind(state)
    .bind(assignee)
    .fetch_one(&f.app.core.pool)
    .await
    .unwrap();
    let mut tx = f.app.core.pool.begin().await.unwrap();
    eo_energy::workflow::model::task_by_id(&mut tx, id).await.unwrap().unwrap()
}

/// 來源：masterData.test.ts「decorateMyTasks survives a NON-NUMERIC subjectId (不可炸 column "nan")」
/// 來源：masterData.test.ts「a numeric subjectId DOES bring the bill summary along」
#[actix_web::test]
async fn task_rows_survive_non_numeric_subjects() {
    let f = fixture().await;
    let ctx = f.ctx().await;
    let t = task_on(&f, "BILL-2026-05-0001", "承辦確認", "ready", None).await;
    let mut tx = f.app.core.pool.begin().await.unwrap();
    let rows = views::decorate_tasks(&mut tx, &ctx, f.owner.id, &[t]).await.unwrap();
    assert_eq!(rows.len(), 1);
    assert!(rows[0]["subject"].is_null(), "非數字 subjectId → 沒有單據摘要，但不可以炸");
    assert_eq!(rows[0]["nodeName"], "承辦確認");
    // 這列沒有候選人，擁有者認領不了：claimable 是「我認領得了嗎」，不是「task 是不是 ready」
    // （App 5 在這支回 true、在 executions/{id}/actions 回 false，這裡統一成後者）。
    assert_eq!((rows[0]["claimable"].clone(), rows[0]["claimedByMe"].clone()), (json!(false), json!(false)));
    drop(tx);
    let t = task_on(&f, &f.bill.to_string(), "財務放行", "reserved", Some(f.owner.id)).await;
    let mut tx = f.app.core.pool.begin().await.unwrap();
    let rows = views::decorate_tasks(&mut tx, &ctx, f.owner.id, &[t]).await.unwrap();
    let s = &rows[0]["subject"];
    assert_eq!(s["billId"], f.bill);
    assert_eq!(s["stationName"], "屏東一號案場");
    assert_eq!(s["customerNumber"], "01-0001", "電號優先用指認到的案場");
    assert_eq!(s["totalAmount"], "50000.00");
    assert_eq!(rows[0]["claimedByMe"], true);
    assert!(rows[0]["waitingDays"].is_number());
}

/// 來源：masterData.test.ts「dashboard 的月份是「業務日期」的月份，不是計算時間」
/// 來源：masterData.test.ts「卡關門檻是參數（不必改 schema 就能調）」
/// 來源：masterData.test.ts「案場狀態分布數得出來」
/// 來源：masterData.test.ts「稽核的時間區間：`to` 要含**當天整天**（不是 <= 當天 00:00）」
/// G4：拿掉「dashboard 只加總現行應付、不把被取代的算進去」—— 首頁不再查應付，這段斷言跟著拿掉
/// （`payout_provenance_and_immutability`／`energy_rating_bindings.rs` 還驗應付紀錄本身的現行判定）。
#[actix_web::test]
async fn dashboard_and_audit_day_range() {
    let f = fixture().await;
    let ctx = f.ctx().await;
    let mut tx = f.app.core.pool.begin().await.unwrap();
    let strict = workbench::dashboard(&mut tx, &ctx, Some("2026-03"), 0).await.unwrap();
    let loose = workbench::dashboard(&mut tx, &ctx, Some("2026-03"), 3650).await.unwrap();
    assert_eq!((strict["stuckDays"].clone(), loose["stuckDays"].clone()), (json!(0), json!(3650)));
    assert!(loose["stuckCount"].as_i64() <= strict["stuckCount"].as_i64());
    let d = workbench::dashboard(&mut tx, &ctx, Some("2026-03"), 3).await.unwrap();
    assert_eq!(d["stationTotal"], 2);
    assert_eq!(d["stationByStatus"], json!({ "operating": 1, "abnormal": 1 }));
    drop(tx);

    // 稽核區間：今天到今天要含今天整天。先留一筆稽核（推估座標會寫）。
    let geo = f.app.station(f.org, f.landowner, "GEO-0", "定位").await;
    f.app.exec_sql(&format!("UPDATE tbl_energy_station SET address = '屏東縣枋寮鄉中山路 100 號' WHERE id = {geo}")).await;
    in_tx!(f.app, tx => master_data::apply_geocode(&mut tx, &ctx, geo).await).unwrap();
    let today = eo_energy::common::day(ctx.now().date_naive());
    let all = expect_status!(f.app.get(&f.owner, &f.app.e(f.org, "/audit-events")).await, 200);
    let todays = expect_status!(f.app.get(&f.owner, &f.app.e(f.org, &format!("/audit-events?from={today}&to={today}"))).await, 200);
    assert!(!all["items"].as_array().unwrap().is_empty());
    assert_eq!(all["items"].as_array().unwrap().len(), todays["items"].as_array().unwrap().len());
    expect_status!(f.app.get(&f.owner, &f.app.e(f.org, "/audit-events?from=-01")).await, 400);
    expect_status!(f.app.get(&f.owner, &f.app.e(f.org, "/calendar-events?to=2026-1")).await, 400);
    let cal = expect_status!(f.app.get(&f.owner, &f.app.e(f.org, "/calendar-events?from=2026-02-01&to=2026-02-15")).await, 200);
    assert_eq!(cal["items"][0]["landownerName"], "陳地主");
}

/// 來源：masterData.test.ts「mockGeocoder 查不到就回 null —— **絕不**回退成行政區中心點」
/// 來源：masterData.test.ts「precision 是一級欄位：地段地號只回 locality，不可當座標用」
/// 來源：masterData.test.ts「沒地址 / 查不到 / 精度不足 —— suggest 都回 usable=false 並說明理由」
/// 來源：masterData.test.ts「suggest 不寫入 —— 只是建議值」
/// 來源：masterData.test.ts「apply 才寫入，並記下 source / precision（換 provider 時才知道哪些該重跑）」
/// 來源：masterData.test.ts「精度不足時 apply 直接拒絕（422），不會「先寫進去再說」」
/// 來源：masterData.test.ts「`geocodeSource=manual` 的座標**永遠優先** —— 自動 geocode 不覆蓋」
#[actix_web::test]
async fn geocode_suggest_and_apply() {
    assert!(mock_geocoder("完全查無此地 1234").is_none());
    assert!(mock_geocoder("").is_none());
    let r = mock_geocoder("台南市七股區大潭段123地號").unwrap();
    assert_eq!(r.precision, GeocodePrecision::Locality);
    assert!(!is_usable_precision(r.precision));
    assert_eq!(mock_geocoder("屏東縣枋寮鄉中山路 100 號").unwrap().precision, GeocodePrecision::Exact);

    let f = fixture().await;
    let ctx = f.ctx().await;
    let mk = |addr: Option<&'static str>, n: &'static str| {
        let app = &f.app;
        let org = f.org;
        let lo = f.landowner;
        async move {
            let id = app.station(org, lo, &format!("CN-{n}"), n).await;
            if let Some(a) = addr {
                app.exec_sql(&format!("UPDATE tbl_energy_station SET address = '{a}' WHERE id = {id}")).await;
            }
            id
        }
    };
    let no_addr = mk(None, "noaddr").await;
    let not_found = mk(Some("火星第三區"), "nf").await;
    let coarse = mk(Some("台南市七股區大潭段123地號"), "coarse").await;
    let good = mk(Some("屏東縣枋寮鄉中山路 100 號"), "good").await;
    let mut tx = f.app.core.pool.begin().await.unwrap();
    let s = |v: Value| v["reason"].as_str().map(String::from);
    assert_eq!(s(master_data::suggest_coordinates(&mut tx, &ctx.access, no_addr).await.unwrap()).as_deref(), Some("no_address"));
    assert_eq!(s(master_data::suggest_coordinates(&mut tx, &ctx.access, not_found).await.unwrap()).as_deref(), Some("not_found"));
    let c = master_data::suggest_coordinates(&mut tx, &ctx.access, coarse).await.unwrap();
    assert_eq!((c["usable"].clone(), c["reason"].clone(), c["result"]["precision"].clone()), (json!(false), json!("too_coarse"), json!("locality")));
    let g = master_data::suggest_coordinates(&mut tx, &ctx.access, good).await.unwrap();
    assert_eq!(g["usable"], true);
    drop(tx);
    let lat: Option<String> = sqlx::query_scalar("SELECT latitude::text FROM tbl_energy_station WHERE id = $1").bind(good).fetch_one(&f.app.core.pool).await.unwrap();
    assert!(lat.is_none(), "suggest 不寫入");

    // 採用：HTTP（會改資料 → act 的閘）。
    let viewer = f.app.member(f.org, "viewer", Some("energy:viewer")).await;
    expect_status!(f.app.post(&viewer, &f.app.e(f.org, &format!("/stations/{good}/geocode")), json!({})).await, 403);
    let v = expect_status!(f.app.post(&f.owner, &f.app.e(f.org, &format!("/stations/{good}/geocode")), json!({})).await, 200);
    assert!((v["latitude"].as_str().unwrap().parse::<f64>().unwrap() - 22.3654).abs() < 0.0001);
    assert_eq!((v["geocodePrecision"].clone(), v["geocodeSource"].clone()), (json!("exact"), json!("mock")));
    let geocoded_at: Option<chrono::DateTime<chrono::Utc>> =
        sqlx::query_scalar("SELECT geocoded_at FROM tbl_energy_station WHERE id = $1").bind(good).fetch_one(&f.app.core.pool).await.unwrap();
    assert!(geocoded_at.is_some());
    let ev = f.app.audit_rows(f.org, "energyStation", good).await;
    assert_eq!(ev.len(), 1, "改座標一定要留痕");
    assert_eq!((ev[0].1["source"].clone(), ev[0].1["precision"].clone()), (json!("mock"), json!("exact")));
    assert!(ev[0].1["changes"]["latitude"]["to"].is_string());
    assert_eq!(ev[0].3, Some(f.owner.id), "操作者來自 session");

    let v = expect_status!(f.app.post(&f.owner, &f.app.e(f.org, &format!("/stations/{coarse}/geocode")), json!({})).await, 422);
    assert_eq!(v["code"], "geocode_too_coarse");
    let lat: Option<String> = sqlx::query_scalar("SELECT latitude::text FROM tbl_energy_station WHERE id = $1").bind(coarse).fetch_one(&f.app.core.pool).await.unwrap();
    assert!(lat.is_none());

    let manual = mk(Some("屏東縣枋寮鄉中山路 100 號"), "manual").await;
    f.app.exec_sql(&format!("UPDATE tbl_energy_station SET latitude = 22.1111111, longitude = 120.2222222, geocode_precision = 'exact', geocode_source = 'manual' WHERE id = {manual}")).await;
    let v = expect_status!(f.app.post(&f.owner, &f.app.e(f.org, &format!("/stations/{manual}/geocode")), json!({})).await, 409);
    assert_eq!(v["code"], "manual_coordinates_protected");
    let lat: String = sqlx::query_scalar("SELECT latitude::text FROM tbl_energy_station WHERE id = $1").bind(manual).fetch_one(&f.app.core.pool).await.unwrap();
    assert_eq!(lat, "22.1111111");
}

/// 卡 20261118-0427-a：案場 POST/PATCH＋專案編號、電號一對多＋重疊 409、受款對象類型篩選、
/// 地主分配＋稽核、沒有 `energy:master:manage` 的人寫入回 403（對應 S1～S4，含 DESIGN.md「合理測試」）。
#[actix_web::test]
async fn master_data_writes() {
    let app = TestApp::new().await;
    let (owner, org) = app.energy_org("carda-org").await;
    let viewer = app.member(org, "carda-viewer", Some("energy:viewer")).await;
    let base = app.e(org, "");

    // S3：受款對象 — 先建一家子公司（代號 ZA）給案場當 SPV，再驗類型篩選。
    let sub = expect_status!(
        app.post(&owner, &format!("{base}/landowners"), json!({ "name": "測試子公司甲", "partyType": "subsidiary", "code": "ZA" })).await,
        200
    );
    let sub_id = sub["id"].as_i64().unwrap();
    let agency = expect_status!(app.post(&owner, &format!("{base}/landowners"), json!({ "name": "測試機關", "partyType": "agency" })).await, 200);
    let agency_id = agency["id"].as_i64().unwrap();
    expect_status!(app.post(&viewer, &format!("{base}/landowners"), json!({ "name": "沒權限建的" })).await, 403);
    let filtered = expect_status!(app.get(&owner, &format!("{base}/landowners?partyType=subsidiary")).await, 200);
    let items = filtered["items"].as_array().unwrap();
    assert!(items.iter().any(|i| i["id"] == sub_id));
    assert!(!items.iter().any(|i| i["id"] == agency_id));
    let edited = expect_status!(
        app.patch(&owner, &format!("{base}/landowners/{sub_id}"), json!({ "name": "測試子公司甲", "partyType": "subsidiary", "code": "ZA", "taxId": "12345678" })).await,
        200
    );
    assert_eq!(edited["taxId"], "12345678");

    // S1：案場 — 新增時算出專案編號，改型別後專案編號跟著變；沒有 master:manage 回 403。
    let lo = expect_status!(app.post(&owner, &format!("{base}/landowners"), json!({ "name": "測試地主" })).await, 200);
    let landowner_id = lo["id"].as_i64().unwrap();
    expect_status!(
        app.post(&viewer, &format!("{base}/stations"), json!({ "name": "x", "customerNumber": "99-1", "landownerId": landowner_id })).await,
        403
    );
    let created = expect_status!(
        app.post(
            &owner,
            &format!("{base}/stations"),
            json!({
                "name": "測試案場", "customerNumber": "99-9000-0001-00", "landownerId": landowner_id,
                "siteType": "fishery", "spvPayeeId": sub_id, "gridDate": "2025-03-01", "serialNo": 7,
            }),
        )
        .await,
        200
    );
    let station_id = created["id"].as_i64().unwrap();
    assert_eq!(created["projectCode"], "114BZA0007", "(2025-1911)+B(漁電)+ZA+0007");
    let updated = expect_status!(
        app.patch(&owner, &format!("{base}/stations/{station_id}"), json!({
            "name": "測試案場", "siteType": "rooftop", "spvPayeeId": sub_id, "gridDate": "2025-03-01", "serialNo": 7, "landownerId": landowner_id,
        })).await,
        200
    );
    assert_eq!(updated["projectCode"], "114RZA0007", "改型別後型別碼跟著變");

    // S2：電號一對多 — 加第二個電號，收件比對找得到；同電號期間重疊回 409。
    let meters = expect_status!(
        app.post(&owner, &format!("{base}/stations/{station_id}/meters"), json!({ "customerNumber": "99-9000-0002-00", "usage": "consumption" })).await,
        200
    );
    assert_eq!(meters["items"].as_array().unwrap().len(), 2, "主電號＋新加的");
    let overlap = expect_status!(
        app.post(&owner, &format!("{base}/stations/{station_id}/meters"), json!({ "customerNumber": "99-9000-0002-00", "usage": "wholesale" })).await,
        409
    );
    assert_eq!(overlap["code"], "meter_overlap");
    let mut tx = app.core.pool.begin().await.unwrap();
    let hit = eo_energy::ingest::bills::find_station_by_customer_number(&mut tx, org, "99-9000-0002-00").await.unwrap();
    assert_eq!(hit.map(|s| s.id), Some(station_id), "第二個電號的單也對得到案場");
    drop(tx);

    // 更正主電號連動流程，原單不回寫，非主電號不影響主檔。
    let primary = meters["items"][0]["id"].as_i64().unwrap();
    let secondary = meters["items"][1]["id"].as_i64().unwrap();
    let path = format!("{base}/meters/{primary}");
    let bill = app.bill(org, Some(station_id), "2026-01-01", "2026-01-31", Some("100"), None).await;
    app.exec_sql(&format!("UPDATE tbl_energy_bill SET customer_number_raw='99-9000-0001-00', station_meter_id={primary} WHERE id={bill}")).await;
    app.exec_sql(&format!("UPDATE tbl_energy_station_meter SET note='備註', green_rate=2, feed_in_rate=3, taipower_contract_no='CT1', valid_from='2025-01-01' WHERE id={primary}")).await;
    let def: i64 = sqlx::query_scalar("INSERT INTO tbl_energy_workflow_definition (organization_id,key,version,name,subject_type) VALUES ($1,'meter-test',1,'電費','bill') RETURNING id")
        .bind(org).fetch_one(&app.core.pool).await.unwrap();
    let binding = app.wf_binding(org, Some("99-9000-0001-00"), None, None, def, "2025-01-01", None).await;
    expect_status!(app.patch(&viewer, &path, json!({"customerNumber":"999000000300"})).await, 403);
    expect_status!(app.patch(&owner, &path, json!({"customerNumber":"  "})).await, 400);
    expect_status!(app.patch(&owner, &path, json!({"customerNumber":"999000000200"})).await, 409);
    app.station(org, landowner_id, "88-0001", "舊主檔").await;
    expect_status!(app.patch(&owner, &path, json!({"customerNumber":"880001"})).await, 409);
    let edit = json!({"customerNumber":"99-9000-0003-00","expectedCustomerNumber":"99-9000-0001-00"});
    expect_status!(app.patch(&owner, &path, edit.clone()).await, 200);
    expect_status!(app.patch(&owner, &path, edit).await, 409);
    expect_status!(app.patch(&owner, &format!("{base}/meters/{secondary}"), json!({"customerNumber":"99-9000-0004-00"})).await, 200);
    let list = expect_status!(app.get(&owner, &format!("{base}/stations/{station_id}/meters")).await, 200);
    let m = list["items"].as_array().unwrap().iter().find(|v| v["id"]==primary).unwrap();
    assert_eq!(m["numberHistory"].as_array().unwrap().len(), 1);
    assert_eq!(m["numberHistory"][0]["before"], "99-9000-0001-00");
    assert_eq!(m["numberHistory"][0]["to"], "99-9000-0003-00");
    assert_eq!(m["note"], "備註");
    assert_eq!(m["greenRate"], "2");
    assert_eq!(m["feedInRate"], "3");
    assert_eq!(m["taipowerContractNo"], "CT1");
    assert_eq!(m["validFrom"], "2025-01-01");
    let snapshot: (String,String,String) = sqlx::query_as("SELECT s.customer_number,w.station_key,b.customer_number_raw
        FROM tbl_energy_station s JOIN tbl_energy_bill b ON b.station_id=s.id JOIN tbl_energy_workflow_binding w ON w.organization_id=s.organization_id
        WHERE s.id=$1 AND b.id=$2 AND w.id=$3")
        .bind(station_id).bind(bill).bind(binding).fetch_one(&app.core.pool).await.unwrap();
    assert_eq!(snapshot, ("99-9000-0003-00".into(),"99-9000-0003-00".into(),"99-9000-0001-00".into()));
    let duplicate = expect_status!(app.post(&owner, &format!("{base}/stations"),
        json!({"name":"不可重複建檔","customerNumber":"999000000300"})).await, 409);
    assert_eq!(duplicate["code"], "station_meter_duplicate");
    let mut tx = app.core.pool.begin().await.unwrap();
    for (number, expected) in [("999000000100",None),("999000000300",Some(station_id)),("999000000400",Some(station_id))] {
        let hit = eo_energy::ingest::bills::find_station_by_customer_number(&mut tx, org, number).await.unwrap();
        assert_eq!(hit.map(|s| s.id), expected);
    }
    drop(tx);

    let intake = expect_status!(app.post(&owner, &format!("{base}/bills/ingest"),
        json!({"ocrJson":{"bills":[{"customerNumber":"999000000300","計費起":"2026/07/01","計費訖":"2026/07/31","totalAmount":2000}]}})).await, 200);
    assert_eq!(intake["matched"], 1, "{intake}");
    let new_bill = intake["billIds"][0].as_i64().unwrap();
    let detail = expect_status!(app.get(&owner, &format!("{base}/bills/{new_bill}")).await, 200);
    assert_eq!(detail["stationId"], station_id, "{detail}");

    // S4：地主分配 — 兩位地主 60/40，結束一位要留異動紀錄；每次寫入都有稽核。
    let lo2 = expect_status!(app.post(&owner, &format!("{base}/landowners"), json!({ "name": "測試地主二" })).await, 200);
    let landowner2_id = lo2["id"].as_i64().unwrap();
    let alloc = expect_status!(
        app.post(&owner, &format!("{base}/stations/{station_id}/allocations"), json!({ "landownerId": landowner2_id, "method": "ratio", "ratio": "40", "validFrom": "2026-01-01" })).await,
        200
    );
    assert_eq!(alloc["items"].as_array().unwrap().len(), 2, "主要受款對象 100%＋新加的 40%");
    let list = expect_status!(app.get(&owner, &format!("{base}/stations/{station_id}/allocations")).await, 200);
    let second = list["items"].as_array().unwrap().iter().find(|a| a["landownerId"] == landowner2_id).unwrap();
    let alloc_id = second["id"].as_i64().unwrap();
    expect_status!(
        app.patch(&owner, &format!("{base}/allocations/{alloc_id}"), json!({ "validTo": "2026-06-01", "changeReason": "測試結束" })).await,
        200
    );
    let history = expect_status!(app.get(&owner, &format!("{base}/stations/{station_id}/allocation-history")).await, 200);
    let types: Vec<&str> = history["items"].as_array().unwrap().iter().map(|h| h["type"].as_str().unwrap()).collect();
    assert!(types.contains(&"allocation.created"), "{types:?}");
    assert!(types.contains(&"allocation.ended"), "{types:?}");
}

/// 卡 20261118-0810-a2 S1／S2：合約 CRUD（含 `stationIds` 同步、驗證）、合約檔上傳／下載。
#[actix_web::test]
async fn contracts_and_attachments() {
    let app = TestApp::new().await;
    let (owner, org) = app.energy_org("carda2-org").await;
    let base = app.e(org, "");

    let lo = expect_status!(app.post(&owner, &format!("{base}/landowners"), json!({ "name": "合約地主" })).await, 200);
    let landowner_id = lo["id"].as_i64().unwrap();
    let st1 = app.station(org, landowner_id, "99-c-0001", "合約案場一").await;
    let st2 = app.station(org, landowner_id, "99-c-0002", "合約案場二").await;

    // S1：新增合約、連兩個案場。
    let created = expect_status!(
        app.post(
            &owner,
            &format!("{base}/contracts"),
            json!({
                "contractNo": "CT-A2-001", "contractType": "土地租賃", "landownerId": landowner_id,
                "stationIds": [st1, st2], "signedOn": "2026-01-01", "validFrom": "2026-01-01", "validTo": "2030-12-31",
                "renewalRemindOn": "2030-06-01", "termsVersion": "v1", "paymentFrequency": "quarterly", "paymentTerms": "每季月底付款",
            }),
        )
        .await,
        200
    );
    let contract_id = created["id"].as_i64().unwrap();
    assert_eq!(created["stations"].as_array().unwrap().len(), 2, "{created}");
    assert_eq!(created["paymentFrequency"], "quarterly");

    let bad_freq = expect_status!(
        app.post(&owner, &format!("{base}/contracts"), json!({ "contractNo": "CT-BAD", "landownerId": landowner_id, "validFrom": "2026-01-01", "paymentFrequency": "weekly" })).await,
        400
    );
    assert_eq!(bad_freq["code"], "bad_payment_frequency");

    let bad_range = expect_status!(
        app.post(&owner, &format!("{base}/contracts"), json!({ "contractNo": "CT-BAD2", "landownerId": landowner_id, "validFrom": "2026-01-01", "validTo": "2025-01-01" })).await,
        400
    );
    assert_eq!(bad_range["code"], "bad_date_range");

    // 編輯：整包送上來，改到期日、把案場清單收斂成只剩 st1（軟刪 st2 那一列，不硬刪）。
    let updated = expect_status!(
        app.patch(
            &owner,
            &format!("{base}/contracts/{contract_id}"),
            json!({
                "contractNo": "CT-A2-001", "landownerId": landowner_id, "stationIds": [st1],
                "validFrom": "2026-01-01", "validTo": "2031-12-31", "paymentFrequency": "quarterly",
            }),
        )
        .await,
        200
    );
    assert_eq!(updated["validTo"], "2031-12-31");
    assert_eq!(updated["stations"].as_array().unwrap().len(), 1, "{updated}");

    // S2：上傳合約 PDF，清單出現一筆，下載回來位元組一致。
    const PDF: &[u8] = b"%PDF-1.4\n% carda2 contract test\n";
    let mut form = reqwest::multipart::Form::new();
    let part = reqwest::multipart::Part::bytes(PDF.to_vec()).file_name("contract.pdf").mime_str("application/pdf").unwrap();
    form = form.part("file", part);
    let (s, v) = TestApp::send(app.req(Some(&owner), Method::POST, &format!("{base}/contracts/{contract_id}/attachments")).multipart(form)).await;
    assert_eq!(s.as_u16(), 200, "{v}");
    let attachment_id = v["id"].as_i64().unwrap();

    let list = expect_status!(app.get(&owner, &format!("{base}/contracts/{contract_id}/attachments")).await, 200);
    assert_eq!(list["items"].as_array().unwrap().len(), 1, "{list}");

    let dl = app.req(Some(&owner), Method::GET, &format!("{base}/attachments/{attachment_id}/download")).send().await.unwrap();
    assert_eq!(dl.status().as_u16(), 200);
    assert_eq!(dl.bytes().await.unwrap().as_ref(), PDF);

    let got = expect_status!(app.get(&owner, &format!("{base}/contracts/{contract_id}")).await, 200);
    assert_eq!(got["attachmentCount"], 1, "{got}");
}

/// 卡 20261118-0810-a2 S3：發電案場清單 Excel 匯入。壞檔 dryRun 回 4 種錯碼且 DB 不變；
/// 好檔 dryRun 不寫、正式匯入新增 8 個案場、10 個電號；再匯一次好檔不重複建立。
#[actix_web::test]
async fn station_import() {
    let app = TestApp::new().await;
    let (owner, org) = app.energy_org("carda2-import-org").await;
    let base = app.e(org, "");
    let fixtures = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures");
    let good = fs::read(format!("{fixtures}/stations-import-fake.xlsx")).expect("好檔：先跑 evidence/make-fake-xlsx.py 產生 tests/fixtures");
    let bad = fs::read(format!("{fixtures}/stations-import-fake-bad.xlsx")).expect("壞檔：先跑 evidence/make-fake-xlsx.py 產生 tests/fixtures");

    // 壞檔的 meter_taken 那一列撞的是示範資料既有電號（demo_seed.rs 的 s1 主電號）；
    // 測試環境不跑 demo seed，所以在這個組織自己先用 API 建一座同電號的案場來撞
    // （走 API 才會像 create_station 一樣同時補一列 tbl_energy_station_meter；
    // `app.station()` 那個測試小工具只插 tbl_energy_station，少了 meter 那一列，
    // 匯入檢查不到既有 meter，反而會因為 DB 的 customer_number 唯一鍵直接炸裂）。
    let existing_lo = expect_status!(app.post(&owner, &format!("{base}/landowners"), json!({ "name": "既有地主" })).await, 200);
    expect_status!(
        app.post(
            &owner,
            &format!("{base}/stations"),
            json!({ "name": "既有案場", "customerNumber": "00-60-1600-79-5", "landownerId": existing_lo["id"] }),
        )
        .await,
        200
    );

    let before: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM tbl_energy_station WHERE organization_id = $1")
        .bind(org)
        .fetch_one(&app.core.pool)
        .await
        .unwrap();

    // 壞檔 dryRun：4 種錯碼，DB 筆數不變。
    let mut form = reqwest::multipart::Form::new();
    form = form.part("file", reqwest::multipart::Part::bytes(bad.clone()).file_name("bad.xlsx").mime_str("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet").unwrap());
    form = form.text("dryRun", "1");
    let (s, v) = TestApp::send(app.req(Some(&owner), Method::POST, &format!("{base}/imports/stations")).multipart(form)).await;
    assert_eq!(s.as_u16(), 200, "{v}");
    assert_eq!(v["dryRun"], true);
    let codes: Vec<&str> = v["errors"].as_array().unwrap().iter().map(|e| e["code"].as_str().unwrap()).collect();
    assert!(codes.contains(&"required"), "{codes:?}");
    assert!(codes.contains(&"bad_number"), "{codes:?}");
    assert!(codes.contains(&"duplicate_meter"), "{codes:?}");
    assert!(codes.contains(&"meter_taken"), "{codes:?}");
    let after_bad: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM tbl_energy_station WHERE organization_id = $1")
        .bind(org)
        .fetch_one(&app.core.pool)
        .await
        .unwrap();
    assert_eq!(before, after_bad, "壞檔 dryRun 不該動到任何一列");

    // 好檔 dryRun：不寫。
    let mut form = reqwest::multipart::Form::new();
    form = form.part("file", reqwest::multipart::Part::bytes(good.clone()).file_name("good.xlsx").mime_str("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet").unwrap());
    form = form.text("dryRun", "1");
    let (s, v) = TestApp::send(app.req(Some(&owner), Method::POST, &format!("{base}/imports/stations")).multipart(form)).await;
    assert_eq!(s.as_u16(), 200, "{v}");
    assert_eq!(v["errors"].as_array().unwrap().len(), 0, "{v}");
    assert_eq!(v["created"]["stations"], 8, "{v}");
    assert_eq!(v["created"]["meters"], 10, "{v}");
    let after_dry: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM tbl_energy_station WHERE organization_id = $1")
        .bind(org)
        .fetch_one(&app.core.pool)
        .await
        .unwrap();
    assert_eq!(before, after_dry, "好檔 dryRun 也不該真的寫進去");

    // 正式匯入：8 個案場、10 個電號；受款對象清單出現子公司與台電區處。
    let mut form = reqwest::multipart::Form::new();
    form = form.part("file", reqwest::multipart::Part::bytes(good.clone()).file_name("good.xlsx").mime_str("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet").unwrap());
    form = form.text("dryRun", "0");
    let (s, v) = TestApp::send(app.req(Some(&owner), Method::POST, &format!("{base}/imports/stations")).multipart(form)).await;
    assert_eq!(s.as_u16(), 200, "{v}");
    assert_eq!(v["created"]["stations"], 8, "{v}");
    assert_eq!(v["created"]["meters"], 10, "{v}");
    let after_real: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM tbl_energy_station WHERE organization_id = $1")
        .bind(org)
        .fetch_one(&app.core.pool)
        .await
        .unwrap();
    assert_eq!(after_real, before + 8, "真的新增了 8 個案場");
    let invoice_sources: Vec<serde_json::Value> = sqlx::query_scalar("SELECT data->'invoice' FROM tbl_energy_station WHERE organization_id=$1 AND data ? 'plantNo'")
        .bind(org).fetch_all(&app.core.pool).await.unwrap();
    assert!(!invoice_sources.is_empty());
    assert!(invoice_sources.iter().all(|v| v.get("counterpartyName").is_some() && v.get("counterpartyTaxId").is_some()), "匯入時必須保留開票對象及統編來源");

    let payees = expect_status!(app.get(&owner, &format!("{base}/landowners")).await, 200);
    let names: Vec<&str> = payees["items"].as_array().unwrap().iter().map(|p| p["name"].as_str().unwrap()).collect();
    assert!(names.iter().any(|n| n.contains("假控股")), "{names:?}");
    assert!(names.iter().any(|n| n.contains("假台電")), "{names:?}");

    // 再匯一次好檔：案場算 updated，電號已在同一案場就略過，不重複建立。
    let mut form = reqwest::multipart::Form::new();
    form = form.part("file", reqwest::multipart::Part::bytes(good).file_name("good.xlsx").mime_str("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet").unwrap());
    form = form.text("dryRun", "0");
    let (s, v) = TestApp::send(app.req(Some(&owner), Method::POST, &format!("{base}/imports/stations")).multipart(form)).await;
    assert_eq!(s.as_u16(), 200, "{v}");
    assert_eq!(v["created"]["stations"], 0, "{v}");
    assert_eq!(v["created"]["meters"], 0, "{v}");
    assert_eq!(v["updated"]["stations"], 8, "{v}");
    let after_reimport: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM tbl_energy_station WHERE organization_id = $1")
        .bind(org)
        .fetch_one(&app.core.pool)
        .await
        .unwrap();
    assert_eq!(after_reimport, after_real, "重匯同一份好檔不重複建立案場");
}

/// 卡 20261126-2300 S1～S4：核心資料大表匯入正式資料，撞到的以大表為準。
/// fixture `tests/fixtures/core-table-import-fake.xlsx` 12 列，故意包含：正常新建、覆蓋既有合約、
/// 沒有起日、代號空著、共用電號（兩列）、多位地主沒有比例、同名地主歧義、沒有出租方、另外三列墊數。
#[actix_web::test]
async fn core_table_import() {
    let app = TestApp::new().await;
    let (owner, org) = app.energy_org("core-table-org").await;
    let base = app.e(org, "");
    let fixtures = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures");
    let bytes = fs::read(format!("{fixtures}/core-table-import-fake.xlsx")).expect("先跑 evidence/gen-core-table-fixture.py 產生 tests/fixtures");

    // D002 既有合約：原本有 billCodes／rentPayCode／stage／note，覆蓋時不能被清空（commander 指出的陷阱）。
    let lo2 = app.landowner(org, "既有乙地主").await;
    let st2 = app.station(org, lo2, "existing-ignore-002", "舊案場二名稱").await;
    app.exec_sql(&format!("UPDATE tbl_energy_station SET project_code = '113R0A0002' WHERE id = {st2}")).await;
    let contract2: i64 = sqlx::query_scalar(
        "INSERT INTO tbl_energy_contract (organization_id, landowner_id, contract_no, valid_from, stage, note, bill_codes, rent_pay_code)
         VALUES ($1, $2, 'D002', '2020-01-01', 'operating', '原備註不能被清空', ARRAY['E-A'], 'RP-1') RETURNING id",
    )
    .bind(org)
    .bind(lo2)
    .fetch_one(&app.core.pool)
    .await
    .unwrap();
    app.exec_sql(&format!("INSERT INTO mn_energy_contract_station (contract_id, station_id) VALUES ({contract2}, {st2})")).await;
    app.exec_sql(&format!("INSERT INTO mn_energy_contract_landowner (contract_id, landowner_id) VALUES ({contract2}, {lo2})")).await;

    // D008 的同名地主歧義：組織裡先有兩個同名「地主重複」。
    app.landowner(org, "地主重複").await;
    app.landowner(org, "地主重複").await;

    // S5：D001 的「公司／SPV」＝「測試子公司甲」要對到這個既有子公司。
    let subsidiary1: i64 = sqlx::query_scalar(
        "INSERT INTO tbl_energy_landowner (organization_id, name, party_type, status) VALUES ($1, '測試子公司甲', 'subsidiary', 'active') RETURNING id",
    )
    .bind(org)
    .fetch_one(&app.core.pool)
    .await
    .unwrap();

    let before_stations: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM tbl_energy_station WHERE organization_id = $1").bind(org).fetch_one(&app.core.pool).await.unwrap();
    let before_contracts: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM tbl_energy_contract WHERE organization_id = $1").bind(org).fetch_one(&app.core.pool).await.unwrap();

    // S1：預覽（dryRun=1）不寫入，回逐列差異與 planHash。
    let mut form = reqwest::multipart::Form::new();
    form = form.part("file", reqwest::multipart::Part::bytes(bytes.clone()).file_name("core.xlsx").mime_str("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet").unwrap());
    form = form.text("dryRun", "1");
    let (s, preview) = TestApp::send(app.req(Some(&owner), Method::POST, &format!("{base}/imports/core-table")).multipart(form)).await;
    assert_eq!(s.as_u16(), 200, "{preview}");
    assert_eq!(preview["dryRun"], true);
    let plan_hash = preview["planHash"].as_str().unwrap().to_string();
    assert!(!plan_hash.is_empty());
    let after_preview_stations: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM tbl_energy_station WHERE organization_id = $1").bind(org).fetch_one(&app.core.pool).await.unwrap();
    assert_eq!(before_stations, after_preview_stations, "預覽不該寫入任何一列");

    let rows = preview["rows"].as_array().unwrap();
    let row_for = |data_id: &str| rows.iter().find(|r| r["dataId"] == data_id).unwrap_or_else(|| panic!("找不到 {data_id}：{rows:?}"));
    // S3：待補原因。
    assert!(row_for("D003")["pending"].as_array().unwrap().iter().any(|p| p == "沒有起日"), "{:?}", row_for("D003"));
    assert!(row_for("D004")["pending"].as_array().unwrap().iter().any(|p| p == "代號空著"), "{:?}", row_for("D004"));
    assert!(row_for("D005")["pending"].as_array().unwrap().iter().any(|p| p == "共用電號"), "{:?}", row_for("D005"));
    assert!(row_for("D006")["pending"].as_array().unwrap().iter().any(|p| p == "共用電號"), "{:?}", row_for("D006"));
    assert!(row_for("D007")["pending"].as_array().unwrap().iter().any(|p| p == "多位地主沒有比例"), "{:?}", row_for("D007"));
    assert!(row_for("D009")["pending"].as_array().unwrap().iter().any(|p| p == "沒有出租方"), "{:?}", row_for("D009"));
    // S5：D010 的子公司「查無這家子公司」對不到既有子公司，列進待補，但不擋案場本身建立。
    assert!(row_for("D010")["pending"].as_array().unwrap().iter().any(|p| p == "子公司對不到"), "{:?}", row_for("D010"));
    // S4：同名地主歧義，整列不寫。
    let d008 = row_for("D008");
    assert_eq!(d008["skipped"], true, "{d008:?}");
    assert!(d008["pending"].as_array().unwrap().iter().any(|p| p == "認不出是哪一筆"), "{d008:?}");
    // D002：覆蓋既有合約，更新動作。
    assert_eq!(row_for("D002")["contractAction"], "update", "{:?}", row_for("D002"));
    assert_eq!(row_for("D001")["contractAction"], "create", "{:?}", row_for("D001"));

    // S4：planHash 對不上就整批 409，不寫入。
    let mut form = reqwest::multipart::Form::new();
    form = form.part("file", reqwest::multipart::Part::bytes(bytes.clone()).file_name("core.xlsx").mime_str("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet").unwrap());
    form = form.text("dryRun", "0");
    form = form.text("planHash", "stale-hash-from-before");
    let (s, body) = TestApp::send(app.req(Some(&owner), Method::POST, &format!("{base}/imports/core-table")).multipart(form)).await;
    assert_eq!(s.as_u16(), 409, "{body}");
    let after_stale_stations: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM tbl_energy_station WHERE organization_id = $1").bind(org).fetch_one(&app.core.pool).await.unwrap();
    assert_eq!(before_stations, after_stale_stations, "planHash 不符不該寫入");

    // S2：確認寫入（帶正確 planHash）。
    let mut form = reqwest::multipart::Form::new();
    form = form.part("file", reqwest::multipart::Part::bytes(bytes).file_name("core.xlsx").mime_str("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet").unwrap());
    form = form.text("dryRun", "0");
    form = form.text("planHash", plan_hash);
    let (s, applied) = TestApp::send(app.req(Some(&owner), Method::POST, &format!("{base}/imports/core-table")).multipart(form)).await;
    assert_eq!(s.as_u16(), 200, "{applied}");
    assert_eq!(applied["dryRun"], false);

    let after_stations: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM tbl_energy_station WHERE organization_id = $1").bind(org).fetch_one(&app.core.pool).await.unwrap();
    let after_contracts: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM tbl_energy_contract WHERE organization_id = $1").bind(org).fetch_one(&app.core.pool).await.unwrap();
    // 11 列真的寫（D008 整列不寫）；D002 覆蓋既有、不新增案場，其餘 10 列各新建一個案場。
    assert_eq!(after_stations, before_stations + 10, "10 個新案場（D008 跳過，D002 覆蓋既有）");
    // 合約：D003/D009 沒有起日或出租方不建、D008 整列不寫、D002 更新既有；其餘 8 列（D001/D004/D005/D006/D007/D010/D011/D012）新建。
    assert_eq!(after_contracts, before_contracts + 8, "8 筆新合約（D002 更新既有、D003/D008/D009 不建）");

    // D002 覆蓋後：名稱換了，但 billCodes／rentPayCode／stage／note 原樣帶回（commander 指出的陷阱）。
    let c2: (String, Vec<String>, Option<String>, String, Option<String>) = sqlx::query_as(
        "SELECT to_char(valid_from, 'YYYY-MM-DD'), bill_codes, rent_pay_code, stage, note FROM tbl_energy_contract WHERE id = $1",
    )
    .bind(contract2)
    .fetch_one(&app.core.pool)
    .await
    .unwrap();
    assert_eq!(c2.0, "2024-02-01", "valid_from 要被大表覆蓋");
    assert_eq!(c2.1, vec!["E-A".to_string()], "billCodes 不能被清空");
    assert_eq!(c2.2, Some("RP-1".to_string()), "rentPayCode 不能被清空");
    assert_eq!(c2.3, "operating");
    assert_eq!(c2.4, Some("原備註不能被清空".to_string()));
    let st2_name: String = sqlx::query_scalar("SELECT name FROM tbl_energy_station WHERE id = $1").bind(st2).fetch_one(&app.core.pool).await.unwrap();
    assert_eq!(st2_name, "假案場二（覆蓋既有）", "案場名稱要被大表覆蓋");

    // D001：收入比例 → R-B。
    let rb_code: Option<String> = sqlx::query_scalar("SELECT rent_calc_code FROM tbl_energy_contract WHERE organization_id = $1 AND contract_no = 'D001'")
        .bind(org)
        .fetch_one(&app.core.pool)
        .await
        .unwrap();
    assert_eq!(rb_code, Some("R-B".to_string()));

    // S5：D001 的 spv_payee_id 要對到既有子公司「測試子公司甲」。
    let d001_spv: Option<i64> = sqlx::query_scalar("SELECT spv_payee_id FROM tbl_energy_station WHERE organization_id = $1 AND project_code = '113R0A0001'")
        .bind(org)
        .fetch_one(&app.core.pool)
        .await
        .unwrap();
    assert_eq!(d001_spv, Some(subsidiary1), "公司／SPV 要對到既有子公司");

    // D008 整列真的沒被寫：組織裡還是只有先前建好的那兩個「地主重複」，沒有多出一個新案場。
    let d008_station: Option<i64> = sqlx::query_scalar("SELECT id FROM tbl_energy_station WHERE organization_id = $1 AND name LIKE '%同名地主歧義%'")
        .bind(org)
        .fetch_optional(&app.core.pool)
        .await
        .unwrap();
    assert!(d008_station.is_none(), "認不出是哪一筆的列不該寫入");

    // 卡 20261209-0450：主電號只補空值、且電號表能唯一對應時才補；既有主電號（含人工設定）不動。
    let applied_rows = applied["rows"].as_array().unwrap();
    let mm = |data_id: &str| applied_rows.iter().find(|r| r["dataId"] == data_id).map(|r| r["mainMeter"].clone()).unwrap_or(Value::Null);
    assert_eq!(mm("D001"), "filled", "{applied}");
    assert_eq!(mm("D002"), "kept", "既有主電號不覆蓋");
    assert_ne!(mm("D005"), "filled", "共用電號不補");
    assert_ne!(mm("D006"), "filled", "共用電號不補");
    let filled: Vec<(i64, Option<String>, i64, Option<String>)> = sqlx::query_as(
        "SELECT s.id, s.customer_number, (SELECT COUNT(DISTINCT m.customer_number_key) FROM tbl_energy_station_meter m WHERE m.station_id = s.id AND m.deleted_at IS NULL),
                (SELECT MIN(m.customer_number) FROM tbl_energy_station_meter m WHERE m.station_id = s.id AND m.deleted_at IS NULL)
           FROM tbl_energy_station s WHERE s.organization_id = $1 AND s.deleted_at IS NULL AND s.customer_number IS NOT NULL AND s.id <> $2",
    )
    .bind(org)
    .bind(st2)
    .fetch_all(&app.core.pool)
    .await
    .unwrap();
    assert!(!filled.is_empty());
    for (id, main, n, only) in &filled {
        assert_eq!((*n, main.clone()), (1, only.clone()), "案場 {id} 補的主電號要等於電號表唯一一筆");
    }
    assert_eq!(applied["summary"]["mainMeter"]["filled"].as_i64().unwrap(), filled.len() as i64, "{applied}");
    let st2_main: Option<String> = sqlx::query_scalar("SELECT customer_number FROM tbl_energy_station WHERE id = $1").bind(st2).fetch_one(&app.core.pool).await.unwrap();
    assert_eq!(st2_main.as_deref(), Some("existing-ignore-002"));
    // 人工改過的主電號：重匯不能被蓋回去。
    let d001_station = filled[0].0;
    app.exec_sql(&format!("UPDATE tbl_energy_station SET customer_number = 'MANUAL-0001' WHERE id = {d001_station}")).await;

    // 重新預覽一次（資料已經寫入過）：這次大部分列都該是 unchanged；拿新的 planHash 確認寫入也還是 200。
    let mut form = reqwest::multipart::Form::new();
    let bytes2 = fs::read(format!("{fixtures}/core-table-import-fake.xlsx")).unwrap();
    form = form.part("file", reqwest::multipart::Part::bytes(bytes2.clone()).file_name("core.xlsx").mime_str("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet").unwrap());
    form = form.text("dryRun", "1");
    let (s, preview2) = TestApp::send(app.req(Some(&owner), Method::POST, &format!("{base}/imports/core-table")).multipart(form)).await;
    assert_eq!(s.as_u16(), 200, "{preview2}");
    assert_eq!(preview2["summary"]["stations"]["unchanged"], 11, "{preview2}");
    // S6：不選第二個檔，結果要跟現在一模一樣——回應裡不該出現 assetFile 這個鍵。
    assert!(preview2["summary"].get("assetFile").is_none(), "沒選第二個檔不該多出 assetFile 鍵：{preview2}");

    let mut form = reqwest::multipart::Form::new();
    form = form.part("file", reqwest::multipart::Part::bytes(bytes2).file_name("core.xlsx").mime_str("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet").unwrap());
    form = form.text("dryRun", "0");
    form = form.text("planHash", preview2["planHash"].as_str().unwrap().to_string());
    let (s, _) = TestApp::send(app.req(Some(&owner), Method::POST, &format!("{base}/imports/core-table")).multipart(form)).await;
    assert_eq!(s.as_u16(), 200, "照新預覽的 planHash 確認寫入，資料沒再變過，應該通過");
    assert!(preview2["rows"].as_array().unwrap().iter().all(|r| r["mainMeter"] != "filled"), "重匯不再補任何主電號：{preview2}");
    let manual: Option<String> = sqlx::query_scalar("SELECT customer_number FROM tbl_energy_station WHERE id = $1").bind(d001_station).fetch_one(&app.core.pool).await.unwrap();
    assert_eq!(manual.as_deref(), Some("MANUAL-0001"), "重匯保留人工設定的主電號");

    // S6：這次選了第二個檔「資產管理清單」，用 project_code 補 region／capacity_kw。
    let bytes3 = fs::read(format!("{fixtures}/core-table-import-fake.xlsx")).unwrap();
    let asset_bytes = fs::read(format!("{fixtures}/core-table-asset-fake.xlsx")).expect("先跑 evidence/gen-asset-fixture.py 產生 tests/fixtures");
    let mut form = reqwest::multipart::Form::new();
    form = form.part("file", reqwest::multipart::Part::bytes(bytes3.clone()).file_name("core.xlsx").mime_str("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet").unwrap());
    form = form.part("assetFile", reqwest::multipart::Part::bytes(asset_bytes.clone()).file_name("asset.xlsx").mime_str("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet").unwrap());
    form = form.text("dryRun", "1");
    let (s, preview3) = TestApp::send(app.req(Some(&owner), Method::POST, &format!("{base}/imports/core-table")).multipart(form)).await;
    assert_eq!(s.as_u16(), 200, "{preview3}");
    assert!(preview3["summary"]["assetFile"]["rows"].as_i64().unwrap() >= 1, "{preview3}");
    let rows3 = preview3["rows"].as_array().unwrap();
    let row3_for = |data_id: &str| rows3.iter().find(|r| r["dataId"] == data_id).unwrap_or_else(|| panic!("找不到 {data_id}：{rows3:?}"));
    // D001：對得到的資產列，region／capacityKw 都進差異。
    assert!(row3_for("D001")["stationChanges"].get("region").is_some(), "{:?}", row3_for("D001"));
    assert!(row3_for("D001")["stationChanges"].get("capacityKw").is_some(), "{:?}", row3_for("D001"));
    // D003：容量「不是數字」，列進待補，不覆蓋。
    assert!(row3_for("D003")["pending"].as_array().unwrap().iter().any(|p| p == "容量不是數字"), "{:?}", row3_for("D003"));
    assert!(row3_for("D003")["stationChanges"].get("capacityKw").is_none(), "{:?}", row3_for("D003"));

    let mut form = reqwest::multipart::Form::new();
    form = form.part("file", reqwest::multipart::Part::bytes(bytes3).file_name("core.xlsx").mime_str("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet").unwrap());
    form = form.part("assetFile", reqwest::multipart::Part::bytes(asset_bytes).file_name("asset.xlsx").mime_str("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet").unwrap());
    form = form.text("dryRun", "0");
    form = form.text("planHash", preview3["planHash"].as_str().unwrap().to_string());
    let (s, applied3) = TestApp::send(app.req(Some(&owner), Method::POST, &format!("{base}/imports/core-table")).multipart(form)).await;
    assert_eq!(s.as_u16(), 200, "{applied3}");

    let (region1, cap1): (Option<String>, Option<Decimal>) =
        sqlx::query_as("SELECT region, capacity_kw FROM tbl_energy_station WHERE organization_id = $1 AND project_code = '113R0A0001'")
            .bind(org)
            .fetch_one(&app.core.pool)
            .await
            .unwrap();
    assert_eq!(region1.as_deref(), Some("測試區域A"));
    assert_eq!(cap1, Some(Decimal::new(5005, 1)));

    // D002：資產清單這一列的 region 是空格，不覆蓋（既有值維持原樣，這裡是 None）；capacity 照樣覆蓋。
    let (region2, cap2): (Option<String>, Option<Decimal>) =
        sqlx::query_as("SELECT region, capacity_kw FROM tbl_energy_station WHERE id = $1").bind(st2).fetch_one(&app.core.pool).await.unwrap();
    assert_eq!(region2, None, "空格不該覆蓋 region");
    assert_eq!(cap2, Some(Decimal::new(300, 0)));

    // D003：容量不是數字，不覆蓋，capacity_kw 還是空的。
    let cap3: Option<Decimal> = sqlx::query_scalar("SELECT capacity_kw FROM tbl_energy_station WHERE organization_id = $1 AND project_code = '113R0A0003'")
        .bind(org)
        .fetch_one(&app.core.pool)
        .await
        .unwrap();
    assert_eq!(cap3, None, "容量不是數字不該覆蓋");
}

/// 來源：masterDataOverview.test.ts「landownerOverview 呼叫得到（這條就是在擋 ReferenceError 型的 500）」
/// 來源：masterDataOverview.test.ts「案場上帶得出「適用哪版流程 / 哪版策略」（陷阱 #27：兩張表的鍵不一樣）」
/// 來源：masterDataOverview.test.ts「stationOverview 兩條軸都有東西，且標得出「現在生效的是哪一段」」
/// 來源：masterDataOverview.test.ts「沒有綁定的案場：兩條軸都空（這是誠實，不是壞掉）」
/// 來源：masterDataOverview.test.ts「跨組織拿案場是 403（不是 404 —— 404 會洩漏「這個 id 存在」）」
/// 來源：masterDataOverview.test.ts「別種 subject 的流程不會混進 inFlight（subjectId 的 id 空間會撞）」
#[actix_web::test]
async fn overview_pages() {
    let app = TestApp::new().await;
    let (owner, org) = app.energy_org("c7b-org").await;
    let lo = app.landowner(org, "林地主").await;
    let station = app.station(org, lo, "07-0001", "嘉義六腳一號").await;
    let bare = app.station(org, lo, "08-0001", "台南七股一號").await;
    let def: i64 = sqlx::query_scalar(
        "INSERT INTO tbl_energy_workflow_definition (organization_id, key, version, name, subject_type, status, published_at)
         VALUES ($1, 'bill-approval', 3, '電費單審批', 'energyBill', 'published', now()) RETURNING id",
    )
    .bind(org)
    .fetch_one(&app.core.pool)
    .await
    .unwrap();
    let strat = app.strategy(org, "revenue-share", "revenueShare", json!({ "sharePercent": 10 }), "售電分潤 10%").await;
    // 流程綁定比電號（不填 station_id），策略綁定比 station_id。
    app.wf_binding(org, Some("07-0001"), None, None, def, "2000-01-01", None).await;
    app.strategy_binding(org, station, strat, "2000-01-01", None).await;
    app.strategy_binding(org, station, strat, "1990-01-01", Some("2000-01-01")).await;
    let ctx = app.ctx(&owner, org).await;
    let mut tx = app.core.pool.begin().await.unwrap();
    let o = landowner_overview(&mut tx, &ctx, lo, 3).await.unwrap();
    assert_eq!(o["id"], lo);
    assert_eq!(o["stations"].as_array().unwrap().len(), 2);
    assert!(o["inFlight"].is_array() && o["stuckDays"].is_number());
    let by = |id: i64| o["stations"].as_array().unwrap().iter().find(|s| s["id"] == id).unwrap().clone();
    let bound = by(station);
    assert_eq!((bound["workflow"]["name"].clone(), bound["workflow"]["version"].clone()), (json!("電費單審批"), json!(3)));
    assert_eq!(bound["strategy"]["name"], "售電分潤 10%");
    assert!(by(bare)["workflow"].is_null() && by(bare)["strategy"].is_null());

    let s = station_overview(&mut tx, &ctx, station).await.unwrap();
    assert_eq!(s["workflowAxis"].as_array().unwrap().len(), 1);
    assert_eq!((s["workflowAxis"][0]["name"].clone(), s["workflowAxis"][0]["active"].clone()), (json!("電費單審批"), json!(true)));
    let axis = s["strategyAxis"].as_array().unwrap();
    assert_eq!(axis.len(), 2);
    let actives: Vec<&Value> = axis.iter().filter(|a| a["active"] == true).collect();
    assert_eq!(actives.len(), 1);
    assert!(actives[0]["validTo"].is_null());
    assert!(axis[0]["validFrom"].as_str() < axis[1]["validFrom"].as_str(), "由舊到新");
    let b = station_overview(&mut tx, &ctx, bare).await.unwrap();
    assert!(b["workflowAxis"].as_array().unwrap().is_empty() && b["strategyAxis"].as_array().unwrap().is_empty());
    drop(tx);

    let (other_owner, other_org) = app.energy_org("c7b-other").await;
    let v = expect_status!(app.get(&other_owner, &app.e(other_org, &format!("/stations/{station}/overview"))).await, 403);
    assert_eq!(v["code"], "station_not_in_org");

    // 保證金那條流程用同一個 id 字串當 subjectId —— 不可混進「現在正在發生」。
    let bill = app.bill(org, Some(station), "2026-01-01", "2026-02-28", Some("50000.00"), None).await;
    app.exec_sql(&format!(
        "INSERT INTO tbl_energy_workflow_execution (organization_id, definition_id, subject_type, subject_id, station_key, started_at, status, current_node_key, business_date)
         VALUES ({org}, {def}, 'energyInstallment', '{bill}', '07-0001', now(), 'running', 'finance-release', '2026-03-01')"
    ))
    .await;
    let mut tx = app.core.pool.begin().await.unwrap();
    let o = landowner_overview(&mut tx, &ctx, lo, 3).await.unwrap();
    assert!(o["inFlight"].as_array().unwrap().is_empty());
    let v = expect_status!(app.get(&owner, &app.e(org, &format!("/landowners/{lo}/overview"))).await, 200);
    assert_eq!(v["id"], lo);
}

/// 卡 20261124-2316：案場／地主／合約各自獨立，沒有電號也能建檔，陌生電號人工繫結後下月自動對到。
/// S1：不帶電號／地主建案場，沒有電號案場建工作流綁定回 409。
/// S2：合約掛多位地主，依任一位地主篩都找得到，拿掉一位不影響另一位與案場。
/// S3：一次建案場、地主（一舊一新）、合約（`/onboard`），分配照填的比例逐筆寫。
/// S4：候選清單保留租約狀態，但沒有租約不阻擋電費單案場配對；
/// 繫結成功寫電號表、補主電號；下一期同電號 ingest 自動對到，不進待指認。
#[actix_web::test]
async fn masters_independent_unknown_meter() {
    let app = TestApp::new().await;
    let (owner, org) = app.energy_org("mim-org").await;
    let base = app.e(org, "");

    // 手動新增一律要電號（方案 A，例外旗標不再放行）；無電號的只剩既有舊案場，仍可稍後補地主。
    for body in [json!({"name":"未填電號"}), json!({"name":"未填原因", "noMeterException":true}),
                 json!({"name":"有原因也不行", "noMeterException":true, "noMeterReason":"來源文件僅有案場名稱"})] {
        let bad = expect_status!(app.post(&owner, &format!("{base}/stations"), body).await, 400);
        assert_eq!(bad["code"], "station_meter_required");
    }
    let s1_id = app.legacy_no_meter_station(org, "S1 無電號舊案場").await;
    let s1 = expect_status!(app.get(&owner, &format!("{base}/stations/{s1_id}/overview")).await, 200);
    assert!(s1["landownerId"].is_null(), "{s1}");
    let list = expect_status!(app.get(&owner, &format!("{base}/station-list")).await, 200);
    let row = list["items"].as_array().unwrap().iter().find(|r| r["id"] == s1_id).unwrap();
    assert_eq!(row["meterCount"], 0, "{row}");

    // 連帶：沒有電號的案場不能建工作流綁定（執行用主電號當 key）。
    app.install_def(&owner, org, &eo_domain::workflow_defs::default_bill_approval(), None).await;
    let opts = expect_status!(app.get(&owner, &format!("{base}/binding-options?kind=workflow")).await, 200);
    let bill_def = opts["items"].as_array().unwrap().iter().find(|o| o["key"] == "bill-approval").unwrap()["id"].as_i64().unwrap();
    let blocked_bind = expect_status!(
        app.post(
            &owner,
            &format!("{base}/stations/{s1_id}/bindings"),
            json!({ "kind": "workflow", "docType": "electricityBill", "versionId": bill_def, "validFrom": "2000-01-01" }),
        )
        .await,
        409
    );
    assert_eq!(blocked_bind["code"], "station_has_no_meter");

    // ── S2：合約掛多位地主 ──
    let lo1 = app.landowner(org, "地主甲").await;
    let lo2 = app.landowner(org, "地主乙").await;
    let s2_station = app.station(org, lo1, "99-s2-0001", "S2 案場").await;
    let created = expect_status!(
        app.post(
            &owner,
            &format!("{base}/contracts"),
            json!({ "contractNo": "CT-MIM-S2", "landownerIds": [lo1, lo2], "stationIds": [s2_station], "validFrom": "2026-01-01" }),
        )
        .await,
        200
    );
    let contract_id = created["id"].as_i64().unwrap();
    assert_eq!(created["landowners"].as_array().unwrap().len(), 2, "{created}");
    let by_lo2 = expect_status!(app.get(&owner, &format!("{base}/contracts?landownerId={lo2}")).await, 200);
    assert!(by_lo2["items"].as_array().unwrap().iter().any(|c| c["id"] == contract_id), "{by_lo2}");
    let updated = expect_status!(
        app.patch(
            &owner,
            &format!("{base}/contracts/{contract_id}"),
            json!({ "contractNo": "CT-MIM-S2", "landownerIds": [lo1], "stationIds": [s2_station], "validFrom": "2026-01-01" }),
        )
        .await,
        200
    );
    assert_eq!(updated["landowners"].as_array().unwrap().len(), 1, "{updated}");
    let still = expect_status!(app.get(&owner, &format!("{base}/stations/{s2_station}/overview")).await, 200);
    assert!(still["landownerId"].is_number(), "拿掉一位地主不影響案場：{still}");

    // ── S3：一次建案場、地主（一舊一新）、合約 ──
    // 一次建檔也一樣要電號：沒電號、帶例外旗標都 400。
    for station in [json!({ "name": "S3 沒電號" }), json!({ "name": "S3 例外", "noMeterException": true, "noMeterReason": "來源文件只列案場名稱" })] {
        let bad = expect_status!(
            app.post(&owner, &format!("{base}/onboard"), json!({ "station": station, "landowners": [], "contract": null })).await,
            400
        );
        assert_eq!(bad["code"], "station_meter_required");
    }
    let onboarded = expect_status!(
        app.post(
            &owner,
            &format!("{base}/onboard"),
            json!({
                "station": { "name": "S3 路竹三爺二期（示範）", "customerNumber": "NO-METER-S3" },
                "landowners": [ { "id": lo1, "ratio": 60 }, { "name": "S3 新地主", "ratio": 40 } ],
                "contract": { "contractNo": "CT-MIM-S3", "validFrom": "2026-01-01" },
            }),
        )
        .await,
        200
    );
    let s3_id = onboarded["id"].as_i64().unwrap();
    // 下面 S4 要走「舊案場沒有主電號 → 電費單繫結時補上」這條路：把它改回缺電號舊案場的樣子。
    app.exec_sql(&format!("DELETE FROM tbl_energy_station_meter WHERE station_id = {s3_id}")).await;
    app.exec_sql(&format!("UPDATE tbl_energy_station SET customer_number = NULL WHERE id = {s3_id}")).await;
    assert!(onboarded["landownerIds"].as_array().unwrap().len() == 2, "{onboarded}");
    assert!(onboarded["contractId"].as_i64().unwrap() > 0, "{onboarded}");
    let allocs = expect_status!(app.get(&owner, &format!("{base}/stations/{s3_id}/allocations")).await, 200);
    assert_eq!(allocs["items"].as_array().unwrap().len(), 2, "{allocs}");

    // S4：租約與電費分離；有無合約皆可配對，下一期沿用電號表。
    let no_contract_station = app.station(org, lo1, "99-s4-nc-0001", "S4 沒合約案場").await;
    let bill1 = app.bill(org, None, "2026-06-01", "2026-06-30", Some("1000"), None).await;
    app.exec_sql(&format!("UPDATE tbl_energy_bill SET customer_number_raw = '99-3217-2001' WHERE id = {bill1}")).await;

    let candidates = expect_status!(app.get(&owner, &format!("{base}/bills/{bill1}/match-candidates")).await, 200);
    let items = candidates["items"].as_array().unwrap();
    let nc = items.iter().find(|c| c["id"] == no_contract_station).unwrap();
    assert_eq!(nc["hasContract"], false, "{nc}");
    let s3c = items.iter().find(|c| c["id"] == s3_id).unwrap();
    assert_eq!(s3c["hasContract"], true, "{s3c}");

    let no_contract_bill = app.bill(org, None, "2026-06-01", "2026-06-30", Some("1000"), None).await;
    app.exec_sql(&format!("UPDATE tbl_energy_bill SET customer_number_raw = '99-no-contract-2001' WHERE id = {no_contract_bill}")).await;
    let without_lease = expect_status!(app.post(&owner, &format!("{base}/bills/{no_contract_bill}/match"), json!({ "stationId": no_contract_station })).await, 200);
    assert_eq!(without_lease["stationId"], no_contract_station);
    assert_eq!(without_lease["reviewStatus"], "pendingReview");

    let matched = expect_status!(app.post(&owner, &format!("{base}/bills/{bill1}/match"), json!({ "stationId": s3_id })).await, 200);
    assert_eq!(matched["reviewStatus"], "pendingReview", "{matched}");
    let meters = expect_status!(app.get(&owner, &format!("{base}/stations/{s3_id}/meters")).await, 200);
    assert_eq!(meters["items"].as_array().unwrap().len(), 1, "繫結成功要寫電號表：{meters}");
    let overview = expect_status!(app.get(&owner, &format!("{base}/stations/{s3_id}/overview")).await, 200);
    assert_eq!(overview["customerNumber"], "99-3217-2001", "要補主電號，「沒有電號」才會消失：{overview}");

    // 下一期同電號：ingest 自動對到這座案場與合約，不進待指認。
    let r = expect_status!(
        app.post(
            &owner,
            &format!("{base}/bills/ingest"),
            json!({ "ocrJson": { "bills": [{ "customerNumber": "99-3217-2001", "計費起": "2026/07/01", "計費訖": "2026/07/31", "totalAmount": 2000 }] } }),
        )
        .await,
        200
    );
    assert_eq!(r["matched"], 1, "{r}");
    let bill2 = r["billIds"][0].as_i64().unwrap();
    let bill2_detail = expect_status!(app.get(&owner, &format!("{base}/bills/{bill2}")).await, 200);
    assert_eq!(bill2_detail["stationId"], s3_id, "{bill2_detail}");
    assert_eq!(bill2_detail["reviewStatus"], "pendingReview", "{bill2_detail}");
}

/// 卡 20261125-2334：合約綁電費計算代號／租金算法代號／付款方式代號，存檔時依代號建工作流綁定；
/// 後補電號那一刻自動補上之前綁不到的流程；租金試算依代號核對 kind。
/// S1：三欄存讀、400（bad_bill_code／bad_rent_calc_code／bad_rent_pay_code）、三欄全空照存。
/// S2：四代號綁定結果（含 E-B／E-D 同線只建一條、E-C 裝共用電費審核）、重存全 alreadyBound、R-B 配 kind 422/200。
/// S3：沒有電號先回 noMeter，後補電號自動補綁且回應帶 workflowBindings；案場已有主電號不覆蓋。
#[actix_web::test]
async fn contract_codes_workflow_bind() {
    let app = TestApp::new().await;
    let (owner, org) = app.energy_org("ccwb-org").await;
    let base = app.e(org, "");
    expect_status!(app.post(&owner, &format!("{base}/setup/install-defaults"), json!({})).await, 200);

    let lo = app.landowner(org, "測試地主").await;
    let station = app.station(org, lo, "77-0001", "代號測試案場").await;

    // ── S1：三欄存讀、400、全空照存 ──
    let bad_bill = expect_status!(
        app.post(
            &owner,
            &format!("{base}/contracts"),
            json!({ "contractNo": "CT-CCWB-BAD1", "landownerIds": [lo], "stationIds": [station], "validFrom": "2026-01-01", "billCodes": ["E-Z"] }),
        )
        .await,
        400
    );
    assert_eq!(bad_bill["code"], "bad_bill_code", "{bad_bill}");

    let bad_rent_calc = expect_status!(
        app.post(
            &owner,
            &format!("{base}/contracts"),
            json!({ "contractNo": "CT-CCWB-BAD2", "landownerIds": [lo], "stationIds": [station], "validFrom": "2026-01-01", "rentCalcCode": "R-9" }),
        )
        .await,
        400
    );
    assert_eq!(bad_rent_calc["code"], "bad_rent_calc_code", "{bad_rent_calc}");

    let bad_rent_pay = expect_status!(
        app.post(
            &owner,
            &format!("{base}/contracts"),
            json!({ "contractNo": "CT-CCWB-BAD3", "landownerIds": [lo], "stationIds": [station], "validFrom": "2026-01-01", "rentPayCode": "RP-0" }),
        )
        .await,
        400
    );
    assert_eq!(bad_rent_pay["code"], "bad_rent_pay_code", "{bad_rent_pay}");

    let empty = expect_status!(
        app.post(
            &owner,
            &format!("{base}/contracts"),
            json!({ "contractNo": "CT-CCWB-EMPTY", "landownerIds": [lo], "stationIds": [station], "validFrom": "2026-01-01" }),
        )
        .await,
        200
    );
    assert_eq!(empty["billCodes"], json!([]), "{empty}");
    assert!(empty["rentCalcCode"].is_null(), "{empty}");
    assert!(empty["rentPayCode"].is_null(), "{empty}");
    let empty_id = empty["id"].as_i64().unwrap();
    let fetched = expect_status!(app.get(&owner, &format!("{base}/contracts/{empty_id}")).await, 200);
    assert_eq!(fetched["billCodes"], json!([]), "{fetched}");
    let listed = expect_status!(app.get(&owner, &format!("{base}/contracts")).await, 200);
    assert!(listed["items"].as_array().unwrap().iter().any(|c| c["id"] == empty_id), "{listed}");

    // ── S2：四代號綁定結果、E-C 裝共用電費審核、重存全 alreadyBound、R-B 配 kind 422/200 ──
    let created = expect_status!(
        app.post(
            &owner,
            &format!("{base}/contracts"),
            json!({
                "contractNo": "CT-CCWB-S2", "landownerIds": [lo], "stationIds": [station], "validFrom": "2026-01-01",
                "billCodes": ["E-A", "E-B", "E-C", "E-D"], "rentCalcCode": "R-B", "rentPayCode": "RP-1",
            }),
        )
        .await,
        200
    );
    let contract_id = created["id"].as_i64().unwrap();
    assert_eq!(created["billCodes"], json!(["E-A", "E-B", "E-C", "E-D"]), "{created}");
    assert_eq!(created["rentCalcCode"], "R-B", "{created}");
    assert_eq!(created["rentPayCode"], "RP-1", "{created}");
    let fetched2 = expect_status!(app.get(&owner, &format!("{base}/contracts/{contract_id}")).await, 200);
    assert_eq!(fetched2["billCodes"], json!(["E-A", "E-B", "E-C", "E-D"]), "{fetched2}");

    let bindings = created["workflowBindings"].as_array().unwrap();
    assert_eq!(bindings.len(), 4, "{created}");
    let find = |code: &str| bindings.iter().find(|b| b["code"] == code).unwrap().clone();
    assert_eq!(find("E-A")["result"], "created", "{created}");
    assert_eq!(find("E-A")["workflowKey"], "invoice-issue", "{created}");
    assert_eq!(find("E-B")["result"], "created", "{created}");
    assert_eq!(find("E-B")["workflowKey"], "utility-bill", "{created}");
    assert_eq!(find("E-C")["result"], "created", "{created}");
    assert_eq!(find("E-C")["workflowKey"], "invoice-issue", "{created}");
    assert_eq!(find("E-D")["result"], "alreadyBound", "E-B／E-D 同線只建一條：{created}");
    assert_eq!(find("E-D")["workflowKey"], "utility-bill", "{created}");

    // E-C 裝好共用電費審核。
    let tianneng: i64 = app
        .scalar_i64(&format!(
            "SELECT COUNT(*) FROM tbl_energy_workflow_definition WHERE organization_id = {org} AND key = 'retailer-bill-data-review' AND status = 'published' AND deleted_at IS NULL"
        ))
        .await;
    assert_eq!(tianneng, 1, "E-C 要裝好共用電費審核");
    let dept: i64 =
        app.scalar_i64(&format!("SELECT COUNT(*) FROM tbl_energy_department WHERE organization_id = {org} AND key = 'bill-reviewers'")).await;
    assert_eq!(dept, 1);

    let bindings_list = expect_status!(app.get(&owner, &format!("{base}/stations/{station}/bindings")).await, 200);
    assert_eq!(bindings_list["workflow"].as_array().unwrap().len(), 3, "E-B／E-D 同線只建一條：{bindings_list}");

    // 再存一次同一份合約：四個都 alreadyBound，不多建。
    let resaved = expect_status!(
        app.patch(
            &owner,
            &format!("{base}/contracts/{contract_id}"),
            json!({
                "contractNo": "CT-CCWB-S2", "landownerIds": [lo], "stationIds": [station], "validFrom": "2026-01-01",
                "billCodes": ["E-A", "E-B", "E-C", "E-D"], "rentCalcCode": "R-B", "rentPayCode": "RP-1",
            }),
        )
        .await,
        200
    );
    assert!(resaved["workflowBindings"].as_array().unwrap().iter().all(|b| b["result"] == "alreadyBound"), "{resaved}");
    let bindings_list2 = expect_status!(app.get(&owner, &format!("{base}/stations/{station}/bindings")).await, 200);
    assert_eq!(bindings_list2["workflow"].as_array().unwrap().len(), 3, "重存不多建：{bindings_list2}");

    // R-B 只准 revenueShare：fixedArea 回 422，revenueShare 回 200。
    let cycle_path = app.e(org, &format!("/contracts/{contract_id}/rent-cycle"));
    let fixed_plan = json!({
        "stationId": station, "anchor": "2026-07-01", "months": 3, "transfer": false,
        "kind": "fixedArea", "basis": "untaxed", "sharePercent": null, "area": "100",
        "unitPrice": "50", "unitPeriod": "month", "roundingPlaces": 2,
    });
    let mismatch = expect_status!(app.post(&owner, &cycle_path, fixed_plan).await, 422);
    assert_eq!(mismatch["code"], "rent_kind_mismatch", "{mismatch}");
    let share_plan = json!({
        "stationId": station, "anchor": "2026-07-01", "months": 3, "transfer": true,
        "kind": "revenueShare", "basis": "untaxed", "sharePercent": "10", "area": null,
        "unitPrice": null, "unitPeriod": "month", "roundingPlaces": 2,
    });
    expect_status!(app.post(&owner, &cycle_path, share_plan).await, 200);

    // ── S3：沒有電號先回 noMeter，後補電號自動補綁；案場已有主電號不覆蓋 ──
    // 手動新增不准沒電號（方案 A），這裡用既有缺電號舊案場。
    let no_meter_id = app.legacy_no_meter_station(org, "S3 無電號舊案場").await;
    let s3_contract = expect_status!(
        app.post(
            &owner,
            &format!("{base}/contracts"),
            json!({ "contractNo": "CT-CCWB-S3", "landownerIds": [lo], "stationIds": [no_meter_id], "validFrom": "2026-01-01", "billCodes": ["E-B"] }),
        )
        .await,
        200
    );
    let s3_bindings = s3_contract["workflowBindings"].as_array().unwrap();
    assert_eq!(s3_bindings.len(), 1, "{s3_contract}");
    assert_eq!(s3_bindings[0]["result"], "noMeter", "{s3_contract}");

    let meter_added = expect_status!(
        app.post(
            &owner,
            &format!("{base}/stations/{no_meter_id}/meters"),
            json!({ "customerNumber": "77-9001", "usage": "wholesale", "validFrom": "2026-01-01" }),
        )
        .await,
        200
    );
    let added_bindings = meter_added["workflowBindings"].as_array().unwrap();
    assert_eq!(added_bindings.len(), 1, "後補電號要自動補綁：{meter_added}");
    assert_eq!(added_bindings[0]["result"], "created", "{meter_added}");
    assert_eq!(added_bindings[0]["workflowKey"], "utility-bill", "{meter_added}");
    let overview = expect_status!(app.get(&owner, &format!("{base}/stations/{no_meter_id}/overview")).await, 200);
    assert_eq!(overview["customerNumber"], "77-9001", "{overview}");

    // 案場原本已有主電號時不覆蓋：對已有電號的案場再加一段新電號。
    let second_meter = expect_status!(
        app.post(
            &owner,
            &format!("{base}/stations/{station}/meters"),
            json!({ "customerNumber": "77-0002", "usage": "wholesale", "validFrom": "2026-06-01" }),
        )
        .await,
        200
    );
    assert!(
        second_meter["workflowBindings"].as_array().unwrap().iter().all(|b| b["result"] == "alreadyBound"),
        "這個案場的合約代號都已經綁過：{second_meter}"
    );
    let overview2 = expect_status!(app.get(&owner, &format!("{base}/stations/{station}/overview")).await, 200);
    assert_eq!(overview2["customerNumber"], "77-0001", "主電號已有值不覆蓋：{overview2}");
}

/// 卡 20261126-0210 S1：資源順序「合約→案場→地主」，地主可以後補。
/// 不帶 `landownerIds` 建合約回 200、`landowners: []`；之後 PATCH 補地主，清單出現該地主。
#[actix_web::test]
async fn contract_first_landowner_later() {
    let app = TestApp::new().await;
    let (owner, org) = app.energy_org("cfl-org").await;
    let base = app.e(org, "");
    let station = expect_status!(app.post(&owner, &format!("{base}/stations"), json!({ "name": "先建案場", "customerNumber":"99-9000-0010-00" })).await, 200);
    let station_id = station["id"].as_i64().unwrap();

    // 不帶 landownerIds／landownerId：200，landowners 是空清單。
    let created = expect_status!(
        app.post(
            &owner,
            &format!("{base}/contracts"),
            json!({ "contractNo": "CT-CFL-001", "stationIds": [station_id], "validFrom": "2026-01-01" }),
        )
        .await,
        200
    );
    let contract_id = created["id"].as_i64().unwrap();
    assert_eq!(created["landowners"], json!([]), "{created}");
    assert_eq!(created["landownerId"], Value::Null, "{created}");

    let listed = expect_status!(app.get(&owner, &format!("{base}/contracts/{contract_id}")).await, 200);
    assert_eq!(listed["landowners"], json!([]), "{listed}");

    // 之後編輯補上地主：清單顯示該地主。
    let lo = app.landowner(org, "後補地主").await;
    let updated = expect_status!(
        app.patch(
            &owner,
            &format!("{base}/contracts/{contract_id}"),
            json!({ "contractNo": "CT-CFL-001", "landownerIds": [lo], "stationIds": [station_id], "validFrom": "2026-01-01" }),
        )
        .await,
        200
    );
    let landowners = updated["landowners"].as_array().unwrap();
    assert_eq!(landowners.len(), 1, "{updated}");
    assert_eq!(landowners[0]["id"], lo, "{updated}");
}

/// 12/16 方案 A：手動新增案場一律必填唯一電號；沒有正式電號的自訂唯一英數代號。
/// - 空、空白、純符號、純中文、帶例外旗標 → 400 `station_meter_required`；
/// - `NO-METER-01` 可建，`no-meter-01`（正規化後相同）→ 409 `station_meter_duplicate`；
/// - 既有缺電號舊案場不追溯：照樣看得到、改得了其他欄位。
#[actix_web::test]
async fn manual_station_meter_required_plan_a() {
    let app = TestApp::new().await;
    let (owner, org) = app.energy_org("plan-a-org").await;
    let base = app.e(org, "");

    for body in [
        json!({ "name": "空" }),
        json!({ "name": "空字串", "customerNumber": "" }),
        json!({ "name": "空白", "customerNumber": "   " }),
        json!({ "name": "純符號", "customerNumber": "-- / --" }),
        json!({ "name": "純中文", "customerNumber": "無電號特殊案場" }),
        json!({ "name": "例外旗標", "noMeterException": true, "noMeterReason": "來源文件沒有電號" }),
    ] {
        let bad = expect_status!(app.post(&owner, &format!("{base}/stations"), body.clone()).await, 400);
        assert_eq!(bad["code"], "station_meter_required", "{body}");
    }
    let n: i64 = app.scalar_i64(&format!("SELECT COUNT(*) FROM tbl_energy_station WHERE organization_id = {org}")).await;
    assert_eq!(n, 0, "擋下的都不該寫進去");

    let created = expect_status!(app.post(&owner, &format!("{base}/stations"), json!({ "name": "特殊案場（示範）", "customerNumber": "NO-METER-01" })).await, 200);
    let id = created["id"].as_i64().unwrap();
    assert_eq!(created["customerNumber"], "NO-METER-01", "{created}");
    let meters = expect_status!(app.get(&owner, &format!("{base}/stations/{id}/meters")).await, 200);
    assert_eq!(meters["items"].as_array().unwrap().len(), 1, "自訂代號也要寫電號表，收件比對才找得到：{meters}");
    let data_flag: i64 = app.scalar_i64(&format!("SELECT COUNT(*) FROM tbl_energy_station WHERE id = {id} AND data ? 'noMeterException'")).await;
    assert_eq!(data_flag, 0, "不再寫無電號例外旗標");

    let dup = expect_status!(app.post(&owner, &format!("{base}/stations"), json!({ "name": "重複代號", "customerNumber": "no-meter-01" })).await, 409);
    assert_eq!(dup["code"], "station_meter_duplicate");
    // 帶了舊前端殘留的例外旗標也照電號規則走：有電號就建、重複就 409。
    let dup2 = expect_status!(app.post(&owner, &format!("{base}/stations"), json!({ "name": "重複代號二", "customerNumber": "No Meter 01", "noMeterException": true })).await, 409);
    assert_eq!(dup2["code"], "station_meter_duplicate");

    // 不追溯：既有缺電號舊案場照樣可看、可改其他欄位。
    let legacy = app.legacy_no_meter_station(org, "舊案場（示範）").await;
    let seen = expect_status!(app.get(&owner, &format!("{base}/stations/{legacy}/overview")).await, 200);
    assert!(seen["customerNumber"].is_null(), "{seen}");
    let edited = expect_status!(
        app.patch(&owner, &format!("{base}/stations/{legacy}"), json!({ "name": "舊案場（示範，改名）", "region": "南區", "enabled": true })).await,
        200
    );
    assert_eq!(edited["name"], "舊案場（示範，改名）", "{edited}");
    assert!(edited["customerNumber"].is_null(), "{edited}");
}

#[actix_web::test]
async fn finance_overview_receipts_serial_and_labels(){
    let Fx{app,org,station,owner,other_owner,..}=fixture().await;
    let base=app.e(org,"");
    let url=format!("{base}/receipt-register");
    let page=expect_status!(app.get(&owner,&format!("{base}/contracts?offset=1")).await,200);
    assert_eq!(page["items"],json!([]));
    app.exec_sql(&format!("UPDATE tbl_energy_station SET data=jsonb_set(data,'{{plantNo}}',to_jsonb('14011'::text)) WHERE id={station}")).await;
    let rows=expect_status!(app.get(&owner,&url).await,200);
    let rows=rows.as_array().unwrap();
    assert!(rows.iter().any(|r|r["id"]==station&&r["bills"][0]["received"].is_null()&&r["bills"][0]["id"].is_number()));
    assert!(rows.iter().any(|r|r["bills"]==json!([])));
    assert_ne!(app.get(&other_owner,&url).await.0,200);
    let sub=expect_status!(app.post(&owner,&format!("{base}/landowners"),json!({"name":"京承","partyType":"subsidiary","code":"JC"})).await,200);
    app.exec_sql(&format!("UPDATE tbl_energy_station SET project_code='105RJC0007' WHERE id={station}")).await;
    let changed=expect_status!(app.patch(&owner,&format!("{base}/stations/{station}"),json!({"name":"必翔1"})).await,200);
    assert_eq!(changed["projectCode"],"105RJC0007");
    let url=format!("{base}/stations");
    let body=|n:i32|json!({"name":format!("本地測試{n}"),"customerNumber":format!("NO-METER-0{n}"),"siteType":"ground","gridDate":"2026-10-01","spvPayeeId":sub["id"]});
    let (a,b)=tokio::join!(app.post(&owner,&url,body(1)),app.post(&owner,&url,body(2)));
    assert_eq!((a.0.as_u16(),b.0.as_u16()),(200,200),"{:?} {:?}",a.1,b.1);
    let mut codes=vec![a.1["projectCode"].clone(),b.1["projectCode"].clone()];
    codes.sort_by_key(|x|x.to_string());
    assert_eq!(codes,vec![json!("115LJC0008"),json!("115LJC0009")]);
    let mut dup=body(3);dup["serialNo"]=json!(8);expect_status!(app.post(&owner,&url,dup).await,409);
    app.exec_sql(&format!(r#"INSERT INTO tbl_energy_station_rent_rule(organization_id,station_id,status,rule,lease_evidence) VALUES ({org},{station},'pending','{{"calculationType":"fixed"}}','{{}}')"#)).await;
    let cat=format!("{base}/rule-catalogue");
    let list=expect_status!(app.get(&owner,&cat).await,200);
    let row=list.as_array().unwrap().iter().find(|r|r["sid"]==station).unwrap();
    assert_eq!(row["plant"],"14011");assert_eq!(row["project"],"105RJC0007");
    let label=format!("{cat}/label");let change=json!({"rows":[row],"name":"固定年租"});
    expect_status!(app.post(&owner,&label,change.clone()).await,200);
    expect_status!(app.post(&owner,&label,change).await,409);
    let after=expect_status!(app.get(&owner,&cat).await,200);
    assert!(after.as_array().unwrap().iter().any(|r|r["alias"]=="固定年租"&&r["version"]==1&&r["rule"]==row["rule"]));
}
