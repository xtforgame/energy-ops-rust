use actix_web::{web,HttpResponse};
use eo_platform::{auth::CurrentUser,core::CoreRef,error::ApiResult};
use eo_domain::taipower_extractor::{bill_doc_type,BillDocTypeSource};
use crate::{gates,common::err};
use serde_json::{Value,json};
type Core=web::Data<CoreRef>;

pub async fn receipts(core:Core,user:CurrentUser,path:web::Path<i64>)->ApiResult<HttpResponse>{
 let org=path.into_inner();
 core.rbac.authorize_org(&user,org,gates::FLOW_VIEW).await?;
 // Aggregate the earliest real mail per source first, never substitute import time.
 let rows:Vec<Value>=sqlx::query_scalar(r#"
 WITH mail AS (
 SELECT i.attachment_id,min(src->>'receivedDate') received
 FROM tbl_energy_ingest_item i JOIN tbl_energy_ingest_batch t ON t.id=i.batch_id AND t.organization_id=i.organization_id
 CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(t.data->'mailSources')='array' THEN t.data->'mailSources' ELSE '[]'::jsonb END) src
 WHERE i.organization_id=$1 AND i.deleted_at IS NULL AND t.deleted_at IS NULL AND i.status<>'discarded'
 AND src->>'receivedDate' ~ '^\d{4}-\d{2}-\d{2}$' GROUP BY i.attachment_id)
 SELECT jsonb_build_object('id',s.id,'name',s.name,'project',s.project_code,'enabled',s.enabled,
 'expected',s.data#>'{billReminderSchedule,expectedDocTypes}',
 'meters',array_remove(array_prepend(s.customer_number,ARRAY(SELECT m.customer_number FROM tbl_energy_station_meter m
 WHERE m.organization_id=$1 AND m.station_id=s.id AND m.deleted_at IS NULL AND (m.valid_to IS NULL OR m.valid_to >= (now() AT TIME ZONE 'Asia/Taipei')::date)
 AND (m.valid_from IS NULL OR m.valid_from <= (now() AT TIME ZONE 'Asia/Taipei')::date))),NULL),
 'events',ARRAY(SELECT jsonb_build_object('due',e.event_date,'start',e.data->>'periodStart','end',e.data->>'periodEnd')
 FROM tbl_energy_calendar_event e WHERE e.organization_id=$1 AND e.station_id=s.id AND e.deleted_at IS NULL
 AND e.kind='billExpected' AND e.occurred_on IS NULL AND e.status='pending' AND s.enabled ORDER BY e.event_date),
 'bills',ARRAY(SELECT jsonb_build_object('id',b.id,'meter',b.customer_number_raw,'start',b.billing_period_start,'end',b.billing_period_end,
 'received',mail.received,'approval',b.approval_state,'review',b.review_status,'doc',b.doc_type,'template',b.template_id,
 'raw',CASE WHEN b.doc_type IS NULL OR b.doc_type='unclassified' THEN b.ocr_raw END)
 FROM tbl_energy_bill b LEFT JOIN mail ON mail.attachment_id=b.source_attachment_id
 WHERE b.organization_id=$1 AND b.station_id=s.id AND b.deleted_at IS NULL AND
 (NOT EXISTS(SELECT 1 FROM tbl_energy_ingest_item i WHERE i.organization_id=$1 AND i.bill_id=b.id) OR
 EXISTS(SELECT 1 FROM tbl_energy_ingest_item i WHERE i.organization_id=$1 AND i.bill_id=b.id AND i.deleted_at IS NULL AND i.status<>'discarded'))
 ORDER BY b.billing_period_end DESC NULLS LAST,b.id DESC))
 FROM tbl_energy_station s WHERE s.organization_id=$1 AND s.deleted_at IS NULL ORDER BY s.name,s.id
 "#).bind(org).fetch_all(&core.pool).await?;
 let mut rows=rows;
 for row in &mut rows {
    for b in row["bills"].as_array_mut().unwrap(){
       let raw=b.as_object_mut().unwrap().remove("raw");
       let kind=bill_doc_type(BillDocTypeSource{doc_type:b["doc"].as_str(),template_id:b["template"].as_str(),ocr_raw:raw.as_ref()});
       b["doc"]=json!(kind.as_str());
    }
 }
 Ok(HttpResponse::Ok().insert_header(("Cache-Control","no-store")).json(rows))
}

pub async fn catalogue(core:Core,user:CurrentUser,path:web::Path<i64>)->ApiResult<HttpResponse>{
 let org=path.into_inner();
 core.rbac.authorize_org(&user,org,gates::FLOW_VIEW).await?;
 let items:Vec<Value>=sqlx::query_scalar(r#"
 SELECT jsonb_build_object('sid',s.id,'station',s.name,'spv',p.name,'project',s.project_code,'meter',s.customer_number,'plant',s.data->>'plantNo',
 'id',r.id,'version',r.version,'alias',r.display_label,
 'rule',(SELECT jsonb_object_agg(key,value) FROM jsonb_each(r.rule)
 WHERE key IN ('calculationType','percent','fixedAmount','fixedUnit','basis','rounding','taxMode','taxPercent','cycleMonths','cycleAnchor','validFrom','validTo','payee','status','floor','rate','paymentGroup','formulaSummary','ruleName','leaseEvidence','contractId','transfer','paymentMode','minimumRent','unitPrice','annualReference','area','areaUnit','unitRate','rateAreaUnit','ratePeriod','minimumUnit','minimumBasis','annualRent','tolerancePercent')))
 FROM tbl_energy_station s LEFT JOIN tbl_energy_landowner p ON p.id=s.spv_payee_id AND p.organization_id=s.organization_id AND p.deleted_at IS NULL
 LEFT JOIN tbl_energy_station_rent_rule r ON r.station_id=s.id AND r.organization_id=s.organization_id
 WHERE s.organization_id=$1 AND s.deleted_at IS NULL ORDER BY s.name,r.valid_from,r.id
 "#).bind(org).fetch_all(&core.pool).await?;
 Ok(HttpResponse::Ok().insert_header(("Cache-Control","no-store")).json(items))
}

// Presentation metadata is separate from the rule and immutable payment snapshots.
pub async fn label(core:Core,user:CurrentUser,path:web::Path<i64>,body:web::Json<Value>)->ApiResult<HttpResponse>{
 let org=path.into_inner();
 core.rbac.authorize_org(&user,org,gates::MASTER_MANAGE).await?;
 let name=body["name"].as_str().unwrap_or("").trim();
 let rows=body["rows"].as_array().ok_or_else(||err(400,"invalid_label"))?;
 if rows.is_empty()||rows.len()>5000||name.chars().count()>60||name.chars().any(char::is_control){return Err(err(400,"invalid_label"))}
 let mut tx=core.pool.begin().await?;
 let mut rows=rows.clone();rows.sort_by_key(|r|r["id"].as_i64());
 for row in rows {
    let changed=sqlx::query("UPDATE tbl_energy_station_rent_rule SET display_label=nullif($1,'') WHERE organization_id=$2 AND id=$3 AND version=$4 AND display_label IS NOT DISTINCT FROM $5")
     .bind(name).bind(org).bind(row["id"].as_i64()).bind(row["version"].as_i64()).bind(row["alias"].as_str()).execute(&mut *tx).await?;
    if changed.rows_affected()!=1{return Err(err(409,"rule_changed"))}
 }
 tx.commit().await?;
 Ok(HttpResponse::Ok().json(json!({"ok":true})))
}
