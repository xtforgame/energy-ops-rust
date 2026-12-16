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
    // B03：照真的啟用規則＋案場設定，不手塞事件。
    expect_status!(app.put(&owner, &app.e(org, "/reminder-rules"), json!({"rules":[{"kind":"billExpected","enabled":true}]})).await, 200);
    app.exec_sql(&format!("UPDATE tbl_energy_station SET enabled=true, data=jsonb_set(COALESCE(data,'{{}}'::jsonb),'{{billReminderSchedule}}','{{\"state\":\"active\",\"intervalMonths\":1,\"firstDueMonth\":\"2026-12\",\"firstPeriodStart\":\"2026-11-01\",\"firstPeriodEnd\":\"2026-11-30\"}}'::jsonb) WHERE id={sid}")).await;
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
    assert_eq!(check[0]["formal"], false, "未建正式事件前是推算");
    assert_eq!(fc[0]["formal"], false);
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
    // 綠青（049）：申請當月月底（測試時鐘 2026-11-04 → 2026-11-30）。收件日放在申請之前（11/02），符合實際順序。
    sqlx::query("UPDATE tbl_energy_station SET data=$1 WHERE id=$2").bind(json!({"easyflowDefaults":{"companyCode":"049"}})).bind(sid).execute(&app.core.pool).await.unwrap();
    sqlx::query("UPDATE tbl_energy_ingest_batch SET data=jsonb_set(data,'{mailSources}','[{\"messageId\":\"first\",\"receivedDate\":\"2026-11-02\"}]'::jsonb) WHERE id=(SELECT batch_id FROM tbl_energy_ingest_item WHERE bill_id=$1 LIMIT 1)").bind(id).execute(&app.core.pool).await.unwrap();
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

async fn rule(app: &TestApp, owner: &crate::support::TestUser, org: i64, on: bool) {
    expect_status!(app.put(owner, &app.e(org, "/reminder-rules"), json!({"rules":[{"kind":"billExpected","enabled":on}]})).await, 200);
}
async fn schedule(app: &TestApp, sid: i64, v: Value) {
    sqlx::query("UPDATE tbl_energy_station SET enabled=true, data=jsonb_set(COALESCE(data,'{}'::jsonb),'{billReminderSchedule}',$1) WHERE id=$2").bind(v).bind(sid).execute(&app.core.pool).await.unwrap();
}
fn on<'a>(v: &'a Value, kind: &str, date: &str) -> Vec<&'a Value> {
    v["items"].as_array().unwrap().iter().filter(|i| i["kind"] == kind && i["date"] == date).collect()
}

/// 驗收退回 1：B03 未來月份依真實啟用規則與案場設定推算（月／雙月、來源到齊、作廢），已有正式事件不重複，不寫表不通知。
#[actix_web::test]
async fn calendar_feed_b03_future_checks_follow_rule_schedule_and_arrival() {
    let app = TestApp::new().await;
    let (owner, org) = app.energy_org("cal-b03").await;
    let lo = app.landowner(org, "B03 出租方").await;
    let sid = app.station(org, lo, "B03METER", "B03 月案場").await;
    let sid2 = app.station(org, lo, "B03METER2", "B03 雙月案場").await;
    schedule(&app, sid, json!({"state":"active","intervalMonths":1,"firstDueMonth":"2026-12","firstPeriodStart":"2026-11-01","firstPeriodEnd":"2026-11-30","expectedDocTypes":["renewableSurplus","retailerSale"]})).await;
    schedule(&app, sid2, json!({"state":"active","intervalMonths":2,"firstDueMonth":"2026-12","firstPeriodStart":"2026-10-01","firstPeriodEnd":"2026-11-30"})).await;
    // 規則沒啟用：不推算。
    let v = feed_of(&app, &owner, org, "2026-11-30", "2027-03-07", Filters::default()).await;
    assert!(of_kind(&v, "billExpected").is_empty(), "{v}");
    rule(&app, &owner, org, true).await;
    // 無歷史：月案場 12/25、1/25、2/25；雙月 12/25、2/25（1 月沒有）。全是推算。
    let v = feed_of(&app, &owner, org, "2026-11-30", "2027-03-07", Filters::default()).await;
    let checks = of_kind(&v, "billExpected");
    let dates = |s: i64| checks.iter().filter(|i| i["stationId"] == s).map(|i| i["date"].as_str().unwrap().to_string()).collect::<Vec<_>>();
    assert_eq!(dates(sid), vec!["2026-12-25", "2027-01-25", "2027-02-25"]);
    assert_eq!(dates(sid2), vec!["2026-12-25", "2027-02-25"]);
    assert!(checks.iter().all(|i| i["formal"] == false && i["status"] == "pending"));
    assert!(checks[0]["basis"].as_str().unwrap().contains("不寫表、不發通知"));
    assert_eq!(app.scalar_i64(&format!("SELECT count(*) FROM tbl_energy_calendar_event WHERE organization_id={org} AND kind='billExpected'")).await, 0);
    // 跨月範圍（12/28～1/31）也看得到下月 25 日。
    let w = feed_of(&app, &owner, org, "2026-12-28", "2027-01-31", Filters::parse(Some(&sid.to_string()), None, None, None)).await;
    assert_eq!(on(&w, "billExpected", "2027-01-25").len(), 1);
    // 檢查器到 12/25 建正式事件：12/25 只剩正式一筆，不重複。
    let ctx = app.ctx(&owner, org).await;
    let mut tx = app.core.pool.begin().await.unwrap();
    eo_energy::reminders::check::run_check(&mut tx, &ctx, date("2026-12-25")).await.unwrap();
    tx.commit().await.unwrap();
    let v = feed_of(&app, &owner, org, "2026-12-01", "2027-01-31", Filters::parse(Some(&sid.to_string()), None, None, None)).await;
    let dec = on(&v, "billExpected", "2026-12-25");
    assert_eq!(dec.len(), 1, "{v}");
    assert_eq!(dec[0]["formal"], true);
    assert_eq!(on(&v, "billExpected", "2027-01-25")[0]["formal"], false);
    // 1 月那一期（計費期 12/1～12/31）部分到件：缺售電業 → 待處理、下一步寫缺哪一種。
    received_bill(&app, org, sid, "renewableSurplus", "2026-12-01", "2026-12-31", "2027-01-10").await;
    let v = feed_of(&app, &owner, org, "2027-01-01", "2027-01-31", Filters::parse(Some(&sid.to_string()), None, None, None)).await;
    let jan = on(&v, "billExpected", "2027-01-25");
    assert_eq!((jan[0]["status"].as_str(), jan[0]["nextStep"]["key"].as_str()), (Some("pending"), Some("partial")), "{v}");
    assert!(jan[0]["nextStep"]["label"].as_str().unwrap().contains("缺 售電業購售電單"));
    // 齊件 → 已完成。
    let (_, item) = received_bill(&app, org, sid, "retailerSale", "2026-12-01", "2026-12-31", "2027-01-12").await;
    let v = feed_of(&app, &owner, org, "2027-01-01", "2027-01-31", Filters::parse(Some(&sid.to_string()), None, None, None)).await;
    assert_eq!(on(&v, "billExpected", "2027-01-25")[0]["status"], "done");
    // 作廢售電業那份 → 回到部分到件。
    app.exec_sql(&format!("UPDATE tbl_energy_ingest_item SET status='discarded' WHERE id={item}")).await;
    let v = feed_of(&app, &owner, org, "2027-01-01", "2027-01-31", Filters::parse(Some(&sid.to_string()), None, None, None)).await;
    assert_eq!(on(&v, "billExpected", "2027-01-25")[0]["nextStep"]["key"], "partial");
    // 推算不發通知：通知只來自正式事件。
    let n = app.scalar_i64(&format!("SELECT count(*) FROM tbl_energy_notification n JOIN tbl_energy_calendar_event e ON e.id=n.event_id WHERE n.organization_id={org} AND e.event_date>'2026-12-25'")).await;
    assert_eq!(n, 0);
    // 規則關掉：推算消失，正式事件照舊。
    rule(&app, &owner, org, false).await;
    let v = feed_of(&app, &owner, org, "2026-12-01", "2027-03-07", Filters::default()).await;
    assert!(of_kind(&v, "billExpected").iter().all(|i| i["formal"] == true), "{v}");
}

/// 驗收退回 2：天能預計收款與開票分開——登錄發票後仍顯示收款、不再催開票；無期限的開票待辦列待確認；合併電號沿用主單不另催。
#[actix_web::test]
async fn calendar_feed_tianneng_receipt_survives_invoice_and_merged_meters_follow_leader() {
    let app = TestApp::new().await;
    let (owner, org) = app.energy_org("cal-tn2").await;
    let lo = app.landowner(org, "合成開票公司二").await;
    let sid = app.station(org, lo, "11-22-3333-44-5", "天能假案場二").await;
    sqlx::query("UPDATE tbl_energy_station SET spv_payee_id=$1,data=$2 WHERE id=$3").bind(lo).bind(json!({"easyflowDefaults":{"companyCode":"002"}})).bind(sid).execute(&app.core.pool).await.unwrap();
    let batch = app.post(&owner, &app.e(org, "/ingest-batches"), json!({"fileCount":1})).await.1;
    let base = app.e(org, &format!("/ingest-batches/{}", batch["id"]));
    let (_, attachment) = crate::energy_recognition::upload_as(&app, &owner, &format!("{base}/attachments"), "tn2.pdf", "application/pdf", b"%PDF-1.4 tn-cal-2".to_vec()).await;
    let aid = attachment["id"].as_i64().unwrap();
    let raw = json!({"record":{"fields":{"buyerName":{"value":"天能綠電股份有限公司"}},"sourcePages":[{"pageNumber":1,"text":"天能綠電股份有限公司 售電電費單 未稅電能費 11-22-3333-44-5 2026年10月"}]}});
    let id = app.bill(org, Some(sid), "2026-10-01", "2026-10-31", Some("100"), None).await;
    sqlx::query("UPDATE tbl_energy_bill SET source_attachment_id=$1,doc_type='retailerSale',customer_number_raw='11-22-3333-44-5',detail_fields=$2,ocr_raw=$3,approval_state='approved' WHERE id=$4")
        .bind(aid).bind(json!({"purchaseEnergyFee":100,"electricityFeeTotal":105})).bind(raw.clone()).bind(id).execute(&app.core.pool).await.unwrap();
    sqlx::query("UPDATE tbl_energy_ingest_item SET data=$1,bill_id=$2 WHERE attachment_id=$3").bind(json!({"ocrRaw":raw})).bind(id).bind(aid).execute(&app.core.pool).await.unwrap();
    expect_status!(app.post(&owner, &format!("{base}/mail-source"), json!({"mailSources":[{"messageId":"first","receivedDate":"2027-01-31"}]})).await, 200);
    // 登錄前：開票待辦沒有期限 → 待確認；收款 2/28（跨月：收件 1/31 → 收款 2/28，只查 2 月也看得到）。
    let v = feed_of(&app, &owner, org, "2027-02-01", "2027-02-28", Filters::default()).await;
    let r = of_kind(&v, "billReceiptExpected");
    assert_eq!((r.len(), r[0]["date"].as_str()), (1, Some("2027-02-28")), "{v}");
    assert_eq!(r[0]["nextStep"]["key"], "collect");
    assert!(v["pendingConfirm"].as_array().unwrap().iter().any(|p| p["billId"] == id && p["kind"] == "billReceived" && p["reason"].as_str().unwrap().contains("不推定逾期")));
    // 登錄發票。
    let (s, body) = crate::energy_recognition::upload_as(&app, &owner, &app.e(org, &format!("/bills/{id}/invoice-pdf?issued=2027-02-03T10:00&net=100")), "inv.pdf", "application/pdf", b"%PDF-1.4 invoice-tn2".to_vec()).await;
    assert_eq!(s, 200, "{body}");
    let v = feed_of(&app, &owner, org, "2027-01-01", "2027-02-28", Filters::default()).await;
    let r = of_kind(&v, "billReceiptExpected");
    assert_eq!(r.len(), 1, "登錄發票後仍顯示預計收款：{v}");
    assert!(r[0]["nextStep"]["label"].as_str().unwrap().contains("已開票"));
    let recv = of_kind(&v, "billReceived");
    assert_eq!((recv[0]["nextStep"]["key"].as_str(), recv[0]["nextStep"]["done"].as_bool()), (Some("invoiced"), Some(true)));
    assert!(!v["pendingConfirm"].as_array().unwrap().iter().any(|p| p["billId"] == id), "已開票不再催");

    // 合併電號：同一附件、同一組電號兩張單，主單＝最小 id；另一張不另催、不出收款。
    let sid3 = app.station(org, lo, "M-ONE", "合併甲").await;
    let group = json!({"meters":["11223333445","99887766554"],"netTotal":300});
    let mut ids = vec![];
    for cn in ["11-22-3333-44-5", "99-88-7766-55-4"] {
        let (b, _) = received_bill(&app, org, sid3, "retailerSale", "2026-11-01", "2026-11-30", "2026-12-10").await;
        sqlx::query("UPDATE tbl_energy_bill SET source_attachment_id=$1, customer_number_raw=$2, ocr_raw=jsonb_build_object('meterGroup',$3::jsonb) WHERE id=$4")
            .bind(aid).bind(cn).bind(&group).bind(b).execute(&app.core.pool).await.unwrap();
        ids.push(b);
    }
    let v = feed_of(&app, &owner, org, "2026-12-01", "2026-12-31", Filters::parse(Some(&sid3.to_string()), None, None, None)).await;
    let recv = of_kind(&v, "billReceived");
    let step = |id: i64| recv.iter().find(|r| r["billId"] == id).unwrap()["nextStep"].clone();
    assert_eq!(step(ids[0])["key"], "approve");
    assert_eq!(step(ids[1])["key"], "approve", "未審核前各自審核");
    app.exec_sql(&format!("UPDATE tbl_energy_bill SET approval_state='approved' WHERE id IN ({},{})", ids[0], ids[1])).await;
    let v = feed_of(&app, &owner, org, "2026-12-01", "2026-12-31", Filters::parse(Some(&sid3.to_string()), None, None, None)).await;
    let recv = of_kind(&v, "billReceived");
    let step = |id: i64| recv.iter().find(|r| r["billId"] == id).unwrap()["nextStep"].clone();
    assert_eq!(step(ids[0])["key"], "invoice");
    assert_eq!((step(ids[1])["key"].as_str(), step(ids[1])["done"].as_bool()), (Some("invoiceByLeader"), Some(true)));
    assert!(step(ids[1])["label"].as_str().unwrap().contains(&format!("主單 #{}", ids[0])));
    let pend: Vec<&Value> = v["pendingConfirm"].as_array().unwrap().iter().filter(|p| p["kind"] == "billReceived").collect();
    assert!(pend.iter().any(|p| p["billId"] == ids[0]) && !pend.iter().any(|p| p["billId"] == ids[1]), "只催主單");
}

/// 驗收退回 3：停用／已刪案場不出預估與待補設定、單指向已刪案場不崩；同電號新舊 station_meter_id 去重；未辨識電號不混組。
#[actix_web::test]
async fn calendar_feed_disabled_deleted_stations_and_meter_dedupe() {
    let app = TestApp::new().await;
    let (owner, org) = app.energy_org("cal-dedupe").await;
    let lo = app.landowner(org, "去重出租方").await;
    let sid = app.station(org, lo, "DEDUPE-01", "去重案場").await;
    let meter = app.scalar_i64(&format!("INSERT INTO tbl_energy_station_meter(organization_id,station_id,customer_number) VALUES ({org},{sid},'11-22-3333-44-5') RETURNING id")).await;
    // 7～9 月：前兩期沒有 station_meter_id、第三期有；同一電號 → 同一組。
    for (s, e, r) in [("2026-07-01", "2026-07-31", "2026-08-20"), ("2026-08-01", "2026-08-31", "2026-09-20"), ("2026-09-01", "2026-09-30", "2026-10-20")] {
        let (b, _) = received_bill(&app, org, sid, "renewableSurplus", s, e, r).await;
        if s.starts_with("2026-09") {
            app.exec_sql(&format!("UPDATE tbl_energy_bill SET station_meter_id={meter}, customer_number_raw=NULL WHERE id={b}")).await;
        }
    }
    let v = feed_of(&app, &owner, org, "2026-11-01", "2026-11-30", Filters::default()).await;
    let fc = of_kind(&v, "billForecast");
    assert_eq!(fc.len(), 1, "同電號只一組：{v}");
    assert_eq!((fc[0]["date"].as_str(), fc[0]["forecast"]["sampleCount"].as_u64()), (Some("2026-11-20"), Some(3)));
    // 十月期實收（用 station_meter_id）→ 十一月預估消失，不留舊組。
    let (b, _) = received_bill(&app, org, sid, "renewableSurplus", "2026-10-01", "2026-10-31", "2026-11-19").await;
    app.exec_sql(&format!("UPDATE tbl_energy_bill SET station_meter_id={meter} WHERE id={b}")).await;
    let v = feed_of(&app, &owner, org, "2026-11-01", "2026-11-30", Filters::default()).await;
    assert!(of_kind(&v, "billForecast").is_empty(), "{v}");
    // 未辨識電號（沒原始電號、沒 station_meter_id）的單不進預估、不混組。
    let sid_u = app.station(org, lo, "UNKNOWN-0", "未辨識案場").await;
    for (s, e, r) in [("2026-07-01", "2026-07-31", "2026-08-05"), ("2026-08-01", "2026-08-31", "2026-09-05"), ("2026-09-01", "2026-09-30", "2026-10-05")] {
        let (b, _) = received_bill(&app, org, sid_u, "renewableSurplus", s, e, r).await;
        app.exec_sql(&format!("UPDATE tbl_energy_bill SET customer_number_raw=NULL WHERE id={b}")).await;
    }
    let v = feed_of(&app, &owner, org, "2026-10-01", "2026-12-31", Filters::parse(Some(&sid_u.to_string()), None, None, None)).await;
    assert!(of_kind(&v, "billForecast").is_empty(), "{v}");
    // 停用：不出預估、不出待補設定。
    let idle = app.station(org, lo, "IDLE-0001", "停用案場").await;
    app.exec_sql(&format!("UPDATE tbl_energy_station SET enabled=false WHERE id IN ({sid},{idle})")).await;
    let v = feed_of(&app, &owner, org, "2026-12-01", "2026-12-31", Filters::default()).await;
    assert!(of_kind(&v, "billForecast").is_empty());
    assert!(!v["pendingConfirm"].as_array().unwrap().iter().any(|p| p["stationId"] == idle || (p["stationId"] == sid && p["kind"] == "billForecast")), "{v}");
    // 已刪案場上還掛著沒刪的單：整頁不崩。
    app.exec_sql(&format!("UPDATE tbl_energy_station SET enabled=true WHERE id={sid}")).await;
    app.exec_sql(&format!("UPDATE tbl_energy_station SET deleted_at=now() WHERE id={sid}")).await;
    let v = expect_status!(app.get(&owner, &app.e(org, "/calendar-feed?from=2026-08-01&to=2026-12-31")).await, 200);
    assert!(of_kind(&v, "billForecast").is_empty());
}

/// 驗收退回 4：待確認超過 50 筆全部回傳；種類、狀態篩選一致；不受日期範圍限制。
#[actix_web::test]
async fn calendar_feed_pending_confirm_over_50_and_filters() {
    let app = TestApp::new().await;
    let (owner, org) = app.energy_org("cal-pending").await;
    let lo = app.landowner(org, "待確認出租方").await;
    for i in 0..60 {
        app.station(org, lo, &format!("PEND-{i:03}"), &format!("待確認案場 {i:02}")).await;
    }
    let v = feed_of(&app, &owner, org, "2026-12-01", "2026-12-31", Filters::default()).await;
    let p = v["pendingConfirm"].as_array().unwrap();
    assert_eq!(p.len(), 60, "超過 50 筆全部回");
    assert!(p.iter().all(|x| x["status"] == "pending"));
    assert!(v["pendingConfirmScope"].as_str().unwrap().contains("不受日期範圍限制"));
    let other = feed_of(&app, &owner, org, "2027-06-01", "2027-06-30", Filters::default()).await;
    assert_eq!(other["pendingConfirm"].as_array().unwrap().len(), 60);
    let k = feed_of(&app, &owner, org, "2026-12-01", "2026-12-31", Filters::parse(None, None, Some("billPaymentDue"), None)).await;
    assert_eq!(k["pendingConfirm"].as_array().unwrap().len(), 0, "種類篩選一致");
    let s = feed_of(&app, &owner, org, "2026-12-01", "2026-12-31", Filters::parse(None, None, None, Some("done"))).await;
    assert_eq!(s["pendingConfirm"].as_array().unwrap().len(), 0, "狀態篩選一致（待確認都算待處理）");
    let s = feed_of(&app, &owner, org, "2026-12-01", "2026-12-31", Filters::parse(None, None, None, Some("pending"))).await;
    assert_eq!(s["pendingConfirm"].as_array().unwrap().len(), 60);
}

/// 天能一張單：建附件、OCR（天能買方）、已審核；回 (bill, batch 基底 URL)。
async fn tianneng_bill(app: &TestApp, owner: &crate::support::TestUser, org: i64, sid: i64, tag: &str) -> (i64, String) {
    let batch = app.post(owner, &app.e(org, "/ingest-batches"), json!({"fileCount":1})).await.1;
    let base = app.e(org, &format!("/ingest-batches/{}", batch["id"]));
    let (_, attachment) = crate::energy_recognition::upload_as(app, owner, &format!("{base}/attachments"), &format!("{tag}.pdf"), "application/pdf", format!("%PDF-1.4 {tag}").into_bytes()).await;
    let aid = attachment["id"].as_i64().unwrap();
    let raw = json!({"record":{"fields":{"buyerName":{"value":"天能綠電股份有限公司"}},"sourcePages":[{"pageNumber":1,"text":"天能綠電股份有限公司 售電電費單 未稅電能費 11-22-3333-44-5 2026年12月"}]}});
    let id = app.bill(org, Some(sid), "2026-12-01", "2026-12-31", Some("100"), None).await;
    sqlx::query("UPDATE tbl_energy_bill SET source_attachment_id=$1,doc_type='retailerSale',customer_number_raw='11-22-3333-44-5',detail_fields=$2,ocr_raw=$3,approval_state='approved' WHERE id=$4")
        .bind(aid).bind(json!({"purchaseEnergyFee":100,"electricityFeeTotal":105})).bind(raw.clone()).bind(id).execute(&app.core.pool).await.unwrap();
    sqlx::query("UPDATE tbl_energy_ingest_item SET data=$1,bill_id=$2 WHERE attachment_id=$3").bind(json!({"ocrRaw":raw})).bind(id).bind(aid).execute(&app.core.pool).await.unwrap();
    (id, base)
}

/// 透過真的開票申請存草稿 API 存預計收款日（承辦手填）。
async fn save_receipt_date(app: &TestApp, owner: &crate::support::TestUser, org: i64, id: i64, date_s: &str) {
    let url = app.e(org, &format!("/bills/{id}/easyflow-application"));
    let cur = expect_status!(app.get(owner, &url).await, 200);
    assert_eq!(cur["canReview"], true, "{cur}");
    expect_status!(app.post(owner, &url, json!({"purpose":"primary","action":"save","values":{"expectedReceiptDate":date_s},
        "sourceRevision":cur["sourceRevision"],"draftRevision":cur["draftRevision"]})).await, 200);
}

/// 驗收退回（第 2 次）：天能預計收款依「有效」日期落在查詢區間，不以收件日硬截；沒收信日但有已存值也顯示；算不出不猜；公司月底例外。
#[actix_web::test]
async fn calendar_feed_tianneng_receipt_uses_effective_saved_date_not_mail_window() {
    let app = TestApp::new().await;
    let (owner, org) = app.energy_org("cal-tn3").await;
    let lo = app.landowner(org, "合成開票公司三").await;
    let sid = app.station(org, lo, "11-22-3333-44-5", "天能假案場三").await;
    sqlx::query("UPDATE tbl_energy_station SET spv_payee_id=$1,data=$2 WHERE id=$3").bind(lo).bind(json!({"easyflowDefaults":{"companyCode":"002"}})).bind(sid).execute(&app.core.pool).await.unwrap();

    // 1) 收信 1/1，承辦延後存 3/25：3 月月曆、3/22 週、清單（3～5 月）都看得到同一筆；1、2 月沒有。
    let (late, base) = tianneng_bill(&app, &owner, org, sid, "tn3-late").await;
    expect_status!(app.post(&owner, &format!("{base}/mail-source"), json!({"mailSources":[{"messageId":"m1","receivedDate":"2027-01-01"}]})).await, 200);
    let v = feed_of(&app, &owner, org, "2027-01-01", "2027-02-28", Filters::default()).await;
    assert_eq!(of_kind(&v, "billReceiptExpected").iter().filter(|r| r["billId"] == late).count(), 1, "還沒存之前：收信 1/1＋1 個月＝2/1");
    save_receipt_date(&app, &owner, org, late, "2027-03-25").await;
    let v = feed_of(&app, &owner, org, "2027-01-01", "2027-02-28", Filters::default()).await;
    assert_eq!(of_kind(&v, "billReceiptExpected").iter().filter(|r| r["billId"] == late).count(), 0, "存了延後日期，1～2 月不再出現：{v}");
    for (from, to, what) in [("2027-03-01", "2027-03-31", "月"), ("2027-03-22", "2027-03-28", "週"), ("2027-03-01", "2027-05-31", "清單")] {
        let v = feed_of(&app, &owner, org, from, to, Filters::default()).await;
        let r: Vec<&Value> = of_kind(&v, "billReceiptExpected").into_iter().filter(|r| r["billId"] == late).collect();
        assert_eq!(r.len(), 1, "{what}：{v}");
        assert_eq!(r[0]["date"], "2027-03-25");
        assert_eq!(r[0]["id"], format!("billReceiptExpected:{late}"), "三種檢視是同一筆");
        assert!(r[0]["basis"].as_str().unwrap().contains("承辦人填寫"), "{}", r[0]["basis"]);
    }

    // 2) 沒有收信日、但承辦已填預計收款日 2/10：照樣顯示；沒有實收事件。
    let (nomail, _) = tianneng_bill(&app, &owner, org, sid, "tn3-nomail").await;
    let v = feed_of(&app, &owner, org, "2027-02-01", "2027-02-28", Filters::default()).await;
    assert!(v["pendingConfirm"].as_array().unwrap().iter().any(|p| p["billId"] == nomail && p["kind"] == "billReceiptExpected"), "沒信日、沒填值：不猜，列待確認：{v}");
    save_receipt_date(&app, &owner, org, nomail, "2027-02-10").await;
    let v = feed_of(&app, &owner, org, "2027-02-01", "2027-02-28", Filters::default()).await;
    let r: Vec<&Value> = of_kind(&v, "billReceiptExpected").into_iter().filter(|r| r["billId"] == nomail).collect();
    assert_eq!((r.len(), r[0]["date"].as_str()), (1, Some("2027-02-10")), "{v}");
    assert!(of_kind(&v, "billReceived").iter().all(|x| x["billId"] != nomail));
    assert!(!v["pendingConfirm"].as_array().unwrap().iter().any(|p| p["billId"] == nomail && p["kind"] == "billReceiptExpected"));

    // 3) 公司月底例外（綠順 050）：收信很早（6/1）也不被收件日截掉；申請日（測試時鐘 11/04）當月月底 11/30。
    let sid2 = app.station(org, lo, "11-22-3333-44-6", "天能假案場四").await;
    sqlx::query("UPDATE tbl_energy_station SET spv_payee_id=$1,data=$2 WHERE id=$3").bind(lo).bind(json!({"easyflowDefaults":{"companyCode":"050"}})).bind(sid2).execute(&app.core.pool).await.unwrap();
    let (me, base) = tianneng_bill(&app, &owner, org, sid2, "tn3-monthend").await;
    expect_status!(app.post(&owner, &format!("{base}/mail-source"), json!({"mailSources":[{"messageId":"m2","receivedDate":"2026-06-01"}]})).await, 200);
    let v = feed_of(&app, &owner, org, "2026-11-01", "2026-11-30", Filters::default()).await;
    let r: Vec<&Value> = of_kind(&v, "billReceiptExpected").into_iter().filter(|r| r["billId"] == me).collect();
    assert_eq!((r.len(), r[0]["date"].as_str()), (1, Some("2026-11-30")), "{v}");
    assert!(r[0]["basis"].as_str().unwrap().contains("綠青／綠順"));
    // 承辦另存日期：以已存值為準（12/15），月底不再出現。
    save_receipt_date(&app, &owner, org, me, "2026-12-15").await;
    let v = feed_of(&app, &owner, org, "2026-11-01", "2026-12-31", Filters::default()).await;
    let r: Vec<&Value> = of_kind(&v, "billReceiptExpected").into_iter().filter(|r| r["billId"] == me).collect();
    assert_eq!((r.len(), r[0]["date"].as_str()), (1, Some("2026-12-15")), "{v}");
}

/// 追加交辦：事件來源逐類指到最相關的資源，唯讀角色可以讀落點頁的資料、不能寫。
#[actix_web::test]
async fn calendar_feed_event_sources_matrix_and_viewer_can_read_landing() {
    let app = TestApp::new().await;
    let (owner, org) = app.energy_org("cal-src").await;
    let lo = app.landowner(org, "來源出租方").await;
    let lo2 = app.landowner(org, "只掛受款對象").await;
    let sid = app.station(org, lo, "SRC-0001", "來源案場").await;
    let c1 = app.contract(org, lo, "SRC-C1", "2026-01-01", Some("2026-12-20")).await;
    // 合約沒有直接 landowner_id、只有多對多連結：landownerId 取連結。
    let c2 = app.contract(org, lo, "SRC-C2", "2026-01-01", Some("2026-12-21")).await;
    app.exec_sql(&format!("UPDATE tbl_energy_contract SET landowner_id=NULL WHERE id={c2}")).await;
    app.exec_sql(&format!("INSERT INTO mn_energy_contract_landowner(contract_id,landowner_id) VALUES ({c2},{lo2})")).await;
    let ins = |kind: &str, day: &str, st: Option<i64>, lw: Option<i64>, ct: Option<i64>, title: &str| {
        format!("INSERT INTO tbl_energy_calendar_event(organization_id,station_id,landowner_id,contract_id,event_date,kind,title,status) VALUES ({org},{},{},{},'{day}','{kind}','{title}','pending')",
            st.map(|x| x.to_string()).unwrap_or("NULL".into()), lw.map(|x| x.to_string()).unwrap_or("NULL".into()), ct.map(|x| x.to_string()).unwrap_or("NULL".into()))
    };
    for sql in [
        ins("contractExpiry", "2026-12-20", Some(sid), Some(lo), Some(c1), "合約到期"),
        ins("contractRenewal", "2026-12-21", Some(sid), None, Some(c2), "續約提醒"),
        ins("installmentDue", "2026-12-22", None, None, Some(c1), "保證金期數"),
        ins("rentPaymentDue", "2026-12-23", Some(sid), None, None, "租金付款"),
        ins("rentVoucherDue", "2026-12-24", Some(sid), None, None, "憑證後補"),
        ins("manual", "2026-12-26", Some(sid), None, None, "手動－案場"),
        ins("manual", "2026-12-27", None, Some(lo2), None, "手動－受款對象"),
        ins("manual", "2026-12-28", None, None, None, "手動－無關聯"),
    ] {
        app.exec_sql(&sql).await;
    }
    let v = feed_of(&app, &owner, org, "2026-12-01", "2026-12-31", Filters::default()).await;
    let src = |title: &str| v["items"].as_array().unwrap().iter().find(|i| i["title"] == title).unwrap_or_else(|| panic!("{title}: {v}"))["source"].clone();
    assert_eq!(src("合約到期"), json!({"type":"energyContract","id":c1,"landownerId":lo}));
    assert_eq!(src("續約提醒"), json!({"type":"energyContract","id":c2,"landownerId":lo2}), "多對多連結的受款對象");
    assert_eq!(src("保證金期數"), json!({"type":"energyContract","id":c1,"landownerId":lo}));
    assert_eq!(src("租金付款"), json!({"type":"energyStationRent","id":sid}));
    assert_eq!(src("憑證後補"), json!({"type":"energyStationRent","id":sid}));
    assert_eq!(src("手動－案場"), json!({"type":"energyStation","id":sid}));
    assert_eq!(src("手動－受款對象"), json!({"type":"energyLandowner","id":lo2}));
    assert_eq!(src("手動－無關聯"), Value::Null, "無關聯不造假連結");
    // 電費原單、25 日檢查與預估。
    let (bill, _) = received_bill(&app, org, sid, "consumptionDevice", "2026-11-01", "2026-11-30", "2026-12-05").await;
    rule(&app, &owner, org, true).await;
    schedule(&app, sid, json!({"state":"active","intervalMonths":1,"firstDueMonth":"2026-12","firstPeriodStart":"2026-11-01","firstPeriodEnd":"2026-11-30"})).await;
    let v = feed_of(&app, &owner, org, "2026-12-01", "2026-12-31", Filters::default()).await;
    assert_eq!(of_kind(&v, "billReceived")[0]["source"], json!({"type":"energyBill","id":bill}));
    assert_eq!(of_kind(&v, "billExpected")[0]["source"], json!({"type":"energyStationBill","id":sid}));
    // 唯讀角色：可讀落點頁的資料（行事曆、原單、案場、受款對象），不能寫。
    let viewer = app.member(org, "來源唯讀者", Some("energy:viewer")).await;
    expect_status!(app.get(&viewer, &app.e(org, "/calendar-feed?from=2026-12-01&to=2026-12-31")).await, 200);
    let b = expect_status!(app.get(&viewer, &app.e(org, &format!("/bills/{bill}"))).await, 200);
    assert_eq!(b["id"], bill);
    let s = expect_status!(app.get(&viewer, &app.e(org, &format!("/stations/{sid}/overview"))).await, 200);
    assert!(s.to_string().contains("來源案場"));
    let l = expect_status!(app.get(&viewer, &app.e(org, &format!("/landowners/{lo}/overview"))).await, 200);
    assert!(l.to_string().contains("SRC-C1"), "受款對象頁看得到合約 SRC-C1");
    let eid = app.scalar_i64(&format!("SELECT id FROM tbl_energy_calendar_event WHERE organization_id={org} AND title='手動－案場'")).await;
    let (st, _) = app.patch(&viewer, &app.e(org, &format!("/calendar-events/{eid}")), json!({"status":"done"})).await;
    assert_eq!(st.as_u16(), 403, "唯讀不能改事件");
    expect_status!(app.post(&viewer, &app.e(org, "/calendar-events"), json!({"title":"x","kind":"manual","eventDate":"2026-12-30"})).await, 403);
}

/// 母場審查 1：同期已有有效手動單（沒有 mailSources）→ 該期不再預估「等待來信」；不補造實收日；25 日檢查與預估一致；作廢後預估恢復。
#[actix_web::test]
async fn calendar_feed_manual_bill_without_mail_clears_same_period_forecast() {
    let app = TestApp::new().await;
    let (owner, org) = app.energy_org("cal-manual").await;
    let lo = app.landowner(org, "手動單出租方").await;
    let sid = app.station(org, lo, "MANUAL-01", "手動單案場").await;
    for (s, e, r) in [("2026-07-01", "2026-07-31", "2026-08-20"), ("2026-08-01", "2026-08-31", "2026-09-20"), ("2026-09-01", "2026-09-30", "2026-10-20")] {
        received_bill(&app, org, sid, "renewableSurplus", s, e, r).await;
    }
    rule(&app, &owner, org, true).await;
    schedule(&app, sid, json!({"state":"active","intervalMonths":1,"firstDueMonth":"2026-11","firstPeriodStart":"2026-10-01","firstPeriodEnd":"2026-10-31","expectedDocTypes":["renewableSurplus"]})).await;
    let v = feed_of(&app, &owner, org, "2026-11-01", "2026-11-30", Filters::default()).await;
    assert_eq!(on(&v, "billForecast", "2026-11-20").len(), 1, "修前基準：十月期還沒到 → 11/20 預估：{v}");
    assert_eq!(on(&v, "billExpected", "2026-11-25")[0]["status"], "pending");
    // 十月期：有效手動上傳單，同電號同單別，批次沒有 mailSources。
    let manual = app.bill(org, Some(sid), "2026-10-01", "2026-10-31", None, None).await;
    app.exec_sql(&format!("UPDATE tbl_energy_bill SET doc_type='renewableSurplus', customer_number_raw='11-22-3333-44-5' WHERE id={manual}")).await;
    let batch = app.scalar_i64(&format!("INSERT INTO tbl_energy_ingest_batch(organization_id,submitted_at,data) VALUES ({org},clock_timestamp(),'{{}}'::jsonb) RETURNING id")).await;
    let item = app.scalar_i64(&format!("INSERT INTO tbl_energy_ingest_item(organization_id,batch_id,bill_id,status) VALUES ({org},{batch},{manual},'extracted') RETURNING id")).await;
    let v = feed_of(&app, &owner, org, "2026-11-01", "2026-11-30", Filters::default()).await;
    assert!(of_kind(&v, "billForecast").is_empty(), "同期已有有效單：不再預估等待來信：{v}");
    let chk = on(&v, "billExpected", "2026-11-25");
    assert_eq!((chk[0]["status"].as_str(), chk[0]["nextStep"]["key"].as_str()), (Some("done"), Some("received")), "25 日檢查已到齊，與預估一致");
    assert!(of_kind(&v, "billReceived").is_empty(), "不補造實收日");
    assert!(v["pendingConfirm"].as_array().unwrap().iter().any(|p| p["billId"] == manual && p["reason"].as_str().unwrap().contains("沒有收信日")), "手動單照舊列待確認：{v}");
    // 下一期（十一月期）照舊預估，樣本仍是 3 期有收信日的。
    let d = feed_of(&app, &owner, org, "2026-12-01", "2026-12-31", Filters::default()).await;
    let fc = of_kind(&d, "billForecast");
    assert_eq!((fc.len(), fc[0]["period"].as_str(), fc[0]["forecast"]["sampleCount"].as_u64()), (1, Some("期末 2026-11-30"), Some(3)), "{d}");
    // 作廢手動單：預估恢復、檢查回到未收。
    app.exec_sql(&format!("UPDATE tbl_energy_ingest_item SET status='discarded' WHERE id={item}")).await;
    let v = feed_of(&app, &owner, org, "2026-11-01", "2026-11-30", Filters::default()).await;
    assert_eq!(on(&v, "billForecast", "2026-11-20").len(), 1, "作廢後預估恢復：{v}");
    assert_eq!(on(&v, "billExpected", "2026-11-25")[0]["status"], "pending");
    // 恢復（附件改回有效）：預估再消失。
    app.exec_sql(&format!("UPDATE tbl_energy_ingest_item SET status='extracted' WHERE id={item}")).await;
    let v = feed_of(&app, &owner, org, "2026-11-01", "2026-11-30", Filters::default()).await;
    assert!(of_kind(&v, "billForecast").is_empty(), "{v}");
}

/// 母場審查 3：日期性質與是否通知分開。排定 12/25、記實際發生 12/22 → 排定日仍是明訂、實際日另列；
/// B03 推算＝planned；有收信日的實收＝actual 且不是正式事件（不發通知），不再被當成推算。唯讀角色讀到同樣的分列。
#[actix_web::test]
async fn calendar_feed_date_nature_scheduled_vs_actual_and_notify_split() {
    let app = TestApp::new().await;
    let (owner, org) = app.energy_org("cal-nature").await;
    let lo = app.landowner(org, "性質出租方").await;
    let sid = app.station(org, lo, "NATURE-01", "性質案場").await;
    let ev = expect_status!(app.post(&owner, &app.e(org, "/calendar-events"), json!({"title":"排定事件","kind":"manual","eventDate":"2026-12-25","stationId":sid})).await, 200);
    let eid = ev["id"].as_i64().unwrap_or_else(|| panic!("{ev}"));
    expect_status!(app.patch(&owner, &app.e(org, &format!("/calendar-events/{eid}")), json!({"occurredOn":"2026-12-22","status":"done"})).await, 200);
    received_bill(&app, org, sid, "renewableSurplus", "2026-11-01", "2026-11-30", "2026-12-10").await;
    rule(&app, &owner, org, true).await;
    schedule(&app, sid, json!({"state":"active","intervalMonths":1,"firstDueMonth":"2027-01","firstPeriodStart":"2026-12-01","firstPeriodEnd":"2026-12-31"})).await;
    let v = feed_of(&app, &owner, org, "2026-12-01", "2027-01-31", Filters::default()).await;
    let e = v["items"].as_array().unwrap().iter().find(|i| i["eventId"] == eid).unwrap_or_else(|| panic!("{v}"));
    assert_eq!((e["date"].as_str(), e["scheduledDate"].as_str(), e["occurredOn"].as_str()), (Some("2026-12-25"), Some("2026-12-25"), Some("2026-12-22")));
    assert_eq!(e["dateType"], "explicit", "填了實際發生日，排定日仍是明訂，不標實際");
    assert_eq!(e["formal"], true);
    let r = of_kind(&v, "billReceived");
    assert_eq!((r[0]["dateType"].as_str(), r[0]["formal"].as_bool()), (Some("actual"), Some(false)), "真實收件：實際、不發通知");
    let p = on(&v, "billExpected", "2027-01-25");
    assert_eq!((p[0]["dateType"].as_str(), p[0]["formal"].as_bool()), (Some("planned"), Some(false)), "B03 推算＝planned：{v}");
    // 唯讀角色：讀到同樣的排定／實際分列。
    let viewer = app.member(org, "性質唯讀者", Some("energy:viewer")).await;
    let rv = expect_status!(app.get(&viewer, &app.e(org, "/calendar-feed?from=2026-12-01&to=2026-12-31")).await, 200);
    let e = rv["items"].as_array().unwrap().iter().find(|i| i["eventId"] == eid).unwrap_or_else(|| panic!("{rv}"));
    assert_eq!((e["scheduledDate"].as_str(), e["occurredOn"].as_str(), e["dateType"].as_str()), (Some("2026-12-25"), Some("2026-12-22"), Some("explicit")));
}
