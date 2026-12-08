//! 案場兩條線就緒（卡 20261209-0450）：一次撈整個組織的現有欄位，交給 `eo_domain::site_readiness` 判定。
//! 列表、建檔首頁、案場詳情都讀這一支，判定只有一份。只讀；權限 `FLOW_VIEW`，另回 canManage／canAct 給畫面決定按鈕。
use crate::common::{Ctx, RequestMeta, Tx};
use crate::gates;
use actix_web::{web, HttpResponse};
use chrono::NaiveDate;
use eo_domain::site_readiness::{assess, AllocationFact, ContractFact, OwnerFact, RuleFact, SiteFacts};
use eo_platform::auth::CurrentUser;
use eo_platform::core::CoreRef;
use eo_platform::error::ApiResult;
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;

fn covers(from: Option<NaiveDate>, to: Option<NaiveDate>, day: NaiveDate) -> bool {
    from.is_none_or(|f| f <= day) && to.is_none_or(|t| t >= day)
}

type StationRow = (i64, String, Option<String>, bool, Option<String>, bool, Option<String>, Value, Option<String>);
type LinkRow = (i64, i64, String, NaiveDate, Option<NaiveDate>, Vec<String>, Option<String>, Option<String>, Option<NaiveDate>, Option<NaiveDate>);

/// 組織內每個案場的事實（`only` 給了就只撈那幾個）。
pub async fn site_facts(tx: &mut Tx<'_>, org: i64, today: NaiveDate, only: Option<&[i64]>) -> ApiResult<Vec<SiteFacts>> {
    let stations: Vec<StationRow> = sqlx::query_as(
        "SELECT s.id, s.name, s.project_code, s.enabled, s.category, s.customer_number IS NOT NULL,
                p.name, COALESCE(s.data->'easyflowDefaults','{}'::jsonb), NULLIF(btrim(s.data->'invoice'->>'counterpartyName'),'')
           FROM tbl_energy_station s
           LEFT JOIN tbl_energy_landowner p ON p.id = s.spv_payee_id AND p.organization_id = s.organization_id AND p.deleted_at IS NULL
          WHERE s.organization_id = $1 AND s.deleted_at IS NULL AND ($2::bigint[] IS NULL OR s.id = ANY($2))
          ORDER BY s.name ASC, s.id ASC",
    )
    .bind(org)
    .bind(only)
    .fetch_all(&mut **tx)
    .await?;
    let ids: Vec<i64> = stations.iter().map(|s| s.0).collect();
    let meters: HashMap<i64, i64> = sqlx::query_as::<_, (i64, i64)>(
        "SELECT station_id, COUNT(*) FROM tbl_energy_station_meter WHERE organization_id = $1 AND station_id = ANY($2) AND deleted_at IS NULL GROUP BY station_id",
    )
    .bind(org)
    .bind(&ids)
    .fetch_all(&mut **tx)
    .await?
    .into_iter()
    .collect();
    let links: Vec<LinkRow> = sqlx::query_as(
        "SELECT cs.station_id, c.id, c.contract_no, c.valid_from, c.valid_to, c.bill_codes, c.rent_calc_code, c.rent_pay_code, cs.valid_from, cs.valid_to
           FROM mn_energy_contract_station cs
           JOIN tbl_energy_contract c ON c.id = cs.contract_id AND c.organization_id = $1 AND c.deleted_at IS NULL
          WHERE cs.station_id = ANY($2) AND cs.deleted_at IS NULL ORDER BY c.valid_from, c.id",
    )
    .bind(org)
    .bind(&ids)
    .fetch_all(&mut **tx)
    .await?;
    let contract_ids: Vec<i64> = crate::common::uniq(links.iter().map(|l| l.1));
    let contract_owners: Vec<(i64, i64)> = sqlx::query_as(
        "SELECT contract_id, landowner_id FROM mn_energy_contract_landowner WHERE contract_id = ANY($1) AND deleted_at IS NULL ORDER BY landowner_id",
    )
    .bind(&contract_ids)
    .fetch_all(&mut **tx)
    .await?;
    let attachments: HashMap<i64, i64> = sqlx::query_as::<_, (i64, i64)>(
        "SELECT contract_id, COUNT(*) FROM tbl_energy_attachment WHERE contract_id = ANY($1) AND deleted_at IS NULL GROUP BY contract_id",
    )
    .bind(&contract_ids)
    .fetch_all(&mut **tx)
    .await?
    .into_iter()
    .collect();
    let allocations: Vec<(i64, i64, bool, Option<NaiveDate>, Option<NaiveDate>)> = sqlx::query_as(
        "SELECT station_id, landowner_id, (ratio IS NOT NULL OR fixed_amount IS NOT NULL OR land_area IS NOT NULL), valid_from, valid_to
           FROM mn_energy_landowner_station WHERE organization_id = $1 AND station_id = ANY($2) AND deleted_at IS NULL ORDER BY id",
    )
    .bind(org)
    .bind(&ids)
    .fetch_all(&mut **tx)
    .await?;
    let owner_ids: Vec<i64> = crate::common::uniq(contract_owners.iter().map(|o| o.1).chain(allocations.iter().map(|a| a.1)));
    let owners: HashMap<i64, (String, bool)> = sqlx::query_as::<_, (i64, String, bool)>(
        "SELECT id, name, NULLIF(btrim(tax_id),'') IS NOT NULL FROM tbl_energy_landowner WHERE organization_id = $1 AND id = ANY($2)",
    )
    .bind(org)
    .bind(&owner_ids)
    .fetch_all(&mut **tx)
    .await?
    .into_iter()
    .map(|r| (r.0, (r.1, r.2)))
    .collect();
    // 每個案場取最新一條規則（id 最大）；規則本身的欄位在 rule jsonb。
    let rules: HashMap<i64, (i64, i32, String, Value, Value)> = sqlx::query_as::<_, (i64, i64, i32, String, Value, Value)>(
        "SELECT DISTINCT ON (station_id) station_id, id, version, status, rule, lease_evidence FROM tbl_energy_station_rent_rule
          WHERE organization_id = $1 AND station_id = ANY($2) ORDER BY station_id, id DESC",
    )
    .bind(org)
    .bind(&ids)
    .fetch_all(&mut **tx)
    .await?
    .into_iter()
    .map(|r| (r.0, (r.1, r.2, r.3, r.4, r.5)))
    .collect();

    Ok(stations
        .into_iter()
        .map(|s| {
            let sid = s.0;
            let mine: Vec<&LinkRow> = links.iter().filter(|l| l.0 == sid).collect();
            let fact = |l: &LinkRow| ContractFact {
                id: l.1,
                contract_no: l.2.clone(),
                valid_from: Some(l.3),
                valid_to: l.4,
                bill_codes: l.5.clone(),
                rent_calc_code: l.6.clone(),
                rent_pay_code: l.7.clone(),
                landowner_ids: contract_owners.iter().filter(|o| o.0 == l.1).map(|o| o.1).collect(),
                attachment_count: attachments.get(&l.1).copied().unwrap_or(0),
            };
            let active: Vec<ContractFact> =
                mine.iter().filter(|l| covers(Some(l.3), l.4, today) && covers(l.8, l.9, today)).map(|l| fact(l)).collect();
            let expired: Vec<&&LinkRow> = mine.iter().filter(|l| l.4.is_some_and(|t| t < today)).collect();
            let upcoming: Vec<ContractFact> = mine.iter().filter(|l| l.3 > today).map(|l| fact(l)).collect();
            let rule = rules.get(&sid).map(|(id, version, status, rule, lease)| RuleFact {
                id: *id,
                version: *version as i64,
                status: status.clone(),
                calculation_type: rule["calculationType"].as_str().map(String::from),
                rent_required: rule["rentRequired"].as_bool(),
                valid_from: rule["validFrom"].as_str().and_then(crate::common::parse_day),
                cycle_anchor: rule["cycleAnchor"].as_str().and_then(crate::common::parse_day),
                lease_status: lease["status"].as_str().map(String::from),
            });
            let mut ids: Vec<i64> = active.iter().flat_map(|c| c.landowner_ids.iter().copied()).collect();
            ids.extend(allocations.iter().filter(|a| a.0 == sid).map(|a| a.1));
            let site_owners: Vec<OwnerFact> = crate::common::uniq(ids)
                .into_iter()
                .filter_map(|id| owners.get(&id).map(|(name, tax)| OwnerFact { id, name: name.clone(), has_tax_id: *tax }))
                .collect();
            SiteFacts {
                owners: site_owners,
                station_id: sid,
                name: s.1,
                project_code: s.2,
                enabled: s.3,
                category: s.4,
                has_main_meter: s.5,
                spv_name: s.6,
                easyflow_defaults: s.7,
                invoice_counterparty: s.8,
                meter_count: meters.get(&sid).copied().unwrap_or(0),
                active_contracts: active,
                expired_contracts: expired.len() as i64,
                latest_expired_to: expired.iter().filter_map(|l| l.4).max(),
                upcoming_contracts: upcoming,
                allocations: allocations
                    .iter()
                    .filter(|a| a.0 == sid && covers(a.3, a.4, today))
                    .map(|a| AllocationFact { landowner_id: a.1, has_share: a.2 })
                    .collect(),
                rule,
            }
        })
        .collect())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadinessQuery {
    station_id: Option<i64>,
}

pub async fn readiness_handler(
    core: web::Data<CoreRef>,
    user: CurrentUser,
    meta: RequestMeta,
    org: web::Path<i64>,
    q: web::Query<ReadinessQuery>,
) -> ApiResult<HttpResponse> {
    let access = core.rbac.authorize_org(&user, org.into_inner(), gates::FLOW_VIEW).await?;
    let ctx = Ctx::new(&core, access, &meta);
    let mut tx = core.pool.begin().await?;
    let only = q.station_id.map(|id| vec![id]);
    let facts = site_facts(&mut tx, ctx.org_id(), ctx.today(), only.as_deref()).await?;
    let items: Vec<Value> = facts.iter().map(assess).collect();
    let mut summary = json!({ "stations": items.len() });
    for lane in ["bill", "rent"] {
        let mut counts: HashMap<String, i64> = HashMap::new();
        for it in &items {
            *counts.entry(it[lane]["state"].as_str().unwrap_or("").to_string()).or_default() += 1;
        }
        summary[lane] = json!(counts);
    }
    Ok(HttpResponse::Ok().json(json!({
        "asOf": ctx.today().to_string(),
        "canManage": ctx.has("energy:master:manage").await?,
        "canAct": ctx.has("energy:flow:act").await?,
        "summary": summary,
        "items": items,
    })))
}
