//! 卡 MPW84：行事曆資料流 `GET /calendar-feed`——隔離假資料（每個測試自建組織、全新測試庫）。
//! 驗：權限與異組織隔離、範圍上限、超過 500 筆不截斷、同日 12 件、跨月週、Q-50 預估與 25 日檢查分列、
//! 多來源部分到件、重寄作廢、繳費期限與無期限待確認、租金覆寫與缺日。

use crate::support::energy::date;
use crate::support::TestApp;
use eo_energy::workbench::calendar::{feed, Filters};
use serde_json::{json, Value};

const Q50: [u32; 12] = [25, 23, 23, 26, 23, 28, 26, 25, 24, 27, 18, 21];

async fn feed_of(app: &TestApp, owner: &crate::support::TestUser, org: i64, from: &str, to: &str, f: Filters) -> Value {
    let ctx = app.ctx(owner, org).await;
    let mut tx = app.core.pool.begin().await.unwrap();
    feed(&mut tx, &ctx, date(from), date(to), &f).await.unwrap()
}

/// 一張已校對的單＋收件批次的收信日（有效附件）。回 (bill, item)。
async fn received_bill(app: &TestApp, org: i64, sid: i64, doc: &str, start: &str, end: &str, received: &str) -> (i64, i64) {
    let bill = app.bill(org, Some(sid), start, end, None, None).await;
    app.exec_sql(&format!("UPDATE tbl_energy_bill SET doc_type='{doc}', customer_number_raw='11-22-3333-44-5' WHERE id={bill}")).await;
    let batch: i64 = sqlx::query_scalar("INSERT INTO tbl_energy_ingest_batch(organization_id,submitted_at,data) VALUES ($1,clock_timestamp(),$2) RETURNING id")
        .bind(org)
        .bind(json!({ "mailSources": [{ "messageId": format!("m-{bill}"), "receivedDate": received }] }))
        .fetch_one(&app.core.pool)
        .await
        .unwrap();
    let item = app.scalar_i64(&format!("INSERT INTO tbl_energy_ingest_item(organization_id,batch_id,bill_id,status) VALUES ({org},{batch},{bill},'extracted') RETURNING id")).await;
    (bill, item)
}

fn of_kind<'a>(v: &'a Value, kind: &str) -> Vec<&'a Value> {
    v["items"].as_array().unwrap().iter().filter(|i| i["kind"] == kind).collect()
}

/// Q-50：十二期次月到件 → 下一期次月 25 日（24.5 取整）、範圍 18～28；25 日檢查是另一筆正式事件。
#[actix_web::test]
async fn calendar_feed_q50_forecast_with_separate_25th_check() {
    let app = TestApp::new().await;
    let (owner, org) = app.energy_org("cal-q50").await;
    let lo = app.landowner(org, "Q50 出租方").await;
    let sid = app.station(org, lo, "Q50METER", "Q50 案場").await;
    for (i, d) in Q50.iter().enumerate() {
        let end = eo_domain::calendar_plan::add_period(date("2025-11-30"), i as u32).unwrap();
        let start = end.with_day0(0).unwrap();
        let recv = eo_domain::calendar_plan::clamp_day(
            if end.month() == 12 { end.year() + 1 } else { end.year() },
            if end.month() == 12 { 1 } else { end.month() + 1 },
            *d,
        );
        received_bill(&app, org, sid, "renewableSurplus", &start.to_string(), &end.to_string(), &recv.to_string()).await;
    }
    app.exec_sql(&format!("INSERT INTO tbl_energy_calendar_event(organization_id,station_id,event_date,kind,title,status,data) VALUES ({org},{sid},'2026-12-25','billExpected','預期收到電費單（Q50 案場）','pending','{{\"periodStart\":\"2026-11-01\",\"periodEnd\":\"2026-11-30\"}}')")).await;
    let v = feed_of(&app, &owner, org, "2026-12-01", "2026-12-31", Filters::default()).await;
    let fc = of_kind(&v, "billForecast");
    assert_eq!(fc.len(), 1, "{v}");
    assert_eq!(fc[0]["date"], "2026-12-25");
    assert_eq!(fc[0]["status"], "estimated");
    assert_eq!(fc[0]["dateType"], "estimated");
    assert_eq!(fc[0]["forecast"]["sampleCount"], 12);
    assert_eq!((fc[0]["forecast"]["dayLow"].as_u64(), fc[0]["forecast"]["dayHigh"].as_u64()), (Some(18), Some(28)));
    let basis = fc[0]["basis"].as_str().unwrap();
    assert!(basis.contains("次月約 24～25 日") && basis.contains("取整為 25 日") && basis.contains("18～28"), "{basis}");
    let check = of_kind(&v, "billExpected");
    assert_eq!(check.len(), 1, "25 日檢查是獨立事件");
    assert_eq!(check[0]["date"], "2026-12-25");
    assert!(check[0]["basis"].as_str().unwrap().contains("25 日"));
    // 預估只顯示：不寫事件表、不發通知。
    assert_eq!(app.scalar_i64(&format!("SELECT count(*) FROM tbl_energy_calendar_event WHERE organization_id={org} AND kind='billForecast'")).await, 0);
    assert_eq!(app.scalar_i64(&format!("SELECT count(*) FROM tbl_energy_notification WHERE organization_id={org}")).await, 0);
    assert_eq!(v["stats"]["estimated"], 1);
    assert_eq!(v["stats"]["total"], v["items"].as_array().unwrap().len());
    // 11 月那期已收：實收事件依收信日、帶下一步與原單。
    let nov = feed_of(&app, &owner, org, "2026-11-01", "2026-11-30", Filters::default()).await;
    let got = of_kind(&nov, "billReceived");
    assert_eq!(got.len(), 1);
    assert_eq!(got[0]["date"], "2026-11-21");
    assert_eq!(got[0]["dateType"], "actual");
    assert_eq!(got[0]["source"]["type"], "energyBill");
    assert_eq!(got[0]["nextStep"]["key"], "approve", "已校對未審核 → 平台資料審核");
}

use chrono::Datelike;

/// 多來源部分到件：只有收到的那一種的預估被實收取代；重寄作廢後預估回來。
#[actix_web::test]
async fn calendar_feed_partial_sources_and_void_resend() {
    let app = TestApp::new().await;
    let (owner, org) = app.energy_org("cal-partial").await;
    let lo = app.landowner(org, "部分到件出租方").await;
    let sid = app.station(org, lo, "PARTMETER", "部分到件案場").await;
    for (s, e, r) in [("2026-07-01", "2026-07-31", "2026-08-20"), ("2026-08-01", "2026-08-31", "2026-09-20"), ("2026-09-01", "2026-09-30", "2026-10-20")] {
        received_bill(&app, org, sid, "renewableSurplus", s, e, r).await;
        received_bill(&app, org, sid, "retailerSale", s, e, &r.replace("-20", "-12")).await;
    }
    let v = feed_of(&app, &owner, org, "2026-11-01", "2026-11-30", Filters::default()).await;
    assert_eq!(of_kind(&v, "billForecast").len(), 2, "兩種來源各一筆預估：{v}");
    // 台電那份十月期到了，售電業還沒到。
    let (_bill, item) = received_bill(&app, org, sid, "renewableSurplus", "2026-10-01", "2026-10-31", "2026-11-18").await;
    let v = feed_of(&app, &owner, org, "2026-11-01", "2026-11-30", Filters::default()).await;
    let fc = of_kind(&v, "billForecast");
    assert_eq!(fc.len(), 1, "{v}");
    assert_eq!(fc[0]["docType"], "retailerSale");
    assert_eq!(fc[0]["date"], "2026-11-12");
    assert_eq!(of_kind(&v, "billReceived").len(), 1);
    // 重寄作廢（附件 discarded）：那張不算收到，預估回來，實收消失。
    app.exec_sql(&format!("UPDATE tbl_energy_ingest_item SET status='discarded' WHERE id={item}")).await;
    let v = feed_of(&app, &owner, org, "2026-11-01", "2026-11-30", Filters::default()).await;
    assert_eq!(of_kind(&v, "billForecast").len(), 2);
    assert_eq!(of_kind(&v, "billReceived").len(), 0);
    // 篩種類：統計與項目一致。
    let only = feed_of(&app, &owner, org, "2026-11-01", "2026-11-30", Filters::parse(None, None, Some("billForecast"), None)).await;
    assert_eq!(only["stats"]["total"], 2);
}

/// 權限：檢視角色可讀、無角色與異組織 403；範圍必填、最多 400 天。
#[actix_web::test]
async fn calendar_feed_permissions_org_isolation_and_range() {
    let app = TestApp::new().await;
    let (owner, org) = app.energy_org("cal-perm-a").await;
    let (other, org_b) = app.energy_org("cal-perm-b").await;
    let lo = app.landowner(org, "權限出租方").await;
    let sid = app.station(org, lo, "PERMMETER", "權限案場").await;
    app.exec_sql(&format!("INSERT INTO tbl_energy_calendar_event(organization_id,station_id,event_date,kind,title,status) VALUES ({org},{sid},'2026-12-10','manual','A 組織事件','pending')")).await;
    let path = app.e(org, "/calendar-feed?from=2026-12-01&to=2026-12-31");
    let v = expect_status!(app.get(&owner, &path).await, 200);
    assert_eq!(v["items"].as_array().unwrap().len(), 1);
    assert_eq!(v["items"][0]["source"]["type"], "energyStation");
    let viewer = app.member(org, "行事曆檢視者", Some("energy:viewer")).await;
    let v = expect_status!(app.get(&viewer, &path).await, 200);
    assert_eq!(v["items"][0]["title"], "A 組織事件");
    let plain = app.member(org, "沒角色成員", None).await;
    expect_status!(app.get(&plain, &path).await, 403);
    expect_status!(app.get(&other, &path).await, 403);
    let b = expect_status!(app.get(&other, &app.e(org_b, "/calendar-feed?from=2026-12-01&to=2026-12-31")).await, 200);
    assert_eq!(b["items"].as_array().unwrap().len(), 0, "B 組織看不到 A 的事件");
    expect_status!(app.get(&owner, &app.e(org, "/calendar-feed")).await, 400);
    expect_status!(app.get(&owner, &app.e(org, "/calendar-feed?from=2026-01-01&to=2027-03-01")).await, 400);
    expect_status!(app.get(&owner, &app.e(org, "/calendar-feed?from=2026-12-31&to=2026-12-01")).await, 400);
    // 既有 API 的使用者照舊：舊行事曆端點仍可用。
    let old = expect_status!(app.get(&viewer, &app.e(org, "/calendar-events?from=2026-12-01&to=2026-12-31")).await, 200);
    assert_eq!(old["items"].as_array().unwrap().len(), 1);
}

/// 超過 500 筆不截斷、同日 12 件全回、跨月週、篩案場與公司。
#[actix_web::test]
async fn calendar_feed_over_500_same_day_12_and_cross_month_week() {
    let app = TestApp::new().await;
    let (owner, org) = app.energy_org("cal-volume").await;
    let lo = app.landowner(org, "大量出租方").await;
    let company = app.landowner(org, "合成子公司甲").await;
    let sid = app.station(org, lo, "VOLMETER", "大量案場").await;
    let sid2 = app.station(org, lo, "VOLMETER2", "另一案場").await;
    app.exec_sql(&format!("UPDATE tbl_energy_station SET spv_payee_id={company} WHERE id={sid}")).await;
    app.exec_sql(&format!("INSERT INTO tbl_energy_calendar_event(organization_id,station_id,event_date,kind,title,status) SELECT {org},{sid},DATE '2026-12-01' + (g % 31),'manual','大量事件 '||g,'pending' FROM generate_series(1,600) g")).await;
    app.exec_sql(&format!("INSERT INTO tbl_energy_calendar_event(organization_id,station_id,event_date,kind,title,status) SELECT {org},{sid2},DATE '2027-01-02','manual','同日事件 '||g,'pending' FROM generate_series(1,12) g")).await;
    app.exec_sql(&format!("INSERT INTO tbl_energy_calendar_event(organization_id,station_id,event_date,kind,title,status) VALUES ({org},{sid2},'2026-12-30','manual','跨月週事件','done')")).await;
    let v = feed_of(&app, &owner, org, "2026-12-01", "2027-01-31", Filters::default()).await;
    assert_eq!(v["items"].as_array().unwrap().len(), 613, "不截 500");
    assert_eq!(v["stats"]["total"], 613);
    assert_eq!(v["stats"]["pending"], 612);
    assert_eq!(v["stats"]["done"], 1);
    let same_day = v["items"].as_array().unwrap().iter().filter(|i| i["date"] == "2027-01-02").count();
    assert_eq!(same_day, 12);
    let old = expect_status!(app.get(&owner, &app.e(org, "/calendar-events?from=2026-12-01&to=2027-01-31")).await, 200);
    assert_eq!(old["items"].as_array().unwrap().len(), 613, "舊端點給範圍時也不截 500");
    // 跨月週（週一 12/28～週日 1/3）。
    let w = feed_of(&app, &owner, org, "2026-12-28", "2027-01-03", Filters::parse(Some(&sid2.to_string()), None, None, None)).await;
    let dates: Vec<&str> = w["items"].as_array().unwrap().iter().map(|i| i["date"].as_str().unwrap()).collect();
    assert_eq!(dates.len(), 13);
    assert!(dates.contains(&"2026-12-30") && dates.contains(&"2027-01-02"));
    // 篩公司：只剩掛在合成子公司甲的案場。
    let c = feed_of(&app, &owner, org, "2026-12-01", "2027-01-31", Filters::parse(None, Some(&company.to_string()), None, None)).await;
    assert_eq!(c["stats"]["total"], 600);
    assert!(c["options"]["companies"].as_array().unwrap().iter().any(|x| x["name"] == "合成子公司甲"));
    // 篩狀態。
    let d = feed_of(&app, &owner, org, "2026-12-01", "2027-01-31", Filters::parse(None, None, None, Some("done"))).await;
    assert_eq!(d["stats"]["total"], 1);
}

/// 付款類：繳費期限只依 dueDate；沒有期限進待確認、不推定逾期；開票類已審核 → 開票。
#[actix_web::test]
async fn calendar_feed_due_date_and_pending_confirm_and_invoice_branch() {
    let app = TestApp::new().await;
    let (owner, org) = app.energy_org("cal-next").await;
    let lo = app.landowner(org, "下一步出租方").await;
    let sid = app.station(org, lo, "NEXTMETER", "下一步案場").await;
    let (pay, _) = received_bill(&app, org, sid, "consumptionDevice", "2026-11-01", "2026-11-30", "2026-12-05").await;
    app.exec_sql(&format!("UPDATE tbl_energy_bill SET due_date='2026-12-18', approval_state='approved' WHERE id={pay}")).await;
    let (nodue, _) = received_bill(&app, org, sid, "renewableNoSurplus", "2026-11-01", "2026-11-30", "2026-12-06").await;
    app.exec_sql(&format!("UPDATE tbl_energy_bill SET approval_state='approved' WHERE id={nodue}")).await;
    let (inv, _) = received_bill(&app, org, sid, "retailerSale", "2026-11-01", "2026-11-30", "2026-12-07").await;
    app.exec_sql(&format!("UPDATE tbl_energy_bill SET approval_state='approved' WHERE id={inv}")).await;
    let v = feed_of(&app, &owner, org, "2026-12-01", "2026-12-31", Filters::default()).await;
    let due = of_kind(&v, "billPaymentDue");
    assert_eq!(due.len(), 1, "只有寫了 dueDate 的單有繳費期限：{v}");
    assert_eq!(due[0]["date"], "2026-12-18");
    assert_eq!(due[0]["basis"], "電費單上的繳費期限（dueDate）");
    let pend: Vec<&Value> = v["pendingConfirm"].as_array().unwrap().iter().filter(|p| p["billId"] == nodue).collect();
    assert_eq!(pend.len(), 1);
    assert!(pend[0]["reason"].as_str().unwrap().contains("不推定逾期"));
    let recv = of_kind(&v, "billReceived");
    let step = |id: i64| recv.iter().find(|r| r["billId"] == id).unwrap()["nextStep"]["key"].clone();
    assert_eq!(step(pay), "pay");
    assert_eq!(step(inv), "invoice", "符合開票條件才列開票");
    // 沒收信日（手動上傳）：不用上傳日代替，進待確認。
    let manual = app.bill(org, Some(sid), "2026-10-01", "2026-10-31", None, None).await;
    let v = feed_of(&app, &owner, org, "2026-10-01", "2026-12-31", Filters::default()).await;
    assert!(v["items"].as_array().unwrap().iter().all(|i| i["billId"] != manual));
    assert!(v["pendingConfirm"].as_array().unwrap().iter().any(|p| p["billId"] == manual && p["reason"].as_str().unwrap().contains("沒有收信日")));
}

/// 租金：缺付款日進待確認；案場設定、草稿依優先序覆寫；已存草稿由正式事件顯示，不重複；不建通知。
#[actix_web::test]
async fn calendar_feed_rent_override_priority_and_missing_date() {
    let app = TestApp::new().await;
    // 測試時鐘預設 2026-11-04；期間 11 月結束後才需要付款日。先撥鐘再登入（避免工作階段過期）。
    {
        use chrono::TimeZone;
        app.clock.set(chrono::Utc.with_ymd_and_hms(2026, 12, 2, 2, 0, 0).unwrap());
    }
    let (admin, org) = app.energy_org("cal-rent").await;
    let owner = app.landowner(org, "租金出租方").await;
    let sid = app.station(org, owner, "RENTMETER", "租金案場").await;
    let rule = json!({"status":"confirmed","validFrom":"2026-11-01","cycleAnchor":"2026-11-01","cycleMonths":1,"calculationType":"fixed","fixedAmount":"8000","fixedUnit":"month","taxPercent":"0","rounding":"total","payee":"租金出租方","ruleSource":"test","leaseEvidence":{"status":"missing","attachmentIds":[]}});
    expect_status!(app.post(&admin, &app.e(org, &format!("/stations/{sid}/rent-rules")), rule).await, 200);
    let check = app.e(org, "/reminders/run-check");
    expect_status!(app.post(&admin, &check, json!({"asOf":"2026-12-01"})).await, 200);
    let rent_rows = |v: &Value| v["items"].as_array().unwrap().iter().filter(|i| i["kind"].as_str().unwrap().starts_with("rentPayment")).cloned().collect::<Vec<_>>();
    let v = feed_of(&app, &admin, org, "2026-11-01", "2027-01-31", Filters::default()).await;
    assert!(rent_rows(&v).is_empty(), "缺付款日不出日期：{v}");
    assert!(v["pendingConfirm"].as_array().unwrap().iter().any(|p| p["kind"] == "rentPaymentPlanned" && p["reason"].as_str().unwrap().contains("缺付款日")));
    // 案場 EF 預設付款日。
    app.exec_sql(&format!("UPDATE tbl_energy_station SET data=jsonb_set(data,'{{easyflowDefaults}}','{{\"paymentDate\":\"2026-12-20\"}}'::jsonb) WHERE id={sid}")).await;
    let v = feed_of(&app, &admin, org, "2026-11-01", "2027-01-31", Filters::default()).await;
    let r = rent_rows(&v);
    assert_eq!(r.len(), 1, "{v}");
    assert_eq!((r[0]["date"].as_str(), r[0]["paymentDateSource"].as_str(), r[0]["trial"].as_bool()), (Some("2026-12-20"), Some("stationDefault"), Some(false)));
    // 本期草稿覆寫。
    let rule_id = app.scalar_i64(&format!("SELECT id FROM tbl_energy_station_rent_rule WHERE station_id={sid}")).await;
    app.exec_sql(&format!("UPDATE tbl_energy_station SET data=data || jsonb_build_object('rentApplications', jsonb_build_array(jsonb_build_object('ruleId',{rule_id},'periodStart','2026-11-01','periodEnd','2026-11-30','fields',jsonb_build_object('paymentDate','2026-12-22')))) WHERE id={sid}")).await;
    let v = feed_of(&app, &admin, org, "2026-11-01", "2027-01-31", Filters::default()).await;
    let r = rent_rows(&v);
    assert_eq!(r.len(), 1);
    assert_eq!((r[0]["date"].as_str(), r[0]["paymentDateSource"].as_str()), (Some("2026-12-22"), Some("draft")));
    // 跑檢查後草稿日期有正式事件，行事曆只留一筆（正式事件）。
    expect_status!(app.post(&admin, &check, json!({"asOf":"2026-12-02"})).await, 200);
    let v = feed_of(&app, &admin, org, "2026-11-01", "2027-01-31", Filters::default()).await;
    let r = rent_rows(&v);
    assert_eq!(r.len(), 1, "{v}");
    assert_eq!(r[0]["kind"], "rentPaymentDue");
    assert_eq!(app.scalar_i64(&format!("SELECT count(*) FROM tbl_energy_calendar_event WHERE organization_id={org} AND kind='rentPaymentPlanned'")).await, 0);
}

/// 天能：沿用開票申請的預計收款日（主單首次收信日＋1 個月），綠青／綠順（049／050）月底例外；與開票步驟分列。
#[actix_web::test]
async fn calendar_feed_tianneng_receipt_date_and_company_exception() {
    let app = TestApp::new().await;
    let (owner, org) = app.energy_org("cal-tn").await;
    let lo = app.landowner(org, "合成開票公司").await;
    let sid = app.station(org, lo, "11-22-3333-44-5", "天能假案場").await;
    sqlx::query("UPDATE tbl_energy_station SET spv_payee_id=$1,data=$2 WHERE id=$3")
        .bind(lo).bind(json!({"easyflowDefaults":{"companyCode":"002"}})).bind(sid).execute(&app.core.pool).await.unwrap();
    let batch = app.post(&owner, &app.e(org, "/ingest-batches"), json!({"fileCount":1})).await.1;
    let base = app.e(org, &format!("/ingest-batches/{}", batch["id"]));
    let (_, attachment) = crate::energy_recognition::upload_as(&app, &owner, &format!("{base}/attachments"), "tn.pdf", "application/pdf", b"%PDF-1.4 tn-cal".to_vec()).await;
    let aid = attachment["id"].as_i64().unwrap();
    let raw = json!({"record":{"fields":{"buyerName":{"value":"天能綠電股份有限公司"}},"sourcePages":[
        {"pageNumber":1,"text":"天能綠電股份有限公司 售電電費單 未稅電能費 11-22-3333-44-5 2026年10月"}]}});
    let id = app.bill(org, Some(sid), "2026-10-01", "2026-10-31", Some("100"), None).await;
    sqlx::query("UPDATE tbl_energy_bill SET source_attachment_id=$1,doc_type='retailerSale',customer_number_raw='11-22-3333-44-5',detail_fields=$2,ocr_raw=$3,approval_state='approved' WHERE id=$4")
        .bind(aid).bind(json!({"purchaseEnergyFee":100,"electricityFeeTotal":105})).bind(raw.clone()).bind(id).execute(&app.core.pool).await.unwrap();
    sqlx::query("UPDATE tbl_energy_ingest_item SET data=$1,bill_id=$2 WHERE attachment_id=$3").bind(json!({"ocrRaw":raw})).bind(id).bind(aid).execute(&app.core.pool).await.unwrap();
    expect_status!(app.post(&owner, &format!("{base}/mail-source"), json!({"mailSources":[{"messageId":"first","receivedDate":"2027-01-31"}]})).await, 200);
    let v = feed_of(&app, &owner, org, "2027-01-01", "2027-02-28", Filters::default()).await;
    let r = of_kind(&v, "billReceiptExpected");
    assert_eq!(r.len(), 1, "{v}");
    assert_eq!(r[0]["date"], "2027-02-28");
    assert!(r[0]["basis"].as_str().unwrap().contains("天能主單收信日") && r[0]["basis"].as_str().unwrap().contains("與開票步驟分列"));
    let recv = of_kind(&v, "billReceived");
    assert_eq!(recv[0]["date"], "2027-01-31");
    assert_eq!(recv[0]["nextStep"]["key"], "invoice", "開票是另一個下一步");
    // 綠青（049）：申請當月月底（測試時鐘 2026-11-04 → 2026-11-30）。
    sqlx::query("UPDATE tbl_energy_station SET data=$1 WHERE id=$2").bind(json!({"easyflowDefaults":{"companyCode":"049"}})).bind(sid).execute(&app.core.pool).await.unwrap();
    let v = feed_of(&app, &owner, org, "2026-11-01", "2026-11-30", Filters::default()).await;
    let r = of_kind(&v, "billReceiptExpected");
    assert_eq!(r.len(), 1, "{v}");
    assert_eq!(r[0]["date"], "2026-11-30");
    assert!(r[0]["basis"].as_str().unwrap().contains("綠青"));
}

/// 租金付款日依據：只有「來源附件首次收信日最晚者＋10 日曆天」標試算；草稿、案場設定、明訂日期都是明訂。
#[test]
fn calendar_rent_payment_basis_marks_only_mail_plus_ten_as_trial() {
    use eo_energy::workbench::calendar_rent::payment_basis;
    let mail = json!({ "mailReceivedDate": "2026-12-05", "mailDateEvidence": [
        { "attachmentId": 7, "receivedDate": "2026-12-01" }, { "attachmentId": 9, "receivedDate": "2026-12-05" }] });
    let (t, basis, trial) = payment_basis("system", &mail);
    assert_eq!((t, trial), ("trial", true));
    assert!(basis.contains("最晚者 2026-12-05 ＋10 日曆天") && basis.contains("附件 7 首次收信 2026-12-01") && basis.contains("附件 9 首次收信 2026-12-05"), "{basis}");
    let (t, _, trial) = payment_basis("system", &json!({ "paymentDate": "2026-12-20" }));
    assert_eq!((t, trial), ("explicit", false), "合約／規則明訂日期不是試算");
    for src in ["draft", "draftSaved", "stationDefault", "stationDefaultSaved", "systemSaved"] {
        let (t, _, trial) = payment_basis(src, &mail);
        assert_eq!((t, trial), ("explicit", false), "{src}");
    }
}
