//! Period creation never approves data, creates an EF task, or infers a payment date.
use crate::common::{Ctx,Tx,parse_day};
use eo_platform::error::ApiResult;
use chrono::NaiveDate;
use serde_json::{json,Value};
use std::collections::BTreeSet;

pub async fn generate(tx:&mut Tx<'_>,ctx:&Ctx,as_of:NaiveDate)->ApiResult<i64>{
 let org=ctx.org_id();
 sqlx::query("SELECT pg_advisory_xact_lock(7115,hashtext($1))").bind(org.to_string()).execute(&mut **tx).await?;
 let rules:Vec<(i64,i64,i32,Value)>=sqlx::query_as("SELECT r.id,r.station_id,r.version,r.rule FROM tbl_energy_station_rent_rule r JOIN tbl_energy_station s ON s.id=r.station_id AND s.organization_id=r.organization_id WHERE r.organization_id=$1 AND r.status='confirmed' AND s.enabled AND s.deleted_at IS NULL AND COALESCE(s.category,'')<>'業主自建案' AND COALESCE(r.rule->>'rentRequired','true')<>'false' AND r.rule->>'calculationType' IN ('fixed','areaRate') ORDER BY r.id").bind(org).fetch_all(&mut **tx).await?;
 let mut created=0;
 for(rid,sid,version,rule)in &rules{
  let Some(valid_from)=rule["validFrom"].as_str().and_then(parse_day)else{continue};
  let mut start=match eo_domain::rent_rules::cycle(rule,&valid_from.to_string()){Ok((a,b))=>if a<valid_from{b.succ_opt().unwrap_or(b)}else{a},Err(_)=>continue};
  let existing:Vec<NaiveDate>=sqlx::query_scalar("SELECT period_start FROM tbl_energy_rent_schedule_period WHERE organization_id=$1 AND rule_id=$2").bind(org).bind(rid).fetch_all(&mut **tx).await?;
  let existing:BTreeSet<_>=existing.into_iter().collect();let mut new_periods=0;
  // Scan identities, not max(end): replay and changed cycle boundaries must not skip holes.
  while new_periods<120{
   let Ok((a,b))=eo_domain::rent_rules::cycle(rule,&start.to_string())else{break};
   if b>=as_of||rule["validTo"].as_str().and_then(parse_day).is_some_and(|to|b>to){break}
   let snapshot=eo_domain::rent_rules::preview(rule,&a.to_string(),&[]);
   sqlx::query("INSERT INTO tbl_energy_rent_schedule_period(organization_id,station_id,rule_id,period_start,period_end,rule_version,calculation_snapshot) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(organization_id,rule_id,period_start) DO UPDATE SET period_end=EXCLUDED.period_end,rule_version=EXCLUDED.rule_version,calculation_snapshot=EXCLUDED.calculation_snapshot WHERE tbl_energy_rent_schedule_period.period_end<>EXCLUDED.period_end OR tbl_energy_rent_schedule_period.rule_version<>EXCLUDED.rule_version OR tbl_energy_rent_schedule_period.calculation_snapshot IS DISTINCT FROM EXCLUDED.calculation_snapshot")
    .bind(org).bind(sid).bind(rid).bind(a).bind(b).bind(version).bind(snapshot).execute(&mut **tx).await?;
   if !existing.contains(&a){created+=1;new_periods+=1;}
   let Some(next)=b.succ_opt()else{break};if next<=start{break}start=next;
  }
 }
 let excluded_rules:Vec<i64>=sqlx::query_scalar("SELECT id FROM tbl_energy_station_rent_rule WHERE organization_id=$1 AND (rule->>'rentRequired'='false' OR rule->>'calculationType'='notApplicable')").bind(org).fetch_all(&mut **tx).await?;
 let stations:Vec<Value>=sqlx::query_scalar("SELECT jsonb_build_object('id',id,'name',name,'customerNumber',customer_number,'data',data) FROM tbl_energy_station WHERE organization_id=$1 AND enabled AND deleted_at IS NULL AND COALESCE(category,'')<>'業主自建案'").bind(org).fetch_all(&mut **tx).await?;
 let mut desired=BTreeSet::new();
 for station in stations{
  let sid=station["id"].as_i64().unwrap();let name=station["name"].as_str().unwrap_or("");let data=&station["data"];
  // A persisted "confirmed" label alone is insufficient: use the same source/voucher
  // revision checks as the application page. This reads saved dates even on the first tick.
  let mut items=Vec::new();
  if data["rentApplications"].as_array().into_iter().flatten().any(|a|a["state"]=="dataConfirmed"){
   items=super::rent_payment::station_items(&ctx.core,org,sid,&station,None).await?;
   super::rent_cases::decorate_items(ctx,sid,&station,&mut items).await?;
  }
  let periods:Vec<(i64,NaiveDate,NaiveDate)>=sqlx::query_as("SELECT rule_id,period_start,period_end FROM tbl_energy_rent_schedule_period WHERE organization_id=$1 AND station_id=$2").bind(org).bind(sid).fetch_all(&mut **tx).await?;
  for(rid,a,b)in periods{
   let Some((_,_,_,rule))=rules.iter().find(|(id,_,_,_)|*id==rid)else{continue};
   if rule["validFrom"].as_str().and_then(parse_day).is_none_or(|from|a<from)||rule["validTo"].as_str().and_then(parse_day).is_some_and(|to|b>to)||eo_domain::rent_rules::cycle(rule,&a.to_string()).ok()!=Some((a,b)){continue}
   let complete=items.iter().any(|i|i["ruleId"]==rid&&i["periodStart"]==a.to_string()&&i["periodEnd"]==b.to_string()&&i["application"]["state"]=="dataConfirmed"&&i["application"]["stale"]==false);
   let key=format!("rent-ready:{rid}:{a}");desired.insert(key.clone());
   event(tx,org,sid,"rentCalculationReady",&key,b.succ_opt().unwrap_or(b),as_of,&format!("{name} 租金待核對（{a}～{b}）"),complete,json!({"ruleId":rid,"periodStart":a,"periodEnd":b})).await?;
  }
  for app in data["rentApplications"].as_array().into_iter().flatten(){
   if app["ruleId"].as_i64().is_some_and(|id|excluded_rules.contains(&id)){continue}
   let Some(start)=app["periodStart"].as_str().and_then(parse_day)else{continue};
   let key=format!("{}:{sid}:{start}",app["ruleId"]);
   if let Some(due)=app["fields"]["paymentDate"].as_str().and_then(parse_day){
    let key=format!("rent-pay:{key}");desired.insert(key.clone());
    event(tx,org,sid,"rentPaymentDue",&key,due,as_of,&format!("{name} 租金付款待辦（{start}）"),false,json!({"ruleId":app["ruleId"],"periodStart":start})).await?;
   }
   if let Some(due)=app["voucherDueDate"].as_str().and_then(parse_day).filter(|_|app["invoiceTiming"]=="later"){
    let ids:Vec<i64>=app["voucherAttachmentIds"].as_array().into_iter().flatten().filter_map(Value::as_i64).collect();
    let received:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM tbl_energy_attachment WHERE organization_id=$1 AND id=ANY($2) AND deleted_at IS NULL AND status='active')").bind(org).bind(ids).fetch_one(&mut **tx).await?;
    let key=format!("rent-voucher:{key}");desired.insert(key.clone());
    event(tx,org,sid,"rentVoucherDue",&key,due,as_of,&format!("{name} 租金發票／收據待補（{start}）"),received,json!({"ruleId":app["ruleId"],"periodStart":start})).await?;
   }
  }
 }
 // Removed applications, disabled/self-built stations and no-longer-applicable rules
 // retire their generated events and notifications together. Manual events are untouched.
 let existing:Vec<String>=sqlx::query_scalar("SELECT data->>'generatedKey' FROM tbl_energy_calendar_event WHERE organization_id=$1 AND deleted_at IS NULL AND kind IN ('rentCalculationReady','rentPaymentDue','rentVoucherDue') AND data ? 'generatedKey'").bind(org).fetch_all(&mut **tx).await?;
 for key in existing{if !desired.contains(&key){retire(tx,org,&key).await?;}}
 Ok(created)
}
async fn retire(tx:&mut Tx<'_>,org:i64,key:&str)->ApiResult<()>{
 sqlx::query("UPDATE tbl_energy_notification SET deleted_at=clock_timestamp() WHERE organization_id=$1 AND event_id IN(SELECT id FROM tbl_energy_calendar_event WHERE organization_id=$1 AND data->>'generatedKey'=$2) AND deleted_at IS NULL").bind(org).bind(key).execute(&mut **tx).await?;
 sqlx::query("UPDATE tbl_energy_calendar_event SET deleted_at=clock_timestamp() WHERE organization_id=$1 AND data->>'generatedKey'=$2 AND deleted_at IS NULL").bind(org).bind(key).execute(&mut **tx).await?;Ok(())
}
async fn event(tx:&mut Tx<'_>,org:i64,sid:i64,kind:&str,key:&str,due:NaiveDate,detected_on:NaiveDate,title:&str,complete:bool,mut data:Value)->ApiResult<()>{
 data["generatedKey"]=json!(key);
 let old:Option<(i64,NaiveDate,String)>=sqlx::query_as("SELECT id,event_date,status FROM tbl_energy_calendar_event WHERE organization_id=$1 AND data->>'generatedKey'=$2 AND deleted_at IS NULL").bind(org).bind(key).fetch_optional(&mut **tx).await?;
 if let Some((id,date,status))=old{
  let changed=date!=due||complete&&status!="done"||["rentVoucherDue","rentCalculationReady"].contains(&kind)&&!complete&&status=="done";
  if changed{
   sqlx::query("UPDATE tbl_energy_notification SET deleted_at=clock_timestamp() WHERE event_id=$1 AND organization_id=$2 AND deleted_at IS NULL").bind(id).bind(org).execute(&mut **tx).await?;
   sqlx::query("UPDATE tbl_energy_calendar_event SET event_date=$2,status=$3,occurred_on=CASE WHEN $3='done' THEN COALESCE(occurred_on,$4) ELSE NULL END,last_notified_on=NULL,title=$5,data=$6 WHERE id=$1").bind(id).bind(due).bind(if complete{"done"}else{"pending"}).bind(if complete{Some(detected_on)}else{None}).bind(title).bind(data).execute(&mut **tx).await?;
  }
 }else{
  sqlx::query("INSERT INTO tbl_energy_calendar_event(organization_id,station_id,event_date,kind,title,status,occurred_on,data) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING").bind(org).bind(sid).bind(due).bind(kind).bind(title).bind(if complete{"done"}else{"pending"}).bind(if complete{Some(detected_on)}else{None}).bind(data).execute(&mut **tx).await?;
 }Ok(())
}
