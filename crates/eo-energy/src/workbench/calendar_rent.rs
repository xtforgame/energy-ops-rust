//! 行事曆的租金付款日（卡 MPW84）：直接用租金申請頁的**有效付款日與來源**（草稿＞案場設定＞明訂日期＞
//! 來源附件各自首次收信日中最晚者＋10 日曆天）。只顯示，不寫事件表、不發通知（原提醒規則照舊由
//! `rent_schedule` 對「已存草稿付款日」建 `rentPaymentDue`）。只有「收信日＋10」標試算；缺日期列待確認。
//! Q-21、Q-22、Q-54 未定的條件不補固定天數。

use crate::common::{day, parse_day, Ctx, Tx};
use chrono::NaiveDate;
use eo_platform::error::ApiResult;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

/// `fieldSources.paymentDate` → （日期種類、依據文字、是否試算）。
pub fn payment_basis(source: &str, item: &Value) -> (&'static str, String, bool) {
    match source {
        "draft" | "draftSaved" | "systemSaved" | "stationDefaultSaved" => ("explicit", "租金申請已存的付款日（本期草稿）".into(), false),
        "stationDefault" => ("explicit", "案場 EasyFlow 預設付款日".into(), false),
        "system" if item["paymentDate"].is_string() => ("explicit", "合約／租金規則明訂的付款日".into(), false),
        "system" => {
            let ev = item["mailDateEvidence"].as_array().map(|a| {
                a.iter().map(|e| format!("附件 {} 首次收信 {}", e["attachmentId"], e["receivedDate"].as_str().unwrap_or("?"))).collect::<Vec<_>>().join("、")
            });
            (
                "trial",
                format!(
                    "試算：來源附件各自首次收信日中最晚者 {} ＋10 日曆天{}",
                    item["mailReceivedDate"].as_str().unwrap_or("?"),
                    ev.map(|s| format!("（{s}）")).unwrap_or_default()
                ),
                true,
            )
        }
        _ => ("explicit", format!("租金申請付款日（來源 {source}）"), false),
    }
}

#[allow(clippy::too_many_arguments)]
pub async fn rent_items(
    tx: &mut Tx<'_>,
    ctx: &Ctx,
    from: NaiveDate,
    to: NaiveDate,
    planned: &HashSet<String>,
    station_ok: &dyn Fn(Option<i64>) -> bool,
    base: &dyn Fn(Option<i64>) -> Value,
    categories: &HashMap<i64, Option<String>>,
    items: &mut Vec<Value>,
    pending: &mut Vec<Value>,
) -> ApiResult<()> {
    let org = ctx.org_id();
    // 與 rent_schedule 同一組範圍：有已確認租金規則、啟用、非業主自建案。
    let sids: Vec<i64> = sqlx::query_scalar(
        "SELECT DISTINCT r.station_id FROM tbl_energy_station_rent_rule r JOIN tbl_energy_station s ON s.id=r.station_id AND s.organization_id=r.organization_id
          WHERE r.organization_id=$1 AND r.status='confirmed' AND s.enabled AND s.deleted_at IS NULL AND COALESCE(r.rule->>'rentRequired','true')<>'false'
          ORDER BY r.station_id",
    )
    .bind(org)
    .fetch_all(&mut **tx)
    .await?;
    for sid in sids {
        if !station_ok(Some(sid)) || categories.get(&sid).and_then(|c| c.as_deref()) == Some("業主自建案") {
            continue;
        }
        let station: Option<Value> = sqlx::query_scalar(
            "SELECT jsonb_build_object('id',id,'name',name,'customerNumber',customer_number,'data',data) FROM tbl_energy_station WHERE id=$1 AND organization_id=$2",
        )
        .bind(sid)
        .bind(org)
        .fetch_optional(&mut **tx)
        .await?;
        let Some(station) = station else { continue };
        let mut rows = crate::ingest::rent_payment::station_items(&ctx.core, org, sid, &station, None).await?;
        crate::ingest::rent_cases::decorate_items(ctx, sid, &station, &mut rows).await?;
        let name = station["name"].as_str().unwrap_or("");
        for it in rows {
            let start = it["periodStart"].as_str().unwrap_or("").to_string();
            let end = it["periodEnd"].as_str().unwrap_or("").to_string();
            let key = format!("{}:{}", it["ruleId"], start);
            let app = &it["application"];
            let ef_done = matches!(it["efTask"]["state"].as_str(), Some("submitted" | "closed"));
            let title = format!("{name} 租金付款（{start}～{end}）");
            let link = json!({ "type": "energyStationRent", "id": sid });
            let Some(date) = app["fields"]["paymentDate"].as_str().and_then(parse_day) else {
                // 期間已結束才需要付款日；未結束的週期還不用列。
                if !ef_done && parse_day(&end).is_some_and(|e| e < ctx.today()) {
                    pending.push(json!({ "kind": "rentPaymentPlanned", "stationId": sid, "stationName": name, "title": title,
                        "nextStep": { "key": "rentDate", "label": "補付款日或來源附件收信日", "done": false },
                        "reason": "缺付款日：沒有草稿、案場設定、明訂日期，也沒有來源附件收信日（不補固定天數）", "source": link }));
                }
                continue;
            };
            // 已存草稿的付款日由正式事件 rentPaymentDue 顯示，不重複。
            if planned.contains(&key) || date < from || date > to {
                continue;
            }
            let source = app["fieldSources"]["paymentDate"].as_str().unwrap_or("");
            let (date_type, basis, trial) = payment_basis(source, &it);
            let mut v = base(Some(sid));
            let o = v.as_object_mut().unwrap();
            o.insert("id".into(), json!(format!("rentPaymentPlanned:{sid}:{key}")));
            o.insert("date".into(), json!(day(date)));
            o.insert("kind".into(), json!("rentPaymentPlanned"));
            o.insert("title".into(), json!(if trial { format!("{title}（試算）") } else { title }));
            o.insert("status".into(), json!(if ef_done { "done" } else if trial { "estimated" } else { "pending" }));
            o.insert("dateType".into(), json!(date_type));
            o.insert("basis".into(), json!(basis));
            o.insert("paymentDateSource".into(), json!(source));
            o.insert("trial".into(), json!(trial));
            o.insert("period".into(), json!(format!("{start}～{end}")));
            o.insert(
                "nextStep".into(),
                if ef_done {
                    json!({ "key": "rentPaid", "label": "EF 付款申請已送出", "done": true })
                } else if app["state"] == "dataConfirmed" {
                    json!({ "key": "rentSubmit", "label": "資料已確認：送出租金付款申請", "done": false })
                } else {
                    json!({ "key": "rentConfirm", "label": "核對租金並確認申請資料", "done": false })
                },
            );
            o.insert("editable".into(), json!(false));
            o.insert("source".into(), link);
            items.push(v);
        }
    }
    Ok(())
}
