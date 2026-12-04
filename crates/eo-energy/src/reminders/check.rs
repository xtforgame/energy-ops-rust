//! 檢查器核心（卡 E S2）：工作天、三種事件產生器、事前提醒／逾期／隔天再提醒、冪等。
//! 背景迴圈照 `ingest/recognition.rs:540-552` 的 `spawn_background` 抄。
//!
//! 規則參數（`tbl_energy_reminder_rule`）全部允許空值：沒有列、或列存在但 `enabled=false`，
//! 一律視為「那一種提醒不發」——但事件本身仍然會依日期轉成 `overdue`（那是事件的事實，不是提醒設定）。

use crate::common::{day, Ctx, Tx};
use chrono::{Datelike, Duration, NaiveDate, Weekday};
use eo_platform::core::CoreRef;
use eo_platform::error::ApiResult;
use serde_json::{json, Value};
use sqlx::FromRow;
use std::collections::HashMap;

#[derive(Debug, Clone, FromRow)]
pub struct RuleRow {
    pub kind: String,
    pub lead_days: Option<i32>,
    pub repeat_days: Option<i32>,
    pub business_days: bool,
    pub day_of_month: Option<i32>,
    pub enabled: bool,
}

/// 是不是工作天：假日表的日子優先（補班日 `is_workday=true` 上班、其餘假日休）；
/// 沒在假日表裡的，週六週日休，其餘上班。
pub async fn is_workday(tx: &mut Tx<'_>, org: i64, d: NaiveDate) -> ApiResult<bool> {
    let holiday: Option<bool> = sqlx::query_scalar(
        "SELECT is_workday FROM tbl_energy_holiday WHERE organization_id = $1 AND day = $2 AND deleted_at IS NULL",
    )
    .bind(org)
    .bind(d)
    .fetch_optional(&mut **tx)
    .await?;
    if let Some(is_workday) = holiday {
        return Ok(is_workday);
    }
    Ok(!matches!(d.weekday(), Weekday::Sat | Weekday::Sun))
}

/// 從 `from` 位移 `delta` 天（可正可負）；`business=true` 時只數工作天（照 `is_workday`），否則數日曆天。
pub async fn shift(tx: &mut Tx<'_>, org: i64, from: NaiveDate, delta: i64, business: bool) -> ApiResult<NaiveDate> {
    if !business {
        return Ok(from + Duration::days(delta));
    }
    let mut d = from;
    let step: i64 = if delta >= 0 { 1 } else { -1 };
    let mut remain = delta.abs();
    while remain > 0 {
        d += Duration::days(step);
        if is_workday(tx, org, d).await? {
            remain -= 1;
        }
    }
    Ok(d)
}

async fn load_rules(tx: &mut Tx<'_>, org: i64) -> ApiResult<HashMap<String, RuleRow>> {
    let rows: Vec<RuleRow> = sqlx::query_as(
        "SELECT kind, lead_days, repeat_days, business_days, day_of_month, enabled
           FROM tbl_energy_reminder_rule WHERE organization_id = $1 AND deleted_at IS NULL",
    )
    .bind(org)
    .fetch_all(&mut **tx)
    .await?;
    Ok(rows.into_iter().map(|r| (r.kind.clone(), r)).collect())
}

/// `contractExpiry`：每份有 `valid_to` 的合約到期各一筆（去重：kind+contract_id+event_date）。
async fn generate_contract_expiry(tx: &mut Tx<'_>, org: i64) -> ApiResult<i64> {
    let rows: Vec<(i64, String, NaiveDate, Option<i64>, Option<i64>)> = sqlx::query_as(
        "SELECT c.id, c.contract_no, c.valid_to, c.landowner_id,
                (SELECT station_id FROM mn_energy_contract_station cs WHERE cs.contract_id = c.id AND cs.deleted_at IS NULL ORDER BY cs.id LIMIT 1)
           FROM tbl_energy_contract c WHERE c.organization_id = $1 AND c.valid_to IS NOT NULL AND c.deleted_at IS NULL",
    )
    .bind(org)
    .fetch_all(&mut **tx)
    .await?;
    let mut n = 0i64;
    for (contract_id, contract_no, valid_to, landowner_id, station_id) in rows {
        let exists: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM tbl_energy_calendar_event
               WHERE organization_id = $1 AND kind = 'contractExpiry' AND contract_id = $2 AND event_date = $3 AND deleted_at IS NULL)",
        )
        .bind(org)
        .bind(contract_id)
        .bind(valid_to)
        .fetch_one(&mut **tx)
        .await?;
        if exists {
            continue;
        }
        sqlx::query(
            "INSERT INTO tbl_energy_calendar_event (organization_id, landowner_id, contract_id, station_id, event_date, kind, title, status)
             VALUES ($1,$2,$3,$4,$5,'contractExpiry',$6,'pending')",
        )
        .bind(org)
        .bind(landowner_id)
        .bind(contract_id)
        .bind(station_id)
        .bind(valid_to)
        .bind(format!("合約「{contract_no}」到期"))
        .execute(&mut **tx)
        .await?;
        n += 1;
    }
    Ok(n)
}

/// `contractRenewal`：每份有 `renewal_remind_on` 的合約各一筆。
async fn generate_contract_renewal(tx: &mut Tx<'_>, org: i64) -> ApiResult<i64> {
    let rows: Vec<(i64, String, NaiveDate, Option<i64>, Option<i64>)> = sqlx::query_as(
        "SELECT c.id, c.contract_no, c.renewal_remind_on, c.landowner_id,
                (SELECT station_id FROM mn_energy_contract_station cs WHERE cs.contract_id = c.id AND cs.deleted_at IS NULL ORDER BY cs.id LIMIT 1)
           FROM tbl_energy_contract c WHERE c.organization_id = $1 AND c.renewal_remind_on IS NOT NULL AND c.deleted_at IS NULL",
    )
    .bind(org)
    .fetch_all(&mut **tx)
    .await?;
    let mut n = 0i64;
    for (contract_id, contract_no, remind_on, landowner_id, station_id) in rows {
        let exists: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM tbl_energy_calendar_event
               WHERE organization_id = $1 AND kind = 'contractRenewal' AND contract_id = $2 AND event_date = $3 AND deleted_at IS NULL)",
        )
        .bind(org)
        .bind(contract_id)
        .bind(remind_on)
        .fetch_one(&mut **tx)
        .await?;
        if exists {
            continue;
        }
        sqlx::query(
            "INSERT INTO tbl_energy_calendar_event (organization_id, landowner_id, contract_id, station_id, event_date, kind, title, status)
             VALUES ($1,$2,$3,$4,$5,'contractRenewal',$6,'pending')",
        )
        .bind(org)
        .bind(landowner_id)
        .bind(contract_id)
        .bind(station_id)
        .bind(remind_on)
        .bind(format!("合約「{contract_no}」續約提醒"))
        .execute(&mut **tx)
        .await?;
        n += 1;
    }
    Ok(n)
}

/// Explicit anchors prevent guessing customer billing cadence or accounting periods.
pub fn bill_period(schedule: &Value, month: NaiveDate) -> Option<(NaiveDate, NaiveDate)> {
    if schedule["state"].as_str()? != "active" { return None; }
    let interval = schedule["intervalMonths"].as_u64()?;
    if interval != 1 && interval != 2 { return None; }
    let anchor = NaiveDate::parse_from_str(&format!("{}-01", schedule["firstDueMonth"].as_str()?), "%Y-%m-%d").ok()?;
    let delta = (month.year() - anchor.year()) * 12 + month.month() as i32 - anchor.month() as i32;
    if delta < 0 || delta % interval as i32 != 0 { return None; }
    let start = NaiveDate::parse_from_str(schedule["firstPeriodStart"].as_str()?, "%Y-%m-%d").ok()?;
    let end = NaiveDate::parse_from_str(schedule["firstPeriodEnd"].as_str()?, "%Y-%m-%d").ok()?;
    if end < start { return None; }
    let shifted_start = start.checked_add_months(chrono::Months::new(delta as u32))?;
    let mut shifted_end = end.checked_add_months(chrono::Months::new(delta as u32))?;
    // Preserve an explicitly month-end accounting boundary across February/30-day months.
    if end.succ_opt()?.month() != end.month() {
        shifted_end = shifted_end.with_day(1)?.checked_add_months(chrono::Months::new(1))?.pred_opt()?;
    }
    Some((shifted_start, shifted_end))
}

async fn reconcile_sources(tx: &mut Tx<'_>, org: i64) -> ApiResult<()> {
    sqlx::query("UPDATE tbl_energy_calendar_event e SET deleted_at=clock_timestamp() WHERE e.organization_id=$1 AND e.deleted_at IS NULL AND e.kind IN ('contractExpiry','contractRenewal') AND e.contract_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM tbl_energy_contract c WHERE c.id=e.contract_id AND c.organization_id=e.organization_id AND c.deleted_at IS NULL AND e.event_date=CASE WHEN e.kind='contractExpiry' THEN c.valid_to ELSE c.renewal_remind_on END)").bind(org).execute(&mut **tx).await?;
    let rows: Vec<(i64, NaiveDate, Value, Option<Value>, Option<bool>)> = sqlx::query_as("SELECT e.id,e.event_date,e.data,s.data,s.enabled FROM tbl_energy_calendar_event e LEFT JOIN tbl_energy_station s ON s.id=e.station_id AND s.organization_id=e.organization_id AND s.deleted_at IS NULL WHERE e.organization_id=$1 AND e.kind='billExpected' AND e.deleted_at IS NULL").bind(org).fetch_all(&mut **tx).await?;
    for (id,date,data,station,enabled) in rows {
        let valid = station.as_ref().and_then(|s| bill_period(&s["billReminderSchedule"],date)).map(|(start,end)| enabled==Some(true) && date.day()==25 && data["periodStart"]==day(start) && data["periodEnd"]==day(end)).unwrap_or(false);
        if !valid {
            sqlx::query("UPDATE tbl_energy_station SET data=data-'billReminderCursor' WHERE organization_id=$2 AND id=(SELECT station_id FROM tbl_energy_calendar_event WHERE id=$1)").bind(id).bind(org).execute(&mut **tx).await?;
            sqlx::query("UPDATE tbl_energy_calendar_event SET deleted_at=clock_timestamp() WHERE id=$1").bind(id).execute(&mut **tx).await?;
        }
    }
    Ok(())
}

async fn generate_bill_expected(tx: &mut Tx<'_>, org: i64, as_of: NaiveDate, rules: &HashMap<String, RuleRow>) -> ApiResult<i64> {
    if !rules.get("billExpected").is_some_and(|r| r.enabled) { return Ok(0); }
    // Lock each source before reading its cursor: simultaneous manual/background runs cannot duplicate events.
    let stations: Vec<(i64,String,Option<i64>,Value)> = sqlx::query_as("SELECT id,name,landowner_id,data FROM tbl_energy_station WHERE organization_id=$1 AND enabled=true AND deleted_at IS NULL ORDER BY id FOR UPDATE").bind(org).fetch_all(&mut **tx).await?;
    let through = as_of.with_day(1).unwrap();
    let mut n=0;
    for (sid,name,owner,data) in stations {
        let schedule=&data["billReminderSchedule"];
        let Some(anchor)=schedule["firstDueMonth"].as_str().and_then(|m| NaiveDate::parse_from_str(&format!("{m}-01"),"%Y-%m-%d").ok()) else {continue;};
        if bill_period(schedule,anchor).is_none() {continue;}
        let cursor=&data["billReminderCursor"];
        let mut month=if cursor["schedule"]==*schedule {
            cursor["lastMonth"].as_str().and_then(|m| NaiveDate::parse_from_str(m,"%Y-%m-%d").ok()).and_then(|m|m.checked_add_months(chrono::Months::new(1))).unwrap_or(anchor)
        } else {anchor};
        let mut processed=None;
        // Bounded catch-up; the committed cursor resumes the next batch on the next check.
        // It advances over off-cycle months too, and is reset whenever the explicit schedule changes.
        for _ in 0..120 {
            if month>through {break;}
            if let Some((start,end))=bill_period(schedule,month) {
                let event_date=month.with_day(25).unwrap();
                let exists:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM tbl_energy_calendar_event WHERE organization_id=$1 AND station_id=$2 AND kind='billExpected' AND event_date=$3 AND deleted_at IS NULL)").bind(org).bind(sid).bind(event_date).fetch_one(&mut **tx).await?;
                if !exists {
                    sqlx::query("INSERT INTO tbl_energy_calendar_event (organization_id,landowner_id,station_id,event_date,kind,title,status,data) VALUES ($1,$2,$3,$4,'billExpected',$5,'pending',$6)").bind(org).bind(owner).bind(sid).bind(event_date).bind(format!("預期收到電費單（{name}）")).bind(json!({"periodStart":day(start),"periodEnd":day(end)})).execute(&mut **tx).await?;
                    n+=1;
                }
            }
            processed=Some(month);
            let Some(next)=month.checked_add_months(chrono::Months::new(1)) else {break;};
            month=next;
        }
        if let Some(last)=processed {
            sqlx::query("UPDATE tbl_energy_station SET data=jsonb_set(data,'{billReminderCursor}',$2) WHERE id=$1").bind(sid).bind(json!({"schedule":schedule,"lastMonth":day(last)})).execute(&mut **tx).await?;
        }
    }
    Ok(n)
}

async fn auto_mark_bill_occurred(tx: &mut Tx<'_>, org: i64, as_of: NaiveDate) -> ApiResult<i64> {
    // Recompute completion, including reopening when its only source bill is discarded.
    use crate::ingest::bills::{BillRow,BILL_COLS};
    let rows:Vec<(i64,i64,Option<NaiveDate>,Value,Value)>=sqlx::query_as("SELECT e.id,e.station_id,e.occurred_on,e.data,s.data FROM tbl_energy_calendar_event e JOIN tbl_energy_station s ON s.id=e.station_id AND s.organization_id=e.organization_id WHERE e.organization_id=$1 AND e.kind='billExpected' AND e.deleted_at IS NULL").bind(org).fetch_all(&mut **tx).await?;
    let mut n=0;
    for (id,sid,occurred,event_data,station_data) in rows {
        let bills:Vec<BillRow>=sqlx::query_as(&format!("SELECT {BILL_COLS} FROM tbl_energy_bill b WHERE b.organization_id=$1 AND b.station_id=$2 AND b.deleted_at IS NULL AND b.billing_period_start::text=$3 AND b.billing_period_end::text=$4 AND (NOT EXISTS(SELECT 1 FROM tbl_energy_ingest_item i WHERE i.organization_id=b.organization_id AND i.bill_id=b.id) OR EXISTS(SELECT 1 FROM tbl_energy_ingest_item i WHERE i.organization_id=b.organization_id AND i.bill_id=b.id AND i.deleted_at IS NULL AND i.status<>'discarded'))")).bind(org).bind(sid).bind(event_data["periodStart"].as_str()).bind(event_data["periodEnd"].as_str()).fetch_all(&mut **tx).await?;
        let expected=station_data["billReminderSchedule"]["expectedDocTypes"].as_array();
        // Empty/unset retains the explicitly advertised any-valid-bill policy.
        // Configured types are AND requirements, using the same manual override/OCR precedence as bill review.
        let found=!bills.is_empty() && expected.is_none_or(|types| types.iter().all(|t|t.as_str().is_some_and(|kind|bills.iter().any(|b|b.effective_doc_type().as_str()==kind))));
        if found && occurred.is_none() {
            sqlx::query("UPDATE tbl_energy_calendar_event SET occurred_on=$2,status='done',data=data || '{\"autoCompleted\":true}'::jsonb WHERE id=$1").bind(id).bind(as_of).execute(&mut **tx).await?; n+=1;
        } else if !found && occurred.is_some() {
            sqlx::query("UPDATE tbl_energy_calendar_event SET occurred_on=NULL,status='pending',last_notified_on=NULL WHERE id=$1 AND data->>'autoCompleted'='true'").bind(id).execute(&mut **tx).await?;
        }
    }
    Ok(n)
}

/// 插一筆通知；同一事件同一種提醒同一天已經有就不重發（靠部分唯一索引 `ON CONFLICT DO NOTHING`）。回有沒有真的插入。
async fn insert_notification(tx: &mut Tx<'_>, org: i64, event_id: i64, kind: &str, notify_on: NaiveDate, message: &str) -> ApiResult<bool> {
    let id: Option<i64> = sqlx::query_scalar(
        "INSERT INTO tbl_energy_notification (organization_id, event_id, kind, message, notify_on)
         VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (event_id, kind, notify_on) WHERE deleted_at IS NULL DO NOTHING
         RETURNING id",
    )
    .bind(org)
    .bind(event_id)
    .bind(kind)
    .bind(message)
    .bind(notify_on)
    .fetch_optional(&mut **tx)
    .await?;
    Ok(id.is_some())
}

#[derive(Debug, Clone, FromRow)]
struct EventRow {
    id: i64,
    kind: String,
    event_date: NaiveDate,
    status: String,
    title: String,
    last_notified_on: Option<NaiveDate>,
}

/// 檢查器主流程：產生事件 → 自動完成 `billExpected` → 逐一判斷事前提醒／逾期／隔天再提醒。
/// 冪等：同一天跑兩次不重發（`insert_notification` 靠唯一索引；狀態轉換用 `WHERE status='pending'` 不會重複轉）。
pub async fn run_check(tx: &mut Tx<'_>, ctx: &Ctx, as_of: NaiveDate) -> ApiResult<Value> {
    let org = ctx.org_id();
    let rules = load_rules(tx, org).await?;
    let rent_periods_created = crate::ingest::rent_schedule::generate(tx, ctx, as_of).await?;
    reconcile_sources(tx, org).await?;
    let generated = generate_contract_expiry(tx, org).await?
        + generate_contract_renewal(tx, org).await?
        + generate_bill_expected(tx, org, as_of, &rules).await?;
    let auto_done = auto_mark_bill_occurred(tx, org, as_of).await?;

    sqlx::query("UPDATE tbl_energy_notification n SET deleted_at=clock_timestamp() FROM tbl_energy_calendar_event e WHERE n.event_id=e.id AND n.organization_id=$1 AND n.deleted_at IS NULL AND (e.deleted_at IS NOT NULL OR e.status='done' OR e.occurred_on IS NOT NULL)").bind(org).execute(&mut **tx).await?;
    let events: Vec<EventRow> = sqlx::query_as(
        "SELECT id, kind, event_date, status, title, last_notified_on FROM tbl_energy_calendar_event
          WHERE organization_id = $1 AND deleted_at IS NULL AND status IN ('pending','overdue') AND occurred_on IS NULL
          ORDER BY event_date ASC, id ASC",
    )
    .bind(org)
    .fetch_all(&mut **tx)
    .await?;

    let mut notifications = 0i64;
    let mut overdue_marked = 0i64;
    for ev in events {
        // 逾期是事件的事實：到期了、還是 pending、沒有實際發生 → 轉 overdue。跟有沒有規則無關。
        if ev.event_date <= as_of && ev.status == "pending" {
            sqlx::query("UPDATE tbl_energy_calendar_event SET status = 'overdue' WHERE id = $1 AND status = 'pending'")
                .bind(ev.id)
                .execute(&mut **tx)
                .await?;
            overdue_marked += 1;
        }

        // 規則沒設定（或關掉）＝那一種提醒不發；狀態轉換已經做完，不受影響。
        let Some(rule) = rules.get(&ev.kind).filter(|r| r.enabled) else { continue };

        if ev.kind == "billExpected" && ev.event_date > as_of { continue; }
        if ev.event_date > as_of {
            // 事前提醒：還沒到期，看 lead_days（工作天或日曆天），且這個事件**還沒發過** upcoming。
            if let Some(lead) = rule.lead_days {
                let threshold = shift(tx, org, ev.event_date, -(lead as i64), rule.business_days).await?;
                if as_of >= threshold {
                    let already: bool = sqlx::query_scalar(
                        "SELECT EXISTS (SELECT 1 FROM tbl_energy_notification WHERE event_id = $1 AND kind = 'upcoming' AND deleted_at IS NULL)",
                    )
                    .bind(ev.id)
                    .fetch_one(&mut **tx)
                    .await?;
                    if !already {
                        let msg = format!("「{}」即將到期（{}）", ev.title, day(ev.event_date));
                        if insert_notification(tx, org, ev.id, "upcoming", as_of, &msg).await? {
                            notifications += 1;
                        }
                    }
                }
            }
        } else {
            // 到期或已過期：第一次一定發；之後只在 as_of ≥ last_notified_on + repeat_days（隔天再提醒＝1）再發。
            let due = match ev.last_notified_on {
                None => true,
                Some(last) => match rule.repeat_days {
                    None => false,
                    Some(rep) => {
                        let next = shift(tx, org, last, rep as i64, rule.business_days).await?;
                        as_of >= next
                    }
                },
            };
            if due {
                let msg = format!("「{}」已逾期（原訂 {}）", ev.title, day(ev.event_date));
                if insert_notification(tx, org, ev.id, "overdue", as_of, &msg).await? {
                    sqlx::query("UPDATE tbl_energy_calendar_event SET last_notified_on = $2 WHERE id = $1")
                        .bind(ev.id)
                        .bind(as_of)
                        .execute(&mut **tx)
                        .await?;
                    notifications += 1;
                }
            }
        }
    }

    Ok(json!({
        "rentPeriodsCreated": rent_periods_created, "asOf": day(as_of), "generatedEvents": generated, "autoCompleted": auto_done,
        "overdueMarked": overdue_marked, "notifications": notifications,
    }))
}

/// 背景任務：每 `secs` 秒替每個組織跑一輪 `run_check(today)`。照 `recognition::spawn_background` 抄。
pub fn spawn_background(core: CoreRef, secs: u64) -> actix_web::rt::task::JoinHandle<()> {
    actix_web::rt::spawn(async move {
        let mut iv = actix_web::rt::time::interval(std::time::Duration::from_secs(secs));
        loop {
            iv.tick().await;
            match tick_all_orgs(&core).await {
                Ok(n) if n > 0 => log::info!("[energy][reminders] checked {n} orgs"),
                Ok(_) => {}
                Err(e) => log::error!("[energy][reminders] check failed: {e}"),
            }
        }
    })
}

/// Each organization commits or rolls back independently. One invalid source must not starve other organizations.
pub async fn tick_all_orgs(core: &CoreRef) -> ApiResult<usize> {
    let org_ids: Vec<i64> = sqlx::query_scalar("SELECT id FROM tbl_organization WHERE deleted_at IS NULL ORDER BY id").fetch_all(&core.pool).await?;
    let today = core.clock.today();
    let mut checked = 0;
    for org_id in org_ids {
        let result: ApiResult<()> = async {
            let ctx = Ctx::system(core, org_id);
            let mut tx = core.pool.begin().await?;
            if let Err(error) = run_check(&mut tx, &ctx, today).await {
                // Explicit rollback releases locks before the next organization starts.
                tx.rollback().await?;
                return Err(error);
            }
            tx.commit().await?;
            Ok(())
        }.await;
        match result {
            Ok(()) => checked += 1,
            Err(error) => log::error!("[energy][reminders] organization {org_id} failed; continuing other organizations: {error}"),
        }
    }
    Ok(checked)
}
