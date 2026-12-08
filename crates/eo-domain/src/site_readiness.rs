//! 案場電費／租金兩條線的就緒判定（卡 20261209-0450，依研究卡 20261209-0358 第六節）。
//!
//! 兩條線各自獨立：電費單只要配到案場與審核組就能送審，不看合約、租金規則或工作流綁定；
//! 租金排程只看「已確認的案場租金規則」，不看合約 R 代號、租約影本或電費單（固定型）。
//! 判定只照系統實際行為，不把使用者裁定但程式沒擋的事（電費代號，研究 Q1）當閘門。
//!
//! 狀態鍵：`ready`（可跑）、`waitBill`（等單）、`todo`（要補）、`waitOthers`（等別人）、`notApplicable`（不適用）。
//! 誰：`builder`（建檔，需主檔維護權）、`collector`（收單）、`asset`（資產管理）、`rentReview`（租金審核組）、`system`（排程）。
use chrono::NaiveDate;
use serde::Deserialize;
use serde_json::{json, Value};

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ContractFact {
    pub id: i64,
    pub contract_no: String,
    pub valid_from: Option<NaiveDate>,
    pub valid_to: Option<NaiveDate>,
    pub bill_codes: Vec<String>,
    pub rent_calc_code: Option<String>,
    pub rent_pay_code: Option<String>,
    pub landowner_ids: Vec<i64>,
    pub attachment_count: i64,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AllocationFact {
    pub landowner_id: i64,
    /// 比例、固定金額、面積至少一項有值。
    pub has_share: bool,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct RuleFact {
    pub id: i64,
    pub version: i64,
    pub status: String,
    pub calculation_type: Option<String>,
    pub rent_required: Option<bool>,
    pub valid_from: Option<NaiveDate>,
    pub cycle_anchor: Option<NaiveDate>,
    pub lease_status: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SiteFacts {
    pub station_id: i64,
    pub name: String,
    pub project_code: Option<String>,
    pub enabled: bool,
    pub category: Option<String>,
    pub meter_count: i64,
    pub has_main_meter: bool,
    pub spv_name: Option<String>,
    /// `data.easyflowDefaults`（物件；沒設是空物件）。
    pub easyflow_defaults: Value,
    pub invoice_counterparty: Option<String>,
    /// 基準日生效的合約（合約起訖與案場對合約起訖都涵蓋基準日）。
    pub active_contracts: Vec<ContractFact>,
    /// 掛在案場上、迄日早於基準日的合約份數，與其中最晚的迄日。
    pub expired_contracts: i64,
    pub latest_expired_to: Option<NaiveDate>,
    /// 基準日有效的地主分配。
    pub allocations: Vec<AllocationFact>,
    /// 最新版的案場租金規則（沒有就是 None）。
    pub rule: Option<RuleFact>,
}

#[allow(dead_code)]
fn text(s: &Option<String>) -> Option<&str> {
    s.as_deref().map(str::trim).filter(|s| !s.is_empty())
}

fn lane(state: &str, label: &str, text: String, owner: &str, task: Option<&str>, task_label: Option<&str>) -> Value {
    json!({
        "state": state, "label": label, "text": text,
        "next": { "owner": owner, "task": task, "taskLabel": task_label },
        "flags": [], "missing": [],
    })
}

/// 兩條線＋建檔進度。`today` 只用來寫到期文字，生效與否由 facts 已經算好的 active／expired 決定。
pub fn assess(f: &SiteFacts) -> Value {
    let bill = bill_lane(f);
    let rent = rent_lane(f);
    let onboarding = onboarding_step(f);
    json!({
        "stationId": f.station_id, "name": f.name, "projectCode": f.project_code, "enabled": f.enabled,
        "bill": bill, "rent": rent, "onboarding": onboarding,
    })
}

pub fn bill_lane(f: &SiteFacts) -> Value {
    if f.meter_count == 0 {
        return lane("waitBill", "等單", "尚無電號：第一張電費單到件時，由收單人在「待指認」選這個案場，系統會把電號記到案場。".into(), "collector", None, None);
    }
    lane("ready", "可收單送審", format!("電號表 {} 筆：電費單自動配對，可送審。", f.meter_count), "collector", None, None)
}

pub fn rent_lane(f: &SiteFacts) -> Value {
    if let Some(r) = &f.rule {
        if r.status == "confirmed" {
            let fixed = matches!(r.calculation_type.as_deref(), Some("fixed" | "areaRate"));
            return if fixed {
                lane("ready", "可排期", "固定租金：週期結束自動產生「租金待核對」，不必等電費單。".into(), "rentReview", None, None)
            } else {
                lane("waitBill", "等單", "比例租金：週期結束後需本期電費單度數。".into(), "collector", None, None)
            };
        }
        return lane("todo", "要補", "租金規則待確認：補齊後確認。".into(), "builder", Some("rentRule"), Some("續作租金規則"));
    }
    if f.active_contracts.is_empty() {
        return lane("todo", "要補", "沒有生效合約。".into(), "builder", Some("contract"), Some("補合約"));
    }
    lane("todo", "要補", "建立案場租金規則。".into(), "builder", Some("rentRule"), Some("建立租金規則"))
}

/// 首次建檔進度：只對「從沒有過合約」的案場給（有合約的案場已經走完建檔，缺什麼由兩條線講）。
pub fn onboarding_step(f: &SiteFacts) -> Value {
    if !f.active_contracts.is_empty() || f.expired_contracts > 0 {
        return Value::Null;
    }
    if f.allocations.is_empty() {
        return json!({ "step": 2, "of": 3, "text": "建檔第 2 步：補地主", "task": "landowner" });
    }
    json!({ "step": 3, "of": 3, "text": "建檔第 3 步：補合約", "task": "contract" })
}
