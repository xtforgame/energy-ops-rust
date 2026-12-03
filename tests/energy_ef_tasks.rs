use crate::support::TestApp;
use eo_energy::ingest::ef_tasks;
use serde_json::json;

#[actix_web::test]
async fn workflow_completion_enqueues_in_same_transaction(){
 use eo_domain::workflow_defs::minimal_bill_approval;
 use eo_energy::workflow::engine::{run::{start_execution,StartExecution},tasks::{self,ActionInput}};
 let app=TestApp::new().await;let(owner,org)=app.energy_org("efapproval").await;
 let op=app.member(org,"operator",Some("energy:operator")).await;
 let finance=app.member(org,"finance",Some("energy:finance")).await;
 let def=app.install_def(&owner,org,&minimal_bill_approval(),None).await;
 app.wf_binding(org,Some("TEST-METER"),None,None,def,"2000-01-01",None).await;
 let bill=app.bill(org,None,"2026-10-01","2026-10-31",Some("100"),Some("20")).await;
 let ctx=app.ctx(&owner,org).await;
 let mut tx=app.core.pool.begin().await.unwrap();
 let exec=start_execution(&mut tx,&ctx,StartExecution{station_key:"TEST-METER".into(),workflow_key:"bill-approval".into(),subject_type:"energyBill".into(),subject_id:bill.to_string(),business_date:crate::support::energy::date("2026-10-31"),attributes:json!({}),definition:None,station_id:None}).await.unwrap();tx.commit().await.unwrap();
 for (user,action) in [(&op,"submit"),(&finance,"approve")] {
  let ctx=app.ctx(user,org).await;let task=app.tasks(exec.id).await.into_iter().find(|t|t.state=="ready").unwrap();
  let mut tx=app.core.pool.begin().await.unwrap();tasks::claim(&mut tx,&ctx,task.id).await.unwrap();tasks::perform_action(&mut tx,&ctx,task.id,ActionInput{action_key:action.into(),..Default::default()}).await.unwrap();tx.commit().await.unwrap();
 }
 assert_eq!(app.scalar_i64("SELECT count(*) FROM tbl_energy_ef_task WHERE state='queued'").await,1);
}

#[actix_web::test]
async fn ef_queue_approval_idempotency_claim_and_org_isolation(){
 let app=TestApp::new().await;let(owner,org)=app.energy_org("efqueue").await;
 let ctx=app.ctx(&owner,org).await;
 let bill=app.bill(org,None,"2026-10-01","2026-10-31",Some("100"),Some("20")).await;
 let mut tx=app.core.pool.begin().await.unwrap();ef_tasks::enqueue_bill(&mut tx,&ctx,bill).await.unwrap();tx.commit().await.unwrap();
 assert_eq!(app.scalar_i64("SELECT count(*) FROM tbl_energy_ef_task").await,0);
 sqlx::query("UPDATE tbl_energy_bill SET approval_state='approved' WHERE id=$1").bind(bill).execute(&app.core.pool).await.unwrap();
 for _ in 0..2 {let mut tx=app.core.pool.begin().await.unwrap();ef_tasks::enqueue_bill(&mut tx,&ctx,bill).await.unwrap();tx.commit().await.unwrap();}
 assert_eq!(app.scalar_i64("SELECT count(*) FROM tbl_energy_ef_task").await,1);
 let route=format!("/api/v1/orgs/{org}/energy/ef-tasks");
 let outsider=app.user("other",None).await;
 assert_eq!(app.post(&outsider,&format!("{route}/claim"),json!({"worker":"x"})).await.0.as_u16(),403);
 let claim_route=format!("{route}/claim");
 let a=app.post(&owner,&claim_route,json!({"worker":"one"}));
 let b=app.post(&owner,&claim_route,json!({"worker":"two"}));
 let(a,b)=tokio::join!(a,b);assert_eq!(a.0.as_u16(),200,"{}",a.1);assert_eq!(b.0.as_u16(),200,"{}",b.1);
 let claimed=if a.1["task"].is_object(){&a.1["task"]}else{&b.1["task"]};
 assert_ne!(a.1["task"].is_null(),b.1["task"].is_null());
 let update=format!("{route}/{}",claimed["id"]);
 assert_eq!(app.post(&owner,&update,json!({"token":"wrong","state":"claimed","saved":false,"submitted":false})).await.0.as_u16(),409);
 assert_eq!(app.post(&owner,&update,json!({"token":claimed["token"],"state":"awaiting_manual_submit","saved":false,"submitted":false,"result":{"status":"partial"}})).await.0.as_u16(),200);
 assert_eq!(app.post(&owner,&format!("{route}/claim"),json!({"worker":"restart"})).await.1["task"],serde_json::Value::Null);
}
