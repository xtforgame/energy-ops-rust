//! 行事曆資料流（卡 MPW84）：`GET /calendar-feed`。
//!
//! 一次回「這段日期內」的全部項目（不再 500 筆截斷）：
//! - 既有儲存事件（合約到期／續約、B03 25 日未收檢查、租金待核對／付款／憑證後補、手動事件）——提醒規則照舊；
//! - 衍生（只顯示、不寫表、不發通知、不轉逾期）：預估收單 `billForecast`、實收 `billReceived`、繳費期限 `billPaymentDue`、
//!   租金有效付款日 `rentPaymentPlanned`（申請頁的有效值與來源；只有「收信日＋10」標試算）。
//!
//! 統計與項目用同一套篩選算，畫面上的數字與展開的筆數一致。

use crate::common::{day, err, err_d, Ctx, Tx};
use crate::ingest::bills::{BillRow, BILL_COLS};
use chrono::{Duration, NaiveDate};
use eo_domain::calendar_plan::{self, BillStage, Outcome, Sample};
use eo_platform::error::ApiResult;
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap, HashSet};

/// 一次查詢最多幾天；清單跨更長的範圍由前端分段載入。
pub const MAX_RANGE_DAYS: i64 = 400;

#[derive(Debug, Default, Clone)]
pub struct Filters {
    pub station_ids: Vec<i64>,
    pub company_ids: Vec<i64>,
    pub kinds: Vec<String>,
    pub statuses: Vec<String>,
}

fn list<T: std::str::FromStr>(v: Option<&str>) -> Vec<T> {
    v.map(|s| s.split(',').filter_map(|x| x.trim().parse().ok()).collect()).unwrap_or_default()
}

impl Filters {
    pub fn parse(station: Option<&str>, company: Option<&str>, kind: Option<&str>, status: Option<&str>) -> Self {
        Filters { station_ids: list(station), company_ids: list(company), kinds: list(kind), statuses: list(status) }
    }
}

#[derive(Debug, Clone)]
struct Station {
    name: String,
    company_id: Option<i64>,
    company_name: Option<String>,
    schedule: Value,
    category: Option<String>,
    enabled: bool,
}

/// 單別的中文（行事曆標題用）。
fn doc_label(t: &str) -> &'static str {
    match t {
        "renewableSurplus" => "台電躉購（有餘電）",
        "renewableNoSurplus" => "台電躉購（電表租費）",
        "consumptionDevice" | "consumptionDeviceRental" | "consumptionBill" => "台電用電電費單",
        "electricityBill" => "台電躉購電費單",
        "retailerSale" => "售電業購售電單",
        _ => "電費單",
    }
}

fn kind_basis(kind: &str, data: &Value) -> (&'static str, String) {
    match kind {
        "billExpected" => (
            "explicit",
            format!(
                "B03 已設定首次期別與週期：每期 25 日檢查是否收到（期 {}～{}）；收到就消除，作廢重新判斷",
                data["periodStart"].as_str().unwrap_or("?"),
                data["periodEnd"].as_str().unwrap_or("?")
            ),
        ),
        "contractExpiry" => ("explicit", "合約迄日".into()),
        "contractRenewal" => ("explicit", "合約續約提醒日".into()),
        "rentPaymentDue" => ("explicit", "租金申請已存的付款日".into()),
        "rentVoucherDue" => ("explicit", "憑證後補期限（租金申請設定）".into()),
        "rentCalculationReady" => ("explicit", "租金週期結束次日起可核對".into()),
        "installmentDue" => ("explicit", "保證金期數到期日".into()),
        _ => ("explicit", "手動新增".into()),
    }
}

fn kind_next(kind: &str, status: &str) -> Value {
    let done = status == "done" || status == "cancelled";
    let label = match kind {
        "billExpected" => "確認這一期電費單是否已收到；未收向來源催件",
        "contractExpiry" => "確認續約或結案",
        "contractRenewal" => "與出租方協商續約",
        "rentPaymentDue" => "送出租金付款申請",
        "rentVoucherDue" => "向出租方收發票／收據並上傳",
        "rentCalculationReady" => "核對租金計算並確認申請資料",
        _ => "依事件內容處理",
    };
    json!({ "key": kind, "label": if done { "已完成".to_string() } else { label.to_string() }, "done": done })
}

/// 行事曆資料流本體。
pub async fn feed(tx: &mut Tx<'_>, ctx: &Ctx, from: NaiveDate, to: NaiveDate, f: &Filters) -> ApiResult<Value> {
    if to < from {
        return Err(err_d(400, "invalid_range", json!({ "from": day(from), "to": day(to) })));
    }
    if (to - from).num_days() > MAX_RANGE_DAYS {
        return Err(err_d(400, "range_too_long", json!({ "maxDays": MAX_RANGE_DAYS })));
    }
    let org = ctx.org_id();
    let today = ctx.today();
    let stations: Vec<(i64, String, Option<i64>, Option<String>, Value, Option<String>, bool)> = sqlx::query_as(
        "SELECT s.id, s.name, s.spv_payee_id, p.name, s.data, s.category, COALESCE(s.enabled, true) FROM tbl_energy_station s
           LEFT JOIN tbl_energy_landowner p ON p.id = s.spv_payee_id AND p.organization_id = s.organization_id AND p.deleted_at IS NULL
          WHERE s.organization_id = $1 AND s.deleted_at IS NULL ORDER BY s.id",
    )
    .bind(org)
    .fetch_all(&mut **tx)
    .await?;
    let stations: HashMap<i64, Station> = stations
        .into_iter()
        .map(|(id, name, cid, cname, data, category, enabled)| {
            (id, Station { name, company_id: cid, company_name: cname, schedule: data["billReminderSchedule"].clone(), category, enabled })
        })
        .collect();
    let station_ok = |sid: Option<i64>| -> bool {
        if !f.station_ids.is_empty() && !sid.is_some_and(|s| f.station_ids.contains(&s)) {
            return false;
        }
        if !f.company_ids.is_empty() {
            let cid = sid.and_then(|s| stations.get(&s)).and_then(|s| s.company_id);
            if !cid.is_some_and(|c| f.company_ids.contains(&c)) {
                return false;
            }
        }
        true
    };
    let base = |sid: Option<i64>| -> Value {
        let s = sid.and_then(|s| stations.get(&s));
        json!({ "stationId": sid, "stationName": s.map(|s| s.name.clone()),
                "companyId": s.and_then(|s| s.company_id), "companyName": s.and_then(|s| s.company_name.clone()) })
    };
    let mut items: Vec<Value> = Vec::new();
    let mut pending: Vec<Value> = Vec::new();

    // ── 1. 既有儲存事件（範圍內全部，不截斷） ──
    #[allow(clippy::type_complexity)]
    let rows: Vec<(i64, NaiveDate, String, String, String, Option<i64>, Option<String>, Option<i64>, Option<NaiveDate>, Value, Option<i64>, Option<i64>)> = sqlx::query_as(
        "SELECT e.id, e.event_date, e.kind, e.title, e.status, e.landowner_id, l.name, e.station_id, e.occurred_on, COALESCE(e.data,'{}'::jsonb),
                c.id,
                COALESCE(c.landowner_id, (SELECT cl.landowner_id FROM mn_energy_contract_landowner cl WHERE cl.contract_id = c.id AND cl.deleted_at IS NULL ORDER BY cl.id LIMIT 1))
           FROM tbl_energy_calendar_event e
           LEFT JOIN tbl_energy_landowner l ON l.id = e.landowner_id AND l.organization_id = e.organization_id AND l.deleted_at IS NULL
           LEFT JOIN tbl_energy_contract c ON c.id = e.contract_id AND c.organization_id = e.organization_id AND c.deleted_at IS NULL
          WHERE e.organization_id = $1 AND e.deleted_at IS NULL AND e.event_date BETWEEN $2 AND $3
          ORDER BY e.event_date, e.id",
    )
    .bind(org)
    .bind(from)
    .bind(to)
    .fetch_all(&mut **tx)
    .await?;
    let mut planned_rent: HashSet<String> = HashSet::new();
    let mut stored_checks: HashSet<(i64, NaiveDate)> = HashSet::new();
    for (id, date, kind, title, status, owner, owner_name, sid, occurred, data, contract, contract_owner) in rows {
        if kind == "billExpected" {
            if let Some(s) = sid {
                stored_checks.insert((s, date));
            }
        }
        if !station_ok(sid) {
            continue;
        }
        if kind == "rentPaymentDue" {
            planned_rent.insert(format!("{}:{}", data["ruleId"], data["periodStart"].as_str().unwrap_or("")));
        }
        let (date_type, basis) = kind_basis(&kind, &data);
        let mut v = base(sid);
        let o = v.as_object_mut().unwrap();
        o.insert("id".into(), json!(format!("event:{id}")));
        o.insert("eventId".into(), json!(id));
        o.insert("date".into(), json!(day(date)));
        o.insert("kind".into(), json!(kind));
        o.insert("title".into(), json!(title));
        o.insert("status".into(), json!(status));
        // 日期性質講的是「排定日」本身（明訂）；實際發生日另列 occurredOn，不把排定日改標成實際。
        o.insert("dateType".into(), json!(date_type));
        o.insert("scheduledDate".into(), json!(day(date)));
        o.insert("basis".into(), json!(basis));
        o.insert("nextStep".into(), kind_next(&kind, &status));
        o.insert("landownerId".into(), json!(owner));
        o.insert("landownerName".into(), json!(owner_name));
        o.insert("occurredOn".into(), json!(occurred.map(day)));
        o.insert("editable".into(), json!(true));
        o.insert("formal".into(), json!(true));
        o.insert("source".into(), event_source(&kind, sid, owner, contract, contract_owner));
        items.push(v);
    }

    // ── 1b. B03 未來月份的 25 日檢查（依啟用規則與案場設定推算；已有正式事件不重複；不寫表、不通知） ──
    b03_planned(tx, org, from, to, &stations, &stored_checks, &station_ok, &base, &mut items).await?;

    // ── 2. 電費單：實收、繳費期限、預估 ──
    bill_items(tx, ctx, from, to, today, &stations, &station_ok, &base, &mut items, &mut pending).await?;

    // ── 3. 租金有效付款日（只顯示，不建正式催辦） ──
    super::calendar_rent::rent_items(tx, ctx, from, to, &planned_rent, &station_ok, &base, &stations_rent_view(&stations), &mut items, &mut pending).await?;

    // ── 篩選種類／狀態，統計 ──
    for v in items.iter_mut() {
        if v.get("formal").is_none() {
            v["formal"] = json!(false);
        }
    }
    items.retain(|v| {
        (f.kinds.is_empty() || v["kind"].as_str().is_some_and(|k| f.kinds.iter().any(|x| x == k)))
            && (f.statuses.is_empty() || v["status"].as_str().is_some_and(|s| f.statuses.iter().any(|x| x == s)))
    });
    items.sort_by(|a, b| a["date"].as_str().cmp(&b["date"].as_str()).then(a["id"].as_str().cmp(&b["id"].as_str())));
    let count = |st: &[&str]| items.iter().filter(|v| v["status"].as_str().is_some_and(|s| st.contains(&s))).count();
    let stats = json!({
        "total": items.len(), "pending": count(&["pending"]), "overdue": count(&["overdue", "missed"]),
        "done": count(&["done"]), "estimated": count(&["estimated"]),
    });
    let mut companies: BTreeMap<i64, String> = BTreeMap::new();
    for s in stations.values() {
        if let (Some(c), Some(n)) = (s.company_id, &s.company_name) {
            companies.insert(c, n.clone());
        }
    }
    let mut station_opts: Vec<Value> = stations.iter().map(|(id, s)| json!({ "id": id, "name": s.name, "companyId": s.company_id })).collect();
    station_opts.sort_by(|a, b| a["name"].as_str().cmp(&b["name"].as_str()));
    // 待確認：沒有日期，不受查詢日期範圍限制；種類、狀態（一律算「待處理」）、案場、公司篩選與項目一致。
    pending.retain(|p| {
        (f.kinds.is_empty() || p["kind"].as_str().is_some_and(|k| f.kinds.iter().any(|x| x == k)))
            && (f.statuses.is_empty() || f.statuses.iter().any(|x| x == "pending"))
    });
    for p in pending.iter_mut() {
        p["status"] = json!("pending");
    }
    Ok(json!({
        "from": day(from), "to": day(to), "today": day(today), "items": items, "stats": stats, "pendingConfirm": pending, "pendingConfirmScope": "不受日期範圍限制；套用案場、公司、種類、狀態篩選",
        "options": { "companies": companies.into_iter().map(|(id, name)| json!({ "id": id, "name": name })).collect::<Vec<_>>(), "stations": station_opts },
        "maxRangeDays": MAX_RANGE_DAYS,
    }))
}

fn stations_rent_view(stations: &HashMap<i64, Station>) -> HashMap<i64, Option<String>> {
    stations.iter().map(|(id, s)| (*id, s.category.clone())).collect()
}

/// 每張單「有效附件的首次收信日」：只認收件批次的 `mailSources`，作廢（discarded）或刪除的附件不算，上傳日不代替。
async fn first_mail_dates(tx: &mut Tx<'_>, org: i64) -> ApiResult<HashMap<i64, NaiveDate>> {
    let rows: Vec<(i64, Option<String>)> = sqlx::query_as(
        "SELECT i.bill_id, MIN(ms->>'receivedDate')
           FROM tbl_energy_ingest_item i
           JOIN tbl_energy_ingest_batch bt ON bt.id = i.batch_id AND bt.organization_id = i.organization_id AND bt.deleted_at IS NULL
           CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(bt.data->'mailSources')='array' THEN bt.data->'mailSources' ELSE '[]'::jsonb END) ms
          WHERE i.organization_id = $1 AND i.bill_id IS NOT NULL AND i.deleted_at IS NULL AND i.status <> 'discarded'
          GROUP BY i.bill_id",
    )
    .bind(org)
    .fetch_all(&mut **tx)
    .await?;
    Ok(rows.into_iter().filter_map(|(id, d)| Some((id, d.as_deref().and_then(crate::ingest::mail_dates::day)?))).collect())
}

#[allow(clippy::too_many_arguments)]
async fn bill_items(
    tx: &mut Tx<'_>,
    ctx: &Ctx,
    from: NaiveDate,
    to: NaiveDate,
    today: NaiveDate,
    stations: &HashMap<i64, Station>,
    station_ok: &dyn Fn(Option<i64>) -> bool,
    base: &dyn Fn(Option<i64>) -> Value,
    items: &mut Vec<Value>,
    pending: &mut Vec<Value>,
) -> ApiResult<()> {
    let org = ctx.org_id();
    let mail = first_mail_dates(tx, org).await?;
    let bills: Vec<BillRow> = sqlx::query_as(&format!(
        "SELECT {BILL_COLS} FROM tbl_energy_bill b WHERE b.organization_id = $1 AND b.deleted_at IS NULL
           AND NOT (COALESCE(b.data,'{{}}'::jsonb) ? 'supersededByRecognitionBillId')
           AND (NOT EXISTS (SELECT 1 FROM tbl_energy_ingest_item i WHERE i.organization_id=b.organization_id AND i.bill_id=b.id)
                OR EXISTS (SELECT 1 FROM tbl_energy_ingest_item i WHERE i.organization_id=b.organization_id AND i.bill_id=b.id AND i.deleted_at IS NULL AND i.status<>'discarded'))
         ORDER BY b.id"
    ))
    .bind(org)
    .fetch_all(&mut **tx)
    .await?;
    let invoices: HashMap<i64, NaiveDate> = sqlx::query_as::<_, (i64, chrono::DateTime<chrono::Utc>)>(
        "SELECT invoice_bill_id, MIN(created_at) FROM tbl_energy_attachment WHERE organization_id=$1 AND invoice_bill_id IS NOT NULL
           AND deleted_at IS NULL AND status='active' GROUP BY invoice_bill_id",
    )
    .bind(org)
    .fetch_all(&mut **tx)
    .await?
    .into_iter()
    .map(|(id, at)| (id, (at + Duration::hours(8)).date_naive()))
    .collect();
    let ef: HashMap<i64, String> = sqlx::query_as::<_, (i64, String)>(
        "SELECT DISTINCT ON ((payload->>'billId')::bigint) (payload->>'billId')::bigint, state FROM tbl_energy_ef_task
          WHERE organization_id=$1 AND payload->>'billId' ~ '^[0-9]+$' AND state NOT IN ('superseded','cancelled')
          ORDER BY (payload->>'billId')::bigint, id DESC",
    )
    .bind(org)
    .fetch_all(&mut **tx)
    .await?
    .into_iter()
    .collect();

    // 電號：單上原始電號正規化優先；沒有就用比對到的電號（station_meter_id）查回電號。兩者都沒有＝未能辨識，不進預估分組。
    let meters: HashMap<i64, String> = sqlx::query_as::<_, (i64, Option<String>)>(
        "SELECT id, customer_number FROM tbl_energy_station_meter WHERE organization_id=$1",
    )
    .bind(org)
    .fetch_all(&mut **tx)
    .await?
    .into_iter()
    .filter_map(|(id, cn)| Some((id, eo_domain::business_key::normalize_customer_number(cn.as_deref())?)))
    .collect();
    // 合併開票：同一原始轉供單（同附件、同一組電號）只開一張發票，主單＝最小 id，其他電號沿用主單。
    let mut group_leader: HashMap<i64, i64> = HashMap::new();
    {
        let mut by_group: BTreeMap<(i64, String), Vec<i64>> = BTreeMap::new();
        for b in &bills {
            if let (Some(att), Some(ms)) = (b.source_attachment_id, b.ocr_raw["meterGroup"]["meters"].as_array().filter(|m| m.len() > 1)) {
                by_group.entry((att, Value::Array(ms.clone()).to_string())).or_default().push(b.id);
            }
        }
        for ids in by_group.values() {
            let leader = *ids.iter().min().unwrap();
            for id in ids {
                group_leader.insert(*id, leader);
            }
        }
    }
    // 預估的分組：案場＋電號＋來源種類。
    let mut groups: BTreeMap<(i64, String, String), Vec<(Sample, i64)>> = BTreeMap::new();
    // 同組「這一期已有有效單」（未刪、未被辨識取代、附件未作廢；不論有沒有收信日）：跟「可否當日期樣本」（要有收信日）分開判斷。
    // 手動上傳沒有收信日的單不進樣本、也不補造實收日，但同期就不再預估「等待來信」。
    let mut arrived: HashSet<(i64, String, String, i32)> = HashSet::new();
    for b in &bills {
        let doc = b.effective_doc_type();
        let doc = doc.as_str().to_string();
        let ef_state = ef.get(&b.id).map(String::as_str);
        let leader = group_leader.get(&b.id).copied();
        let invoice_on = invoices.get(&leader.unwrap_or(b.id)).copied();
        let stage = BillStage {
            review_status: &b.review_status,
            approval_state: &b.approval_state,
            doc_type: &doc,
            invoice_on,
            ef_state,
            auto_debit: auto_debit_evidence(b),
            transfer: b.detail_fields.get("paymentBarcode").is_some_and(|v| v.as_str().is_some_and(|s| !s.trim().is_empty())),
        };
        let mut next = calendar_plan::next_step(&stage);
        let is_member = leader.is_some_and(|l| l != b.id);
        if is_member && calendar_plan::is_invoice_doc(&doc) && b.approval_state == "approved" {
            let l = leader.unwrap();
            next = json!({ "key": "invoiceByLeader", "done": true,
                "label": match invoice_on { Some(d) => format!("合併開票：已由主單 #{l} 開立（發票登錄 {d}），本電號不另開"), None => format!("合併開票：由主單 #{l} 開立一張發票，本電號不另催") } });
        }
        let done = next["done"] == true;
        let station_name = b.station_id.and_then(|s| stations.get(&s)).map(|s| s.name.clone()).unwrap_or_else(|| "未指認案場".into());
        let period = format!(
            "{}～{}",
            b.billing_period_start.map(day).unwrap_or_else(|| "?".into()),
            b.billing_period_end.map(day).unwrap_or_else(|| "?".into())
        );
        let received = mail.get(&b.id).copied();
        let meter = eo_domain::business_key::normalize_customer_number(b.customer_number_raw.as_deref())
            .or_else(|| b.station_meter_id.and_then(|m| meters.get(&m).cloned()));
        if let (Some(sid), Some(end), Some(meter)) = (b.station_id, b.billing_period_end, meter.as_ref()) {
            arrived.insert((sid, meter.clone(), doc.clone(), month_key(end)));
        }
        if let (Some(sid), Some(end), Some(r), Some(meter)) = (b.station_id, b.billing_period_end, received, meter) {
            // 停用或已刪的案場不出預估。
            if stations.get(&sid).is_some_and(|s| s.enabled) {
                groups.entry((sid, meter, doc.clone())).or_default().push((Sample { period_end: end, received: r }, b.id));
            }
        }
        if !station_ok(b.station_id) {
            continue;
        }
        let mut row = |date: NaiveDate, kind: &str, title: String, status: &str, date_type: &str, basis: String, step: Option<Value>| {
            let mut v = base(b.station_id);
            let o = v.as_object_mut().unwrap();
            o.insert("id".into(), json!(format!("{kind}:{}", b.id)));
            o.insert("billId".into(), json!(b.id));
            o.insert("date".into(), json!(day(date)));
            o.insert("kind".into(), json!(kind));
            o.insert("title".into(), json!(title));
            o.insert("status".into(), json!(status));
            o.insert("dateType".into(), json!(date_type));
            o.insert("basis".into(), json!(basis));
            o.insert("nextStep".into(), step.unwrap_or_else(|| next.clone()));
            o.insert("docType".into(), json!(doc));
            o.insert("period".into(), json!(period));
            o.insert("editable".into(), json!(false));
            o.insert("source".into(), json!({ "type": "energyBill", "id": b.id }));
            items.push(v);
        };
        // 天能：依開票申請的「有效」預計收款日（手填／草稿已存值優先，其次收信日＋1 個月、綠青／綠順申請月底例外）
        // 判定是否落在查詢區間——不以收件日硬截，也不要求一定有收信日。開票（含登錄發票）不等於收款，登錄後仍顯示。
        // 合併電號只看主單。算不出、也沒有已存值：列待確認，不猜。
        if calendar_plan::is_invoice_doc(&doc) && !is_member && b.approval_state == "approved" {
            if let Ok(app) = crate::ingest::handlers::application_variant(tx, ctx, b.id, "primary").await {
                if app["invoiceSop"]["key"] == "tianneng_invoice" {
                    let field_of = |k: &str| app["fields"].as_array().and_then(|fs| fs.iter().find(|f| f["key"] == k)).cloned().unwrap_or(Value::Null);
                    let field = field_of("expectedReceiptDate");
                    // 已開票、但申請日只是「今天」的系統預設、預計收款日也沒存：月底例外會每天跟著今天移動，不當作有效日期。
                    let moving = done
                        && app["invoiceSop"]["receiptDateRule"] == "applicationMonthEnd"
                        && field_of("applicationDate")["source"].as_str().is_some_and(|s| s.starts_with("今天"))
                        && field["source"].as_str().is_some_and(|s| s.starts_with("天能開票 SOP"));
                    match field["value"].as_str().and_then(crate::common::parse_day).filter(|_| !moving) {
                        Some(d) if d >= from && d <= to => {
                            let collect = json!({ "key": "collect", "done": false,
                                "label": format!("確認天能是否入帳（開票：{}）", next["label"].as_str().unwrap_or("")) });
                            row(d, "billReceiptExpected", format!("天能預計收款（{station_name}）"), "pending", "explicit",
                                format!("{}；與開票步驟分列", field["source"].as_str().unwrap_or("開票申請預計收款日")), Some(collect));
                        }
                        Some(_) => {}
                        None => pending.push(json!({ "kind": "billReceiptExpected", "billId": b.id, "stationId": b.station_id, "stationName": station_name,
                            "title": format!("天能預計收款（{station_name}，期 {period}）"), "nextStep": next,
                            "reason": if moving { "已開票但申請日未保存，月底例外無法推算預計收款日；請在開票申請補預計收款日".to_string() }
                                      else { field["source"].as_str().unwrap_or("缺預計收款日").to_string() },
                            "source": { "type": "energyBill", "id": b.id } })),
                    }
                }
            }
        }
        match received {
            Some(r) if r >= from && r <= to => row(
                r,
                "billReceived",
                format!("已收 {}（{station_name}）", doc_label(&doc)),
                if done { "done" } else { "pending" },
                "actual",
                format!("有效附件首次收信日 {r}（計費期 {period}）"),
                None,
            ),
            Some(_) => {}
            None => {
                if !done {
                    pending.push(json!({ "kind": "billReceived", "billId": b.id, "stationId": b.station_id, "stationName": station_name,
                        "title": format!("{}（{station_name}，期 {period}）", doc_label(&doc)), "nextStep": next,
                        "reason": "沒有收信日（手動上傳或未記收信），不推定日期", "source": { "type": "energyBill", "id": b.id } }));
                }
            }
        }
        // 有收信日但下一步沒有期限（開票、校對、審核等；付款類另見下方繳費期限）：列入待確認，不推定逾期。
        if received.is_some() && !done && !calendar_plan::is_payment_doc(&doc) {
            pending.push(json!({ "kind": "billReceived", "billId": b.id, "stationId": b.station_id, "stationName": station_name,
                "title": format!("{}（{station_name}，期 {period}）", doc_label(&doc)), "nextStep": next,
                "reason": format!("下一步沒有期限（{}），不推定逾期", next["label"].as_str().unwrap_or("")), "source": { "type": "energyBill", "id": b.id } }));
        }
        // 繳費期限只依 dueDate；付款類、還沒完成的才列。
        if let Some(due) = b.due_date.filter(|_| calendar_plan::is_payment_doc(&doc) && !done) {
            if due >= from && due <= to {
                let status = if due < today { "overdue" } else { "pending" };
                row(due, "billPaymentDue", format!("繳費期限 {}（{station_name}）", doc_label(&doc)), status, "explicit", "電費單上的繳費期限（dueDate）".into(), None);
            }
        } else if received.is_some() && !done && b.due_date.is_none() && calendar_plan::is_payment_doc(&doc) {
            pending.push(json!({ "kind": "billPaymentDue", "billId": b.id, "stationId": b.station_id, "stationName": station_name,
                "title": format!("{}（{station_name}，期 {period}）", doc_label(&doc)), "nextStep": next,
                "reason": "單上沒有繳費期限，不推定逾期", "source": { "type": "energyBill", "id": b.id } }));
        }
    }

    // 預估：同組下一期起，到查詢範圍結束為止。
    for ((sid, meter, doc), rows) in groups {
        if !station_ok(Some(sid)) {
            continue;
        }
        let Some(st) = stations.get(&sid).filter(|s| s.enabled) else { continue };
        let samples: Vec<Sample> = rows.iter().map(|r| r.0).collect();
        let usable = calendar_plan::usable_samples(&samples);
        let Some(last) = usable.last().copied() else { continue };
        let interval = interval_months(&st.schedule, &usable);
        let Some(interval) = interval else {
            pending.push(json!({ "kind": "billForecast", "stationId": sid, "stationName": st.name, "title": format!("{}（{}）", doc_label(&doc), st.name),
                "nextStep": { "key": "setup", "label": "待補應收週期（月或雙月）", "done": false },
                "reason": if usable.len() == 1 { "只有 1 期收信歷史，又沒有設定應收週期（月或雙月），不猜週期、不出預估" } else { "歷史期距不一致，又沒有設定應收週期，不出預估" },
                "source": { "type": "energyStationBill", "id": sid } }));
            continue;
        };
        let mut target = last.period_end;
        for _ in 0..24 {
            let Some(next) = calendar_plan::add_period(target, interval) else { break };
            target = next;
            if arrived.contains(&(sid, meter.clone(), doc.clone(), month_key(target))) {
                continue;
            }
            match calendar_plan::forecast(&samples, target) {
                Outcome::Forecast(fc) => {
                    if fc.date > to {
                        break;
                    }
                    if fc.date < from {
                        continue;
                    }
                    let mut v = base(Some(sid));
                    let o = v.as_object_mut().unwrap();
                    o.insert("id".into(), json!(format!("billForecast:{sid}:{meter}:{doc}:{target}")));
                    o.insert("date".into(), json!(day(fc.date)));
                    o.insert("kind".into(), json!("billForecast"));
                    o.insert(
                        "title".into(),
                        json!(format!("預估收到 {}（{}{}）", doc_label(&doc), st.name, if fc.confidence == "low" { "，低信心" } else { "" })),
                    );
                    o.insert("status".into(), json!("estimated"));
                    o.insert("dateType".into(), json!("estimated"));
                    o.insert("basis".into(), json!(fc.basis));
                    o.insert("forecast".into(), fc.to_json());
                    o.insert("period".into(), json!(format!("期末 {target}")));
                    o.insert("docType".into(), json!(doc));
                    o.insert("meter".into(), json!(meter));
                    o.insert(
                        "nextStep".into(),
                        json!({ "key": "await", "label": "等待來信；收到後校對", "done": false }),
                    );
                    o.insert("editable".into(), json!(false));
                    o.insert("source".into(), json!({ "type": "energyStationBill", "id": sid }));
                    items.push(v);
                }
                Outcome::Unstable { sample_count } => {
                    pending.push(json!({ "kind": "billForecast", "stationId": sid, "stationName": st.name, "title": format!("{}（{}）", doc_label(&doc), st.name),
                        "nextStep": { "key": "check25", "label": "依 25 日檢查追蹤", "done": false },
                        "reason": format!("最近 {sample_count} 期到件月份分布不穩，不出預估"), "source": { "type": "energyStationBill", "id": sid } }));
                    break;
                }
                Outcome::NoHistory => break,
            }
        }
    }
    // 沒有任何收信歷史、也沒設定 25 日檢查的啟用案場：列待補設定。
    let with_history: HashSet<i64> = bills.iter().filter(|b| mail.contains_key(&b.id)).filter_map(|b| b.station_id).collect();
    let mut ids: Vec<&i64> = stations.keys().collect();
    ids.sort();
    for sid in ids {
        let st = &stations[sid];
        if !st.enabled || with_history.contains(sid) || st.schedule["state"] == "active" || !station_ok(Some(*sid)) || st.category.as_deref() == Some("業主自建案") {
            continue;
        }
        pending.push(json!({ "kind": "billForecast", "stationId": sid, "stationName": st.name, "title": format!("收單時程（{}）", st.name),
            "nextStep": { "key": "setup", "label": "待補收單設定（首次期別、月或雙月）", "done": false },
            "reason": "沒有收信歷史，也沒有設定 25 日檢查", "source": { "type": "energyStationBill", "id": sid } }));
    }
    Ok(())
}

/// B03 未來月份：已啟用 `billExpected` 規則、案場啟用且設定有效（首次期別、月或雙月）時，在查詢範圍內逐月推算 25 日檢查。
/// 已有正式事件（檢查器建立過）的那一天不重複；推算的不寫表、不發通知、不轉逾期。到齊判斷與檢查器相同：
/// 同案場同計費期、未作廢、`expectedDocTypes` 有設定時每一種都要有。
#[allow(clippy::too_many_arguments)]
async fn b03_planned(
    tx: &mut Tx<'_>,
    org: i64,
    from: NaiveDate,
    to: NaiveDate,
    stations: &HashMap<i64, Station>,
    stored: &HashSet<(i64, NaiveDate)>,
    station_ok: &dyn Fn(Option<i64>) -> bool,
    base: &dyn Fn(Option<i64>) -> Value,
    items: &mut Vec<Value>,
) -> ApiResult<()> {
    use chrono::Datelike;
    let rule_on: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM tbl_energy_reminder_rule WHERE organization_id=$1 AND kind='billExpected' AND enabled AND deleted_at IS NULL)",
    )
    .bind(org)
    .fetch_one(&mut **tx)
    .await?;
    if !rule_on {
        return Ok(());
    }
    let mut ids: Vec<&i64> = stations.keys().collect();
    ids.sort();
    for sid in ids {
        let st = &stations[sid];
        if !st.enabled || !station_ok(Some(*sid)) {
            continue;
        }
        let schedule = &st.schedule;
        let Some(anchor) = schedule["firstDueMonth"].as_str().and_then(|m| NaiveDate::parse_from_str(&format!("{m}-01"), "%Y-%m-%d").ok()) else { continue };
        if crate::reminders::check::bill_period(schedule, anchor).is_none() {
            continue;
        }
        let mut month = anchor.max(from.with_day(1).unwrap());
        while month <= to {
            if let Some((ps, pe)) = crate::reminders::check::bill_period(schedule, month) {
                let date = month.with_day(25).unwrap();
                if date >= from && date <= to && !stored.contains(&(*sid, date)) {
                    let bills: Vec<BillRow> = sqlx::query_as(&format!(
                        "SELECT {BILL_COLS} FROM tbl_energy_bill b WHERE b.organization_id=$1 AND b.station_id=$2 AND b.deleted_at IS NULL
                           AND b.billing_period_start=$3 AND b.billing_period_end=$4
                           AND (NOT EXISTS(SELECT 1 FROM tbl_energy_ingest_item i WHERE i.organization_id=b.organization_id AND i.bill_id=b.id)
                                OR EXISTS(SELECT 1 FROM tbl_energy_ingest_item i WHERE i.organization_id=b.organization_id AND i.bill_id=b.id AND i.deleted_at IS NULL AND i.status<>'discarded'))"
                    ))
                    .bind(org)
                    .bind(sid)
                    .bind(ps)
                    .bind(pe)
                    .fetch_all(&mut **tx)
                    .await?;
                    let have: Vec<String> = bills.iter().map(|b| b.effective_doc_type().as_str().to_string()).collect();
                    let expected: Vec<String> = schedule["expectedDocTypes"].as_array().map(|a| a.iter().filter_map(|t| t.as_str().map(String::from)).collect()).unwrap_or_default();
                    let missing: Vec<&String> = expected.iter().filter(|t| !have.contains(t)).collect();
                    let complete = !bills.is_empty() && missing.is_empty();
                    let next = if complete {
                        json!({ "key": "received", "label": "這一期已到齊", "done": true })
                    } else if !bills.is_empty() {
                        json!({ "key": "partial", "done": false, "label": format!("已收 {}；缺 {}，向來源催件",
                            have.iter().map(|t| doc_label(t)).collect::<Vec<_>>().join("、"), missing.iter().map(|t| doc_label(t)).collect::<Vec<_>>().join("、")) })
                    } else {
                        json!({ "key": "billExpected", "label": "確認這一期電費單是否已收到；未收向來源催件", "done": false })
                    };
                    let mut v = base(Some(*sid));
                    let o = v.as_object_mut().unwrap();
                    o.insert("id".into(), json!(format!("billExpectedPlan:{sid}:{date}")));
                    o.insert("date".into(), json!(day(date)));
                    o.insert("kind".into(), json!("billExpected"));
                    o.insert("title".into(), json!(format!("預期收到電費單（{}）", st.name)));
                    o.insert("status".into(), json!(if complete { "done" } else { "pending" }));
                    // 依設定推算的檢查日：性質是「推算」；是否通知另由 formal 表達（推算＝不發通知）。
                    o.insert("dateType".into(), json!("planned"));
                    o.insert("scheduledDate".into(), json!(day(date)));
                    o.insert("formal".into(), json!(false));
                    o.insert("basis".into(), json!(format!(
                        "B03 設定推算：首次 {}、每 {} 個月，25 日檢查計費期 {ps}～{pe}；正式事件由檢查器在當月建立並發通知，這筆推算不寫表、不發通知",
                        schedule["firstDueMonth"].as_str().unwrap_or("?"), schedule["intervalMonths"])));
                    o.insert("period".into(), json!(format!("{ps}～{pe}")));
                    o.insert("nextStep".into(), next);
                    o.insert("editable".into(), json!(false));
                    o.insert("source".into(), json!({ "type": "energyStationBill", "id": sid }));
                    items.push(v);
                }
            }
            let Some(n) = month.checked_add_months(chrono::Months::new(1)) else { break };
            month = n;
        }
    }
    Ok(())
}

/// 正式事件的來源入口：依實際關聯指到最相關的頁面（前端決定路由，這裡只回資源與 id）。
/// 合約到期／續約／保證金期數 → 合約（落在受款對象的合約頁籤並標示該合約）；25 日檢查 → 案場電費頁籤；
/// 租金類 → 案場租金頁籤；其他（手動等）→ 有案場給案場、只有受款對象給受款對象，都沒有就不給連結（不造假）。
pub fn event_source(kind: &str, station: Option<i64>, landowner: Option<i64>, contract: Option<i64>, contract_owner: Option<i64>) -> Value {
    match kind {
        "contractExpiry" | "contractRenewal" | "installmentDue" if contract.is_some() => {
            json!({ "type": "energyContract", "id": contract, "landownerId": contract_owner.or(landowner) })
        }
        "billExpected" if station.is_some() => json!({ "type": "energyStationBill", "id": station }),
        "rentCalculationReady" | "rentPaymentDue" | "rentVoucherDue" if station.is_some() => json!({ "type": "energyStationRent", "id": station }),
        _ => match (station, landowner) {
            (Some(s), _) => json!({ "type": "energyStation", "id": s }),
            (None, Some(l)) => json!({ "type": "energyLandowner", "id": l }),
            _ => Value::Null,
        },
    }
}

/// 期末的年月（同期比對用；期末日可能不是月底）。
fn month_key(d: NaiveDate) -> i32 {
    use chrono::Datelike;
    d.year() * 12 + d.month() as i32
}

/// 單上有明確自動扣款的欄位才算自扣（不推定）。
fn auto_debit_evidence(b: &BillRow) -> bool {
    ["paymentMethod", "autoDebit", "debitAccount"].iter().any(|k| {
        b.detail_fields.get(*k).is_some_and(|v| v == &json!(true) || v.as_str().is_some_and(|s| s.contains("扣款") || s.contains("代繳") || s == "autoDebit"))
    })
}

/// 應收週期：已設定的 B03 週期優先；否則看歷史期距（全為 1 或全為 2 個月才算）。
fn interval_months(schedule: &Value, samples: &[Sample]) -> Option<u32> {
    if schedule["state"] == "active" {
        if let Some(n) = schedule["intervalMonths"].as_u64().filter(|n| *n == 1 || *n == 2) {
            return Some(n as u32);
        }
    }
    use chrono::Datelike;
    let gaps: Vec<i32> = samples
        .windows(2)
        .map(|w| (w[1].period_end.year() * 12 + w[1].period_end.month() as i32) - (w[0].period_end.year() * 12 + w[0].period_end.month() as i32))
        .collect();
    match gaps.first() {
        // 只有一期又沒設定週期：不猜月或雙月。
        None => None,
        Some(&g) if (g == 1 || g == 2) && gaps.iter().all(|x| *x == g) => Some(g as u32),
        _ => None,
    }
}

pub fn check_dates(from: Option<NaiveDate>, to: Option<NaiveDate>) -> ApiResult<(NaiveDate, NaiveDate)> {
    match (from, to) {
        (Some(a), Some(b)) => Ok((a, b)),
        _ => Err(err(400, "range_required")),
    }
}
