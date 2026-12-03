//! Durable handoff. A prepared browser is never a submitted EasyFlow document.
use actix_web::{web,HttpResponse};
use serde_json::{json,Value};
use sha2::{Digest,Sha256};
use eo_platform::{auth::CurrentUser,core::CoreRef,error::ApiResult};
use crate::{common::{Ctx,Tx,RequestMeta,err},gates};

pub async fn enqueue(tx:&mut Tx<'_>,ctx:&Ctx,key:&str,payload:Value)->ApiResult<()> {
    let revision=format!("{:x}",Sha256::digest(serde_json::to_vec(&json!([payload["sourceRevision"],payload["draftRevision"]])).unwrap()));
    // Serialize producers for one subject without relying on a SELECT-before-INSERT.
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))").bind(format!("{}:{key}",ctx.org_id())).execute(&mut **tx).await?;
    sqlx::query("UPDATE tbl_energy_ef_task SET state='superseded',updated_at=clock_timestamp() WHERE organization_id=$1 AND subject_key=$2 AND revision<>$3 AND state='queued'")
        .bind(ctx.org_id()).bind(key).bind(&revision).execute(&mut **tx).await?;
    sqlx::query("INSERT INTO tbl_energy_ef_task(organization_id,subject_key,revision,payload) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING")
        .bind(ctx.org_id()).bind(key).bind(revision).bind(payload).execute(&mut **tx).await?;
    Ok(())
}
pub async fn enqueue_bill(tx:&mut Tx<'_>,ctx:&Ctx,id:i64)->ApiResult<()> {
    let mut p=super::handlers::application_snapshot(tx,ctx,id).await?;
    if p["approvalState"]!="approved" {return Ok(())}
    p["kind"]=json!("bill");
    enqueue(tx,ctx,&format!("bill:{id}"),p).await
}
pub async fn enqueue_rent(tx:&mut Tx<'_>,ctx:&Ctx,sid:i64,item:Value)->ApiResult<()> {
    let mut ids=Vec::new();
    for a in item["sourceAttachments"].as_array().into_iter().flatten(){if let Some(id)=a["id"].as_i64(){ids.push(id)}}
    for a in item["lines"].as_array().into_iter().flatten(){if let Some(id)=a["attachmentId"].as_i64(){ids.push(id)}}
    for a in item["leaseEvidence"]["attachmentIds"].as_array().into_iter().flatten().chain(item["application"]["voucherAttachmentIds"].as_array().into_iter().flatten()){if let Some(id)=a.as_i64(){ids.push(id)}}
    ids.sort_unstable();ids.dedup();
    let attachments:Vec<Value>=sqlx::query_scalar("SELECT jsonb_build_object('id',id,'originalFilename',original_filename,'hash',hash,'hashAlgorithm',hash_algo) FROM tbl_energy_attachment WHERE organization_id=$1 AND id=ANY($2) AND deleted_at IS NULL AND status='active' ORDER BY id")
        .bind(ctx.org_id()).bind(&ids).fetch_all(&mut **tx).await?;
    let p=json!({"kind":"rent","stationId":sid,"ruleId":item["ruleId"],"periodStart":item["periodStart"],"periodEnd":item["periodEnd"],"sourceRevision":item["application"]["sourceRevision"],"draftRevision":item["application"]["draftRevision"],"attachments":attachments,"rental":item});
    enqueue(tx,ctx,&format!("rent:{sid}:{}:{}:{}",p["ruleId"],p["periodStart"],p["periodEnd"]),p).await
}
async fn current(tx:&mut Tx<'_>,ctx:&Ctx,p:&Value)->ApiResult<bool> {
    if p["kind"]=="bill" {
        let id=p["billId"].as_i64().ok_or_else(||err(409,"invalid_task_source"))?;
        let b=super::bills::bill_in_org(tx,ctx.org_id(),id,false).await?;
        let v=super::handlers::application_snapshot(tx,ctx,b.id).await?;
        return Ok(v["approvalState"]=="approved" && v["sourceRevision"]==p["sourceRevision"] && v["draftRevision"]==p["draftRevision"] && v["applicationReview"]["stale"]!=true)
    }
    let sid=p["stationId"].as_i64().ok_or_else(||err(409,"invalid_task_source"))?;
    let s:Option<Value>=sqlx::query_scalar("SELECT jsonb_build_object('name',name,'customerNumber',customer_number,'data',data) FROM tbl_energy_station WHERE organization_id=$1 AND id=$2 AND deleted_at IS NULL")
        .bind(ctx.org_id()).bind(sid).fetch_optional(&mut **tx).await?;
    let Some(s)=s else{return Ok(false)};
    let mut items=super::rent_payment::station_items(&ctx.core,ctx.org_id(),sid,&s,None).await?;
    super::rent_cases::decorate_items(ctx,sid,&s,&mut items).await?;
    Ok(items.iter().any(|i| i["ruleId"]==p["ruleId"] && i["periodStart"]==p["periodStart"] && i["periodEnd"]==p["periodEnd"] && i["application"]["state"]=="dataConfirmed" && i["application"]["sourceRevision"]==p["sourceRevision"] && i["application"]["draftRevision"]==p["draftRevision"]))
}
async fn context(core:&web::Data<CoreRef>,u:&CurrentUser,org:i64,m:&RequestMeta)->ApiResult<Ctx>{
    Ok(Ctx::new(core,core.rbac.authorize_org(u,org,gates::FLOW_ADMIN).await?,m))
}
pub async fn list(core:web::Data<CoreRef>,u:CurrentUser,m:RequestMeta,org:web::Path<i64>)->ApiResult<HttpResponse>{
    let ctx=context(&core,&u,org.into_inner(),&m).await?;
    let rows:Vec<Value>=sqlx::query_scalar("SELECT jsonb_build_object('id',id,'subject',subject_key,'state',state,'result',result,'updatedAt',updated_at,'attempt',attempt,'history',history,'kind',payload->>'kind','billId',payload->'billId','stationId',COALESCE(payload->'stationId',payload->'rental'->'stationId'),'stationName',COALESCE(payload->'stationName',payload->'rental'->'stationName')) FROM tbl_energy_ef_task WHERE organization_id=$1 ORDER BY CASE WHEN state='needs_attention' THEN 0 WHEN state IN ('queued','claimed','awaiting_manual_submit') THEN 1 ELSE 2 END,id DESC LIMIT 200")
        .bind(ctx.org_id()).fetch_all(&core.pool).await?;
    Ok(HttpResponse::Ok().json(json!({"items":rows})))
}
pub async fn claim(core:web::Data<CoreRef>,u:CurrentUser,m:RequestMeta,org:web::Path<i64>,body:web::Json<Value>)->ApiResult<HttpResponse>{
    let ctx=context(&core,&u,org.into_inner(),&m).await?;
    let worker=body["worker"].as_str().filter(|s|!s.is_empty()&&s.len()<150).ok_or_else(||err(400,"worker_required"))?;
    let mut tx=core.pool.begin().await?;
    // Expired claims are NOT requeued: a browser might already contain a partly filled form.
    sqlx::query("UPDATE tbl_energy_ef_task SET state='needs_attention',result='{\"reason\":\"worker_interrupted\",\"submitted\":false}',updated_at=clock_timestamp() WHERE organization_id=$1 AND state='claimed' AND updated_at < clock_timestamp()-interval '10 minutes'")
        .bind(ctx.org_id()).execute(&mut *tx).await?;
    for _ in 0..50 {
        let row:Option<(i64,Value,i32)>=sqlx::query_as("SELECT id,payload,attempt FROM tbl_energy_ef_task q WHERE organization_id=$1 AND state='queued' AND NOT EXISTS (SELECT 1 FROM tbl_energy_ef_task old WHERE old.organization_id=q.organization_id AND old.subject_key=q.subject_key AND old.id<>q.id AND old.state IN ('claimed','awaiting_manual_submit','needs_attention')) ORDER BY id FOR UPDATE SKIP LOCKED LIMIT 1")
            .bind(ctx.org_id()).fetch_optional(&mut *tx).await?;
        let Some((id,p,attempt))=row else{tx.commit().await?;return Ok(HttpResponse::Ok().json(json!({"task":null})))};
        sqlx::query("SAVEPOINT ef_source_check").execute(&mut *tx).await?;
        let valid=match current(&mut tx,&ctx,&p).await {
            Ok(v)=>v,
            Err(_)=>{
                sqlx::query("ROLLBACK TO SAVEPOINT ef_source_check").execute(&mut *tx).await?;
                sqlx::query("UPDATE tbl_energy_ef_task SET state='needs_attention',result='{\"reason\":\"source_unavailable\"}',updated_at=clock_timestamp() WHERE id=$1").bind(id).execute(&mut *tx).await?;
                continue
            }
        };
        sqlx::query("RELEASE SAVEPOINT ef_source_check").execute(&mut *tx).await?;
        if !valid {
            sqlx::query("UPDATE tbl_energy_ef_task SET state='superseded',updated_at=clock_timestamp() WHERE id=$1").bind(id).execute(&mut *tx).await?;continue
        }
        let token=uuid::Uuid::new_v4().to_string();
        sqlx::query("UPDATE tbl_energy_ef_task SET state='claimed',worker=$2,claim_token=$3,claimed_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id=$1")
            .bind(id).bind(worker).bind(&token).execute(&mut *tx).await?;
        tx.commit().await?;
        return Ok(HttpResponse::Ok().json(json!({"task":{"id":id,"attempt":attempt,"token":token,"payload":p}})))
    }
    tx.commit().await?;Ok(HttpResponse::Ok().json(json!({"task":null})))
}

/// Human resolution is separate from the worker token API; never asserts EF submission/payment.
pub async fn resolve(core:web::Data<CoreRef>,u:CurrentUser,m:RequestMeta,path:web::Path<(i64,i64)>,body:web::Json<Value>)->ApiResult<HttpResponse>{
 let(org,id)=path.into_inner();let ctx=context(&core,&u,org,&m).await?;
 let action=body["action"].as_str().filter(|s|["retry","close","cancel"].contains(s)).ok_or_else(||err(400,"invalid_resolution"))?;
 let reason=body["reason"].as_str().map(str::trim).filter(|s|!s.is_empty()&&s.len()<=2000).ok_or_else(||err(400,"resolution_reason_required"))?;
 if body["oldFormClosed"]!=true{return Err(err(400,"confirm_previous_form_closed"))}
 let mut tx=core.pool.begin().await?;
 let row:Option<(String,i32,Value,Option<Value>)>=sqlx::query_as("SELECT state,attempt,payload,result FROM tbl_energy_ef_task WHERE id=$1 AND organization_id=$2 FOR UPDATE").bind(id).bind(org).fetch_optional(&mut *tx).await?;
 let(state,attempt,p,result)=row.ok_or_else(||err(404,"task_not_found"))?;
 if body["attempt"]!=attempt||body["expectedState"]!=state{return Err(err(409,"task_changed_refresh"))}
 if !["needs_attention","awaiting_manual_submit","queued"].contains(&state.as_str()){return Err(err(409,"task_not_resolvable"))}
 if action=="retry" && state!="needs_attention"{return Err(err(409,"retry_only_failed_task"))}
 if action=="close" && state!="awaiting_manual_submit"{return Err(err(409,"close_only_prepared_task"))}
 if action=="retry"&&!current(&mut tx,&ctx,&p).await?{return Err(err(409,"task_source_changed_cancel_old"))}
 let next=match action{"retry"=>"queued","close"=>"closed",_=>"cancelled"};
 let history=json!([{"action":action,"reason":reason,"actorId":ctx.user_id(),"at":ctx.now(),"attempt":attempt,"from":state,"to":next,"result":result,"oldFormClosed":true,"submitted":false}]);
 sqlx::query("UPDATE tbl_energy_ef_task SET state=$2,attempt=attempt+$3,history=history||$4,claim_token=NULL,worker=NULL,claimed_at=NULL,result=NULL,updated_at=clock_timestamp() WHERE id=$1").bind(id).bind(next).bind(if action=="retry"{1i32}else{0}).bind(history).execute(&mut *tx).await?;
 tx.commit().await?;Ok(HttpResponse::Ok().json(json!({"state":next,"submitted":false})))
}
pub async fn update(core:web::Data<CoreRef>,u:CurrentUser,m:RequestMeta,path:web::Path<(i64,i64)>,body:web::Json<Value>)->ApiResult<HttpResponse>{
    let(org,id)=path.into_inner();let ctx=context(&core,&u,org,&m).await?;
    let state=body["state"].as_str().filter(|s|["claimed","awaiting_manual_submit","needs_attention"].contains(s)).ok_or_else(||err(400,"invalid_task_state"))?;
    if body["submitted"]!=false || body["saved"]!=false {return Err(err(400,"only_preview_allowed"))}
    if state=="awaiting_manual_submit" {
        let r=&body["result"];
        let checked=r["fields"].as_array().is_some_and(|rows|!rows.is_empty()&&rows.iter().all(|f|matches!(f["status"].as_str(),Some("matched_ui"|"preserved"))));
        if r["status"]!="ui_filled_business_unverified"||r["completion"]["verified"]!=true||!r["pending"].as_array().is_some_and(|a|a.is_empty())||!checked{return Err(err(422,"task_completion_evidence_required"))}
    }
    let token=body["token"].as_str().ok_or_else(||err(400,"claim_token_required"))?;
    let mut tx=core.pool.begin().await?;
    let p:Option<Value>=sqlx::query_scalar("SELECT payload FROM tbl_energy_ef_task WHERE id=$1 AND organization_id=$2 AND claim_token=$3 AND state='claimed' FOR UPDATE")
        .bind(id).bind(org).bind(token).fetch_optional(&mut *tx).await?;
    let p=p.ok_or_else(||err(409,"claim_not_active"))?;
    if !current(&mut tx,&ctx,&p).await? {
        sqlx::query("UPDATE tbl_energy_ef_task SET state='needs_attention',result='{\"reason\":\"source_changed\"}' WHERE id=$1").bind(id).execute(&mut *tx).await?;
        tx.commit().await?;return Err(err(409,"task_source_changed"))
    }
    let result=json!({"status":body["result"]["status"],"fields":body["result"]["fields"],"pending":body["result"]["pending"],"completion":body["result"]["completion"],"saved":false,"submitted":false});
    sqlx::query("UPDATE tbl_energy_ef_task SET state=$2,result=$3,updated_at=clock_timestamp() WHERE id=$1")
        .bind(id).bind(state).bind(result).execute(&mut *tx).await?;
    tx.commit().await?;Ok(HttpResponse::Ok().json(json!({"state":state,"submitted":false})))
}
