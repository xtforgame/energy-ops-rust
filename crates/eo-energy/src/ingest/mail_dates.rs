use serde_json::{Value,json};
use crate::common::{err,Ctx};
use eo_platform::error::ApiResult;
pub fn day(v:&str)->Option<chrono::NaiveDate>{
 if v.len()==10{return chrono::NaiveDate::parse_from_str(v,"%Y-%m-%d").ok()}
 chrono::DateTime::parse_from_rfc3339(v).ok().map(|d|d.with_timezone(&chrono::FixedOffset::east_opt(8*3600).unwrap()).date_naive())
}
pub fn normalize(v:&Value)->ApiResult<Value>{
 let rows=v.as_array().ok_or_else(||err(400,"mail_sources_required"))?;if rows.len()>50{return Err(err(400,"too_many_mail_sources"))}
 let mut out=Vec::new();for r in rows {let id=r["messageId"].as_str().filter(|s|!s.is_empty()&&s.len()<2048).ok_or_else(||err(400,"mail_message_id_required"))?;
 let date=r["receivedDate"].as_str().or(r["receivedAt"].as_str()).and_then(day).ok_or_else(||err(400,"invalid_mail_received_date"))?;
 out.push(json!({"messageId":id,"receivedDate":date.to_string()}));}
 Ok(json!(out))
}
pub async fn attach(ctx:&Ctx,item:&mut Value)->ApiResult<()> {
 // Only income sources: lease upload timestamps and platform upload times are not mail dates.
 let ids:Vec<i64>=["lines","sourceContributions"].into_iter().flat_map(|k|item[k].as_array().into_iter().flatten()).filter_map(|r|r["attachmentId"].as_i64()).collect();
 let rows:Vec<Value>=sqlx::query_scalar("SELECT jsonb_build_object('attachmentId',i.attachment_id,'sources',b.data->'mailSources') FROM tbl_energy_ingest_item i JOIN tbl_energy_ingest_batch b ON b.id=i.batch_id AND b.organization_id=i.organization_id WHERE i.organization_id=$1 AND i.attachment_id=ANY($2) AND i.deleted_at IS NULL AND b.deleted_at IS NULL AND b.data ? 'mailSources'").bind(ctx.org_id()).bind(&ids).fetch_all(&ctx.core.pool).await?;
 let mut per=std::collections::BTreeMap::new();for r in rows{if let Some(id)=r["attachmentId"].as_i64(){for s in r["sources"].as_array().into_iter().flatten(){if let Some(d)=s["receivedDate"].as_str().and_then(day){per.entry(id).and_modify(|old:&mut chrono::NaiveDate|*old=(*old).min(d)).or_insert(d);}}}}
 if let Some(d)=per.values().max(){item["mailReceivedDate"]=json!(d.to_string());item["mailDateEvidence"]=json!(per.iter().map(|(id,d)|json!({"attachmentId":id,"receivedDate":d.to_string()})).collect::<Vec<_>>());}
 Ok(())
}
#[cfg(test)] mod tests {use super::*;#[test]fn mail_dates_are_explicit_and_taiwan_local(){assert_eq!(day("2026-12-31T18:30:00Z").unwrap().to_string(),"2027-01-01");assert!(day("2026-02-30").is_none());assert!(normalize(&json!([{"messageId":"x","downloadedAt":"2026-12-11"}])).is_err());}}
