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
    /// 起日在基準日之後的合約（已簽、還沒生效）。
    pub upcoming_contracts: Vec<ContractFact>,
    /// 基準日有效的地主分配。
    pub allocations: Vec<AllocationFact>,
    /// 最新版的案場租金規則（沒有就是 None）。
    pub rule: Option<RuleFact>,
    /// 合約與分配表上出現的地主（名稱與有無統編）。
    pub owners: Vec<OwnerFact>,
}

fn text(s: &Option<String>) -> Option<&str> {
    s.as_deref().map(str::trim).filter(|s| !s.is_empty())
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct OwnerFact {
    pub id: i64,
    pub name: String,
    /// 統編或身分證字號有值（付款交接依它判斷公司／個人地主，`rent_payment::station_items`）。
    pub has_tax_id: bool,
}

fn action(owner: &str, task: &str, label: &str) -> Value {
    json!({ "owner": owner, "task": task, "label": label })
}

fn lane(state: &str, label: &str, text: String, owner: &str, actions: Vec<Value>) -> Value {
    let first = actions.first().cloned();
    json!({
        "state": state, "label": label, "text": text,
        "next": { "owner": owner, "task": first.as_ref().map(|a| a["task"].clone()), "taskLabel": first.as_ref().map(|a| a["label"].clone()) },
        "actions": actions, "flags": [], "missing": [], "hints": [],
    })
}

fn push(v: &mut Value, key: &str, item: Value) {
    if let Some(a) = v[key].as_array_mut() {
        a.push(item);
    }
}

/// 兩條線＋建檔進度。生效與否由 facts 已經算好的 active／expired 決定（基準日在撈資料時用）。
pub fn assess(f: &SiteFacts) -> Value {
    let bill = bill_lane(f);
    let rent = rent_lane(f);
    let onboarding = onboarding_step(f);
    let owner_ids: Vec<i64> = f.allocations.iter().map(|a| a.landowner_id).collect();
    let contract = f.active_contracts.last().or(f.upcoming_contracts.first());
    json!({
        "stationId": f.station_id, "name": f.name, "projectCode": f.project_code, "enabled": f.enabled,
        "bill": bill, "rent": rent, "onboarding": onboarding,
        // 任務面板要帶入的已知資料（不必重選）。
        "context": {
            "contract": contract.map(|c| json!({
                "id": c.id, "contractNo": c.contract_no, "validFrom": c.valid_from, "validTo": c.valid_to,
                "billCodes": c.bill_codes, "rentCalcCode": c.rent_calc_code, "rentPayCode": c.rent_pay_code,
                "landownerIds": c.landowner_ids, "attachmentCount": c.attachment_count,
            })),
            "activeContracts": f.active_contracts.len(),
            "latestExpiredTo": f.latest_expired_to,
            "allocationOwnerIds": owner_ids,
            "owners": f.owners.iter().map(|o| json!({ "id": o.id, "name": o.name })).collect::<Vec<_>>(),
            "ruleId": f.rule.as_ref().map(|r| r.id),
            "ruleVersion": f.rule.as_ref().map(|r| r.version),
            "ruleStatus": f.rule.as_ref().map(|r| r.status.clone()),
            "meterCount": f.meter_count, "hasMainMeter": f.has_main_meter, "spvName": f.spv_name,
            "payeeUnverified": payee_differs(f),
        },
    })
}

/// 案場層 EasyFlow 交接缺口（只算沒有系統預設的欄；`eo_domain::easyflow::build_application`）。
/// 申請人、部門有已確認的預設帳號；申請日、摘要由系統產生；開票對象可由台電原單服務區處整理。
pub fn handoff_gaps(f: &SiteFacts) -> (Vec<Value>, Vec<Value>, Vec<String>) {
    let d = &f.easyflow_defaults;
    let set = |k: &str| d[k].as_str().is_some_and(|s| !s.trim().is_empty()) || d[k].is_number();
    let mut core = Vec::new();
    if text(&f.spv_name).is_none() && !set("companyName") {
        core.push(json!({ "key": "companyName", "label": "公司（持有子公司）" }));
    }
    if !set("companyCode") {
        core.push(json!({ "key": "companyCode", "label": "EasyFlow 公司代碼" }));
    }
    let payment: Vec<Value> = [("paymentMethod", "付款方式"), ("paymentTerms", "付款條件"), ("voucherStatus", "憑證狀態"), ("contractOption", "有合約／簽呈選項")]
        .iter()
        .filter(|(k, _)| !set(k))
        .map(|(k, l)| json!({ "key": k, "label": l }))
        .collect();
    let mut notes = Vec::new();
    if text(&f.invoice_counterparty).is_none() {
        notes.push("開票對象未設定：台電單會由原單服務區處帶入。".to_string());
    }
    (core, payment, notes)
}

pub fn bill_lane(f: &SiteFacts) -> Value {
    let collect = if f.meter_count == 0 {
        json!({ "state": "waitBill", "label": "等第一張單", "text": "尚無電號：第一張電費單到件時，收單人在「待指認」選這個案場，系統就把電號記到案場。" })
    } else {
        json!({ "state": "ready", "label": "可以", "text": format!("電號表 {} 筆：電費單會自動配對到這個案場，可送審（台電／天能審核組）。", f.meter_count) })
    };
    let (core, payment, notes) = handoff_gaps(f);
    let all: Vec<Value> = core.iter().chain(payment.iter()).cloned().collect();
    let handoff = if all.is_empty() {
        json!({ "state": "ready", "label": "資料齊", "short": "", "text": "EasyFlow 交接需要的案場預設都已設定。", "missing": [], "notes": notes })
    } else {
        let names: Vec<&str> = all.iter().filter_map(|m| m["label"].as_str()).collect();
        let pay_note = if payment.is_empty() { String::new() } else { "（付款方式等 4 項只有付款類單據需要）".into() };
        let mut short: Vec<String> = core.iter().filter_map(|m| m["label"].as_str().map(String::from)).collect();
        if !payment.is_empty() { short.push(format!("付款類 {} 欄", payment.len())); }
        json!({ "state": "todo", "label": format!("缺 {} 項", all.len()), "short": short.join("、"),
                "text": format!("案場預設缺：{}{}。未補時，每張單開 EasyFlow 前要逐張填。", names.join("、"), pay_note),
                "missing": all, "notes": notes })
    };
    // Q1：使用者裁定要有電費代號才跑，但現行送審不看代號；這裡只標「自動流程綁定」還缺什麼，不當閘門。
    let mut auto_missing = Vec::new();
    if f.active_contracts.is_empty() {
        auto_missing.push(json!({ "key": "contract", "label": "生效合約" }));
    } else if f.active_contracts.iter().all(|c| c.bill_codes.is_empty()) {
        auto_missing.push(json!({ "key": "billCode", "label": "電費代號" }));
    }
    if !f.has_main_meter {
        auto_missing.push(json!({ "key": "mainMeter", "label": "主電號" }));
    }
    let auto_flow = json!({
        "text": if auto_missing.is_empty() { "電費代號與主電號都有：存合約時會自動建立工作流綁定。".to_string() }
                else { format!("自動流程綁定缺：{}（現行電費送審不需要；依代號自動建立工作流綁定才需要）。",
                    auto_missing.iter().filter_map(|m| m["label"].as_str()).collect::<Vec<_>>().join("、")) },
        "missing": auto_missing,
    });
    let mut actions = Vec::new();
    if !all.is_empty() {
        actions.push(action("builder", "easyflow", "補 EasyFlow 預設"));
    }
    if !f.active_contracts.is_empty() && f.active_contracts.iter().all(|c| c.bill_codes.is_empty()) {
        actions.push(action("builder", "billCode", "補電費代號"));
    }
    let mut out = if collect["state"] == "waitBill" {
        let mut acts = vec![action("collector", "pendingMatch", "看待指認電費單")];
        acts.extend(actions);
        lane("waitBill", "等單", "等第一張電費單；到件後由收單人指認。".into(), "collector", acts)
    } else if !all.is_empty() {
        lane("todo", "要補", format!("可收單送審；付款交接缺 {} 項。", all.len()), "builder", actions)
    } else {
        lane("ready", "可跑", "可收單送審，交接資料齊；下一張單到件即走。".into(), "collector", actions)
    };
    out["collect"] = collect;
    out["handoff"] = handoff;
    out["autoFlow"] = auto_flow;
    out["missing"] = json!(all);
    out
}

/// Q11：生效合約掛的地主（出租方）與有效分配表的地主（土地所有權人）不是同一批人。
pub fn payee_differs(f: &SiteFacts) -> bool {
    let mut contract: Vec<i64> = f.active_contracts.iter().flat_map(|c| c.landowner_ids.iter().copied()).collect();
    let mut alloc: Vec<i64> = f.allocations.iter().map(|a| a.landowner_id).collect();
    contract.sort_unstable();
    contract.dedup();
    alloc.sort_unstable();
    alloc.dedup();
    !contract.is_empty() && contract != alloc
}

fn owner_names(f: &SiteFacts, ids: &[i64]) -> String {
    let mut ids = ids.to_vec();
    ids.sort_unstable();
    ids.dedup();
    ids.iter().map(|id| f.owners.iter().find(|o| o.id == *id).map(|o| o.name.clone()).unwrap_or_else(|| format!("#{id}"))).collect::<Vec<_>>().join("、")
}

pub fn rent_lane(f: &SiteFacts) -> Value {
    let self_built = f.category.as_deref() == Some("業主自建案");
    let not_applicable = self_built
        || f.rule.as_ref().is_some_and(|r| r.calculation_type.as_deref() == Some("notApplicable") || r.rent_required == Some(false))
        || f.active_contracts.iter().any(|c| c.rent_calc_code.as_deref() == Some("R-0"));
    if not_applicable {
        return lane("notApplicable", "不適用", "不需付租金（業主自建案或合約 R-0）；不影響電費流程。".into(), "system", vec![]);
    }
    if !f.enabled {
        return lane("off", "已停用", "案場停用：租金不排期（電費單仍可配對）。".into(), "builder", vec![]);
    }
    let differs = payee_differs(f);
    let contract_ids: Vec<i64> = f.active_contracts.iter().flat_map(|c| c.landowner_ids.iter().copied()).collect();
    let alloc_ids: Vec<i64> = f.allocations.iter().map(|a| a.landowner_id).collect();
    let payee_flag = json!({ "key": "payeeUnverified", "label": "受款人待核實",
        "detail": format!("合約出租方：{}；分配表土地所有權人：{}。租金付給誰要由資產管理核實，系統不代選。",
            owner_names(f, &contract_ids), if alloc_ids.is_empty() { "（無）".into() } else { owner_names(f, &alloc_ids) }) });
    let lease_missing = !f.active_contracts.is_empty() && f.active_contracts.iter().all(|c| c.attachment_count == 0)
        && f.rule.as_ref().is_none_or(|r| r.lease_status.as_deref().is_none_or(|s| s == "missing"));
    let lease_flag = json!({ "key": "leaseMissing", "label": "租約影本未附",
        "detail": "不擋試算與排期；付款交接時會列出缺租約的受款人。可在合約頁上傳。" });

    if let Some(r) = &f.rule {
        let mut out = if r.status == "confirmed" {
            let fixed = matches!(r.calculation_type.as_deref(), Some("fixed" | "areaRate"));
            if fixed {
                lane("ready", "可排期", "固定租金：週期結束自動產生「租金待核對」，不必等電費單。".into(), "rentReview", vec![])
            } else {
                // rent_schedule 只替 fixed／areaRate 排期；比例型要本期電費單，在案場租金付款頁試算。
                lane("waitBill", "等單", "比例租金：不會自動排期；本期電費單到齊後，在案場租金付款頁依單據試算。".into(), "collector", vec![])
            }
        } else {
            lane("todo", "要補", "租金規則待確認：補齊必要欄位後確認，確認前不會排期。".into(), "builder", vec![action("builder", "rentRule", "續作租金規則")])
        };
        if f.active_contracts.is_empty() {
            push(&mut out, "flags", json!({ "key": "noActiveContract", "label": "沒有生效合約",
                "detail": "規則仍照自己的效期排期；合約到期或未建時請確認是否續約。" }));
        }
        if differs { push(&mut out, "flags", payee_flag); }
        if lease_missing { push(&mut out, "flags", lease_flag); }
        if r.status == "confirmed" {
            let ids: Vec<i64> = if contract_ids.is_empty() { alloc_ids.clone() } else { contract_ids.clone() };
            let no_tax: Vec<i64> = ids.into_iter().filter(|id| f.owners.iter().any(|o| o.id == *id && !o.has_tax_id)).collect();
            if !no_tax.is_empty() {
                push(&mut out, "flags", json!({ "key": "payeeKindUnknown", "label": "受款人統編未建",
                    "detail": format!("{}：付款交接依統編判斷公司或個人地主，未建時憑證欄要人工選。", owner_names(f, &no_tax)) }));
            }
        }
        return out;
    }

    if f.active_contracts.is_empty() {
        if let Some(c) = f.upcoming_contracts.first() {
            // 合約已建、起日在未來：今天還不能排期，但可以先依這份合約建規則（規則生效日起才排）。
            let from = c.valid_from.map(|d| d.to_string()).unwrap_or_default();
            return lane("todo", "要補", format!("合約 {from} 起生效；可先建立租金規則（合約 {}），生效後才排期。", c.rent_calc_code.as_deref().unwrap_or("租金代號空")),
                "builder", vec![action("builder", "rentRule", "建立租金規則")]);
        }
        let mut out = if f.expired_contracts > 0 {
            let to = f.latest_expired_to.map(|d| d.to_string()).unwrap_or_default();
            lane("todo", "要補", format!("合約 {to} 到期，沒有接續合約。"), "builder", vec![action("builder", "contract", "補接續合約")])
        } else if f.allocations.is_empty() {
            lane("todo", "要補", "還沒有地主與合約。".into(), "builder", vec![action("builder", "landowner", "補地主"), action("builder", "contract", "補合約")])
        } else {
            lane("todo", "要補", "沒有合約。".into(), "builder", vec![action("builder", "contract", "補合約")])
        };
        push(&mut out, "hints", json!(if f.expired_contracts > 0 { "還不確定是否續約時，先問資產管理。" } else { "若這個案場不需付租金，請資產管理確認（目前系統只能把業主自建案標為不適用）。" }));
        return out;
    }
    let alloc_owners = { let mut v = alloc_ids.clone(); v.sort_unstable(); v.dedup(); v.len() };
    if alloc_owners > 1 && f.allocations.iter().any(|a| !a.has_share) {
        let mut out = lane("waitOthers", "等別人", format!("{alloc_owners} 位地主的分配比例待提供。"), "asset", vec![action("builder", "allocation", "已取得比例：補分配")]);
        if differs { push(&mut out, "flags", payee_flag); }
        return out;
    }
    if differs {
        let mut out = lane("waitOthers", "等別人", "受款人待核實：合約出租方與土地所有權人不是同一批人。".into(), "asset", vec![]);
        push(&mut out, "flags", payee_flag);
        return out;
    }
    let code = f.active_contracts.iter().find_map(|c| c.rent_calc_code.clone());
    // 租約影本只在規則建好之後（接近付款交接）才提示；建規則本身不需要它。
    lane("todo", "要補", format!("建立案場租金規則（合約 {}）。", code.as_deref().unwrap_or("租金代號空")), "builder", vec![action("builder", "rentRule", "建立租金規則")])
}

/// 首次建檔進度：只對「從沒有過合約」的案場給（有合約的案場已經走完建檔，缺什麼由兩條線講）。
pub fn onboarding_step(f: &SiteFacts) -> Value {
    if !f.active_contracts.is_empty() || f.expired_contracts > 0 || !f.upcoming_contracts.is_empty() {
        return Value::Null;
    }
    if f.allocations.is_empty() {
        return json!({ "step": 2, "of": 3, "text": "建檔第 2 步：補地主", "task": "landowner" });
    }
    json!({ "step": 3, "of": 3, "text": "建檔第 3 步：補合約", "task": "contract" })
}
