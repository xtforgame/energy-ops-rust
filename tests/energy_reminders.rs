//! 卡 E S2：檢查器核心規則 —— 工作天（假日＋補班）、事前提醒／逾期／隔天再提醒／同日不重發／記實際發生後停。

use crate::support::TestApp;
use chrono::{Datelike, NaiveDate, Weekday};
use eo_energy::reminders::check::{is_workday, run_check};

/// 從 `from` 往後找到第一個「是不是週末」符合 `weekend` 的日期（不猜死某年某月是星期幾）。
fn find_day(from: NaiveDate, weekend: bool) -> NaiveDate {
    let mut d = from;
    loop {
        let is_weekend = matches!(d.weekday(), Weekday::Sat | Weekday::Sun);
        if is_weekend == weekend {
            return d;
        }
        d = d.succ_opt().unwrap();
    }
}

#[actix_web::test]
async fn workday_respects_holidays_and_makeup_days() {
    let app = TestApp::new().await;
    let (_owner, org) = app.energy_org("e1-org").await;
    let base = NaiveDate::from_ymd_opt(2026, 6, 1).unwrap();

    let weekday = find_day(base, false);
    let weekend = find_day(base, true);
    let holiday_on_weekday = find_day(weekday, false); // 另一個平日，拿來當「國定假日」
    let makeup_on_weekend = find_day(weekend, true); // 另一個週末，拿來當「補班日」

    {
        let mut tx = app.core.pool.begin().await.unwrap();
        // 平日不特別設 → 照週曆算：上班。
        assert!(is_workday(&mut tx, org, weekday).await.unwrap(), "平日沒設假日表應該上班");
        // 週末不特別設 → 照週曆算：休假。
        assert!(!is_workday(&mut tx, org, weekend).await.unwrap(), "週末沒設假日表應該休假");
    }

    app.exec_sql(&format!(
        "INSERT INTO tbl_energy_holiday (organization_id, day, name, is_workday) VALUES ({org}, '{holiday_on_weekday}', '國定假日（測試）', false)"
    ))
    .await;
    app.exec_sql(&format!(
        "INSERT INTO tbl_energy_holiday (organization_id, day, name, is_workday) VALUES ({org}, '{makeup_on_weekend}', '補班日（測試）', true)"
    ))
    .await;

    let mut tx = app.core.pool.begin().await.unwrap();
    // 假日表標成國定假日的平日：改休假。
    assert!(!is_workday(&mut tx, org, holiday_on_weekday).await.unwrap(), "假日表的國定假日應該休假，即使它本來是平日");
    // 假日表標成補班日的週末：改上班。
    assert!(is_workday(&mut tx, org, makeup_on_weekend).await.unwrap(), "假日表的補班日應該上班，即使它本來是週末");
}

#[actix_web::test]
async fn run_check_upcoming_overdue_repeat_and_stop() {
    let app = TestApp::new().await;
    let (owner, org) = app.energy_org("e2-org").await;
    let ctx = app.ctx(&owner, org).await;

    // 規則：提前 3 天提醒、逾期後每 1 天再提醒（日曆天，方便寫死日期斷言）。
    app.exec_sql(&format!(
        "INSERT INTO tbl_energy_reminder_rule (organization_id, kind, lead_days, repeat_days, business_days, enabled)
         VALUES ({org}, 'installmentDue', 3, 1, false, true)"
    ))
    .await;
    let event_id: i64 = sqlx::query_scalar(
        "INSERT INTO tbl_energy_calendar_event (organization_id, event_date, kind, title, status)
         VALUES ($1, '2026-03-10', 'installmentDue', '測試事件', 'pending') RETURNING id",
    )
    .bind(org)
    .fetch_one(&app.core.pool)
    .await
    .unwrap();

    let day = |s: &str| NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap();
    let status_of = |app: &TestApp, id: i64| {
        let pool = app.core.pool.clone();
        async move { sqlx::query_scalar::<_, String>("SELECT status FROM tbl_energy_calendar_event WHERE id = $1").bind(id).fetch_one(&pool).await.unwrap() }
    };

    // 1) 事前提醒：3 月 7 日（3 月 10 日前 3 個日曆天）第一次發「即將到期」。
    let mut tx = app.core.pool.begin().await.unwrap();
    let r1 = run_check(&mut tx, &ctx, day("2026-03-07")).await.unwrap();
    tx.commit().await.unwrap();
    assert_eq!(r1["notifications"], 1, "事前提醒第一次要發 1 筆");
    assert_eq!(status_of(&app, event_id).await, "pending");

    // 2) 同一天重跑：不重發。
    let mut tx = app.core.pool.begin().await.unwrap();
    let r2 = run_check(&mut tx, &ctx, day("2026-03-07")).await.unwrap();
    tx.commit().await.unwrap();
    assert_eq!(r2["notifications"], 0, "同一天重跑不該再發一次事前提醒");

    // 3) 3 月 11 日（次日）：轉逾期，發第一筆逾期通知。
    let mut tx = app.core.pool.begin().await.unwrap();
    let r3 = run_check(&mut tx, &ctx, day("2026-03-11")).await.unwrap();
    tx.commit().await.unwrap();
    assert_eq!(status_of(&app, event_id).await, "overdue", "過了預定日還沒記實際發生要轉逾期");
    assert_eq!(r3["notifications"], 1, "逾期第一次要發 1 筆");

    // 4) 同一天（3/11）重跑：還沒到下一次提醒的日子，不重發。
    let mut tx = app.core.pool.begin().await.unwrap();
    let r4 = run_check(&mut tx, &ctx, day("2026-03-11")).await.unwrap();
    tx.commit().await.unwrap();
    assert_eq!(r4["notifications"], 0, "同一天不該重發逾期通知");

    // 5) 3 月 12 日（隔天）：repeat_days=1，再發一次（隔天再提醒）。
    let mut tx = app.core.pool.begin().await.unwrap();
    let r5 = run_check(&mut tx, &ctx, day("2026-03-12")).await.unwrap();
    tx.commit().await.unwrap();
    assert_eq!(r5["notifications"], 1, "隔天再提醒要發 1 筆");

    // 6) 記了實際發生日之後：不再提醒，即使隔天又跑了。
    app.exec_sql(&format!("UPDATE tbl_energy_calendar_event SET occurred_on = '2026-03-12', status = 'done' WHERE id = {event_id}")).await;
    let mut tx = app.core.pool.begin().await.unwrap();
    let r6 = run_check(&mut tx, &ctx, day("2026-03-13")).await.unwrap();
    tx.commit().await.unwrap();
    assert_eq!(r6["notifications"], 0, "記了實際發生之後不該再發提醒");
}
#[actix_web::test]
async fn explicit_bill_schedule_matches_period_and_reconciles_contract_edits() {
    use serde_json::json;
    use crate::support::energy::date;
    let app=TestApp::new().await;
    let (user,org)=app.energy_org("reminder-explicit").await;
    let ctx=app.ctx(&user,org).await;
    let owner=app.landowner(org,"地主").await;
    let sid=app.station(org,owner,"991122","有排程").await;
    let _unset=app.station(org,owner,"991123","未設定").await;
    let schedule=json!({"state":"active","intervalMonths":2,"firstDueMonth":"2026-03","firstPeriodStart":"2026-01-01","firstPeriodEnd":"2026-02-28"});
    sqlx::query("UPDATE tbl_energy_station SET data=jsonb_build_object('billReminderSchedule',$2::jsonb) WHERE id=$1").bind(sid).bind(&schedule).execute(&app.core.pool).await.unwrap();
    let contract=app.contract(org,owner,"C1","2025-01-01",Some("2026-03-25")).await;
    app.exec_sql(&format!("INSERT INTO tbl_energy_reminder_rule(organization_id,kind,enabled) VALUES ({org},'billExpected',true),({org},'contractExpiry',true)")).await;
    let mut tx=app.core.pool.begin().await.unwrap();
    run_check(&mut tx,&ctx,date("2026-03-25")).await.unwrap(); tx.commit().await.unwrap();
    assert_eq!(app.scalar_i64(&format!("SELECT count(*) FROM tbl_energy_calendar_event WHERE organization_id={org} AND kind='billExpected' AND deleted_at IS NULL")).await,1);
    // A different period issued in the same month must not satisfy the expectation.
    let wrong=app.bill(org,Some(sid),"2026-03-01","2026-03-31",None,None).await;
    app.exec_sql(&format!("UPDATE tbl_energy_bill SET issued_at='2026-03-25' WHERE id={wrong}")).await;
    let mut tx=app.core.pool.begin().await.unwrap();
    assert_eq!(run_check(&mut tx,&ctx,date("2026-03-26")).await.unwrap()["autoCompleted"],0); tx.commit().await.unwrap();
    let matching=app.bill(org,Some(sid),"2026-01-01","2026-02-28",None,None).await;
    app.exec_sql(&format!("UPDATE tbl_energy_contract SET valid_to='2027-03-25' WHERE id={contract}")).await;
    let mut tx=app.core.pool.begin().await.unwrap();
    assert_eq!(run_check(&mut tx,&ctx,date("2026-04-25")).await.unwrap()["autoCompleted"],1); tx.commit().await.unwrap();
    assert_eq!(app.scalar_i64(&format!("SELECT count(*) FROM tbl_energy_calendar_event WHERE organization_id={org} AND kind='billExpected' AND deleted_at IS NULL")).await,1,"off-cycle month must not generate bill expectation");
    assert_eq!(app.scalar_i64(&format!("SELECT count(*) FROM tbl_energy_calendar_event WHERE organization_id={org} AND kind='contractExpiry' AND event_date='2026-03-25' AND deleted_at IS NULL")).await,0);
    assert_eq!(app.scalar_i64(&format!("SELECT count(*) FROM tbl_energy_notification WHERE organization_id={org} AND deleted_at IS NULL")).await,0,"completed and superseded reminders must leave inbox");
    let batch:i64=sqlx::query_scalar("INSERT INTO tbl_energy_ingest_batch(organization_id,submitted_at) VALUES ($1,clock_timestamp()) RETURNING id").bind(org).fetch_one(&app.core.pool).await.unwrap();
    app.exec_sql(&format!("INSERT INTO tbl_energy_ingest_item(organization_id,batch_id,bill_id,status) VALUES ({org},{batch},{matching},'discarded')")).await;
    let mut tx=app.core.pool.begin().await.unwrap();
    run_check(&mut tx,&ctx,date("2026-04-26")).await.unwrap();tx.commit().await.unwrap();
    assert_eq!(app.scalar_i64(&format!("SELECT count(*) FROM tbl_energy_calendar_event WHERE organization_id={org} AND kind='billExpected' AND status='overdue' AND occurred_on IS NULL AND deleted_at IS NULL")).await,1,"discarded bill must reopen missing-bill reminder");

}

#[test]
fn bill_period_requires_explicit_valid_anchors() {
    use eo_energy::reminders::check::bill_period;
    use serde_json::json;
    let d=|s| NaiveDate::parse_from_str(s,"%Y-%m-%d").unwrap();
    assert!(bill_period(&json!({}),d("2026-03-25")).is_none());
    let mut s=json!({"state":"active","intervalMonths":2,"firstDueMonth":"2026-03","firstPeriodStart":"2026-01-01","firstPeriodEnd":"2026-02-28"});
    assert!(bill_period(&s,d("2026-04-25")).is_none());
    assert_eq!(bill_period(&s,d("2026-05-25")),Some((d("2026-03-01"),d("2026-04-30"))));
    assert!(bill_period(&s,d("2026-01-25")).is_none());
    s["intervalMonths"]=json!(1);
    assert_eq!(bill_period(&s,d("2026-04-25")),Some((d("2026-02-01"),d("2026-03-31"))));
    s["state"]=json!("disabled"); assert!(bill_period(&s,d("2026-03-25")).is_none());
    s["state"]=json!("noExpected"); assert!(bill_period(&s,d("2026-03-25")).is_none());
}
#[actix_web::test]
async fn bill_schedule_catches_up_after_outage_without_duplicates() {
    use serde_json::json;
    use crate::support::energy::date;
    let app=TestApp::new().await;
    let (user,org)=app.energy_org("reminder-catchup").await;
    let ctx=app.ctx(&user,org).await;
    let owner=app.landowner(org,"catchup owner").await;
    let sid=app.station(org,owner,"991124","monthly").await;
    let schedule=json!({"state":"active","intervalMonths":1,"firstDueMonth":"2026-03","firstPeriodStart":"2026-02-01","firstPeriodEnd":"2026-02-28"});
    sqlx::query("UPDATE tbl_energy_station SET data=jsonb_build_object('billReminderSchedule',$2::jsonb) WHERE id=$1").bind(sid).bind(schedule).execute(&app.core.pool).await.unwrap();
    app.exec_sql(&format!("INSERT INTO tbl_energy_reminder_rule(organization_id,kind,enabled) VALUES ({org},'billExpected',true)")).await;
    let mut tx=app.core.pool.begin().await.unwrap();
    assert_eq!(run_check(&mut tx,&ctx,date("2026-03-25")).await.unwrap()["generatedEvents"],1);
    tx.commit().await.unwrap();
    // April and May checks did not run. April's receipt already exists when service returns.
    app.bill(org,Some(sid),"2026-03-01","2026-03-31",None,None).await;
    let mut tx=app.core.pool.begin().await.unwrap();
    let caught=run_check(&mut tx,&ctx,date("2026-06-26")).await.unwrap();
    assert_eq!(caught["generatedEvents"],3);
    assert_eq!(caught["autoCompleted"],1);
    assert_eq!(caught["notifications"],2,"only missing May and June should notify");
    tx.commit().await.unwrap();
    assert_eq!(app.scalar_i64(&format!("SELECT count(*) FROM tbl_energy_calendar_event WHERE organization_id={org} AND kind='billExpected' AND deleted_at IS NULL")).await,4);
    assert_eq!(app.scalar_i64(&format!("SELECT count(*) FROM tbl_energy_calendar_event WHERE organization_id={org} AND kind='billExpected' AND event_date='2026-04-25' AND status='done'")).await,1);
    let mut tx=app.core.pool.begin().await.unwrap();
    let repeated=run_check(&mut tx,&ctx,date("2026-06-26")).await.unwrap();
    assert_eq!(repeated["generatedEvents"],0);
    assert_eq!(repeated["notifications"],0);
    tx.commit().await.unwrap();
    let cursor:String=sqlx::query_scalar("SELECT data->'billReminderCursor'->>'lastMonth' FROM tbl_energy_station WHERE id=$1").bind(sid).fetch_one(&app.core.pool).await.unwrap();
    assert_eq!(cursor,"2026-06-01");
}
#[actix_web::test]
async fn background_failure_rolls_back_one_org_and_continues_next() {
    use eo_energy::reminders::check::tick_all_orgs;
    let app=TestApp::new().await;
    let (_,bad)=app.energy_org("reminder-bad-org").await;
    let (_,good)=app.energy_org("reminder-good-org").await;
    assert!(bad<good);
    for org in [bad,good] {
        let owner=app.landowner(org,"tick owner").await;
        app.contract(org,owner,"tick-contract","2025-01-01",Some("2026-01-25")).await;
        app.exec_sql(&format!("INSERT INTO tbl_energy_reminder_rule(organization_id,kind,enabled) VALUES ({org},'contractExpiry',true)")).await;
    }
    // Database fault scoped to one organization: the worker must roll back and continue.
    app.exec_sql(&format!("CREATE FUNCTION reminder_fault_{bad}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.organization_id={bad} THEN RAISE EXCEPTION 'test organization fault'; END IF; RETURN NEW; END $$")).await;
    app.exec_sql(&format!("CREATE TRIGGER reminder_fault_{bad} BEFORE INSERT ON tbl_energy_notification FOR EACH ROW EXECUTE FUNCTION reminder_fault_{bad}()")).await;
    tick_all_orgs(&app.core).await.unwrap();
    assert_eq!(app.scalar_i64(&format!("SELECT count(*) FROM tbl_energy_calendar_event WHERE organization_id={bad}")).await,0,"failed organization must roll back even its generated event");
    assert_eq!(app.scalar_i64(&format!("SELECT count(*) FROM tbl_energy_notification WHERE organization_id={good} AND deleted_at IS NULL")).await,1,"later valid organization must be processed");
    app.exec_sql(&format!("DROP TRIGGER reminder_fault_{bad} ON tbl_energy_notification")).await;
    app.exec_sql(&format!("DROP FUNCTION reminder_fault_{bad}()")).await;
    tick_all_orgs(&app.core).await.unwrap();
    assert_eq!(app.scalar_i64(&format!("SELECT count(*) FROM tbl_energy_notification WHERE organization_id={bad} AND deleted_at IS NULL")).await,1,"failed organization should recover on next pass");
    assert_eq!(app.scalar_i64(&format!("SELECT count(*) FROM tbl_energy_notification WHERE organization_id={good} AND deleted_at IS NULL")).await,1,"healthy organization remains idempotent");
}
#[actix_web::test]
async fn reenabled_schedule_and_station_restore_current_month() {
    use serde_json::json;
    use crate::support::energy::date;
    let app=TestApp::new().await;
    let (user,org)=app.energy_org("reminder-reenable").await;
    let ctx=app.ctx(&user,org).await;
    let owner=app.landowner(org,"owner").await;
    let sid=app.station(org,owner,"991125","reenabled").await;
    let schedule=json!({"state":"active","intervalMonths":1,"firstDueMonth":"2026-03","firstPeriodStart":"2026-02-01","firstPeriodEnd":"2026-02-28"});
    let endpoint=app.e(org,&format!("/bill-reminder-schedules/{sid}"));
    assert_eq!(app.put(&user,&endpoint,schedule.clone()).await.0.as_u16(),200);
    app.exec_sql(&format!("INSERT INTO tbl_energy_reminder_rule(organization_id,kind,enabled) VALUES ({org},'billExpected',true)")).await;
    let mut tx=app.core.pool.begin().await.unwrap();
    run_check(&mut tx,&ctx,date("2026-03-25")).await.unwrap();tx.commit().await.unwrap();
    for state in ["disabled","noExpected"] {
        let mut disabled=schedule.clone();disabled["state"]=json!(state);
        assert_eq!(app.put(&user,&endpoint,disabled).await.0.as_u16(),200);
        assert_eq!(app.scalar_i64(&format!("SELECT count(*) FROM tbl_energy_station WHERE id={sid} AND data ? 'billReminderCursor'")).await,0,"changing schedule must atomically clear cursor");
        let mut tx=app.core.pool.begin().await.unwrap();
        run_check(&mut tx,&ctx,date("2026-03-25")).await.unwrap();tx.commit().await.unwrap();
        assert_eq!(app.put(&user,&endpoint,schedule.clone()).await.0.as_u16(),200);
        let mut tx=app.core.pool.begin().await.unwrap();
        assert_eq!(run_check(&mut tx,&ctx,date("2026-03-25")).await.unwrap()["generatedEvents"],1);tx.commit().await.unwrap();
    }
    app.exec_sql(&format!("UPDATE tbl_energy_station SET enabled=false WHERE id={sid}")).await;
    let mut tx=app.core.pool.begin().await.unwrap();
    run_check(&mut tx,&ctx,date("2026-03-25")).await.unwrap();tx.commit().await.unwrap();
    app.exec_sql(&format!("UPDATE tbl_energy_station SET enabled=true WHERE id={sid}")).await;
    let mut tx=app.core.pool.begin().await.unwrap();
    assert_eq!(run_check(&mut tx,&ctx,date("2026-03-25")).await.unwrap()["generatedEvents"],1);tx.commit().await.unwrap();
    assert_eq!(app.scalar_i64(&format!("SELECT count(*) FROM tbl_energy_calendar_event WHERE organization_id={org} AND kind='billExpected' AND deleted_at IS NULL")).await,1);
}
#[actix_web::test]
async fn configured_bill_types_all_required_and_invalid_types_rejected() {
    use serde_json::json;
    use crate::support::energy::date;
    let app=TestApp::new().await;
    let (user,org)=app.energy_org("reminder-types").await;
    let ctx=app.ctx(&user,org).await;
    let owner=app.landowner(org,"owner").await;
    let sid=app.station(org,owner,"991126","two sources").await;
    let schedule=json!({"state":"active","intervalMonths":1,"firstDueMonth":"2026-03","firstPeriodStart":"2026-02-01","firstPeriodEnd":"2026-02-28","expectedDocTypes":["renewableSurplus","retailerSale"]});
    let endpoint=app.e(org,&format!("/bill-reminder-schedules/{sid}"));
    let mut invalid=schedule.clone();invalid["expectedDocTypes"]=json!(["guessedType"]);
    assert_eq!(app.put(&user,&endpoint,invalid).await.0.as_u16(),400);
    assert_eq!(app.put(&user,&endpoint,schedule).await.0.as_u16(),200);
    app.exec_sql(&format!("INSERT INTO tbl_energy_reminder_rule(organization_id,kind,enabled) VALUES ({org},'billExpected',true)")).await;
    let first=app.bill(org,Some(sid),"2026-02-01","2026-02-28",None,None).await;
    app.exec_sql(&format!("UPDATE tbl_energy_bill SET doc_type='renewableSurplus' WHERE id={first}")).await;
    let mut tx=app.core.pool.begin().await.unwrap();
    let result=run_check(&mut tx,&ctx,date("2026-03-25")).await.unwrap();
    assert_eq!(result["autoCompleted"],0);assert_eq!(result["notifications"],1);
    tx.commit().await.unwrap();
    let second=app.bill(org,Some(sid),"2026-02-01","2026-02-28",None,None).await;
    app.exec_sql(&format!("UPDATE tbl_energy_bill SET doc_type='consumptionDevice' WHERE id={second}")).await;
    let mut tx=app.core.pool.begin().await.unwrap();
    assert_eq!(run_check(&mut tx,&ctx,date("2026-03-25")).await.unwrap()["autoCompleted"],0);tx.commit().await.unwrap();
    // Effective manual type, not the original classification, controls fulfillment.
    app.exec_sql(&format!("UPDATE tbl_energy_bill SET doc_type='retailerSale' WHERE id={second}")).await;
    let mut tx=app.core.pool.begin().await.unwrap();
    assert_eq!(run_check(&mut tx,&ctx,date("2026-03-25")).await.unwrap()["autoCompleted"],1);tx.commit().await.unwrap();
    assert_eq!(app.scalar_i64(&format!("SELECT count(*) FROM tbl_energy_notification WHERE organization_id={org} AND deleted_at IS NULL")).await,0);
    app.exec_sql(&format!("UPDATE tbl_energy_bill SET doc_type='consumptionDevice' WHERE id={second}")).await;
    let mut tx=app.core.pool.begin().await.unwrap();
    run_check(&mut tx,&ctx,date("2026-03-26")).await.unwrap();tx.commit().await.unwrap();
    assert_eq!(app.scalar_i64(&format!("SELECT count(*) FROM tbl_energy_calendar_event WHERE organization_id={org} AND status='overdue' AND occurred_on IS NULL AND deleted_at IS NULL")).await,1);
}
