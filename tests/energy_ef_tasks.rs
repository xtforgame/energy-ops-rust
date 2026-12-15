use crate::support::TestApp;
use eo_energy::ingest::ef_tasks;
use serde_json::json;
async fn prepare_confirmed(app:&TestApp,owner:&crate::support::TestUser,org:i64,bill:i64){
 let lo=app.landowner(org,"測試公司").await;let sid=app.station(org,lo,"TEST-METER","測試案場").await;
 sqlx::query("UPDATE tbl_energy_station SET spv_payee_id=$1,data=$2 WHERE id=$3").bind(lo).bind(json!({"invoice":{"counterpartyName":"台電測試營業處"},"easyflowDefaults":{"companyCode":"002"}})).bind(sid).execute(&app.core.pool).await.unwrap();
 let batch=app.post(owner,&app.e(org,"/ingest-batches"),json!({"fileCount":1})).await.1;
 let(_,attachment)=crate::energy_recognition::upload_as(app,owner,&app.e(org,&format!("/ingest-batches/{}/attachments",batch["id"])),"bill.pdf","application/pdf",b"%PDF-1.4 test".to_vec()).await;
 sqlx::query("UPDATE tbl_energy_bill SET station_id=$1,source_attachment_id=$2,doc_type='renewableSurplus',detail_fields=$3 WHERE id=$4").bind(sid).bind(attachment["id"].as_i64().unwrap()).bind(json!({"purchaseEnergyFee":"100"})).bind(bill).execute(&app.core.pool).await.unwrap();
 let url=app.e(org,&format!("/bills/{bill}/easyflow-application"));let p=app.get(owner,&url).await.1;
 let r=app.post(owner,&url,json!({"action":"confirm","sourceRevision":p["sourceRevision"],"draftRevision":p["draftRevision"],"values":{}})).await;assert_eq!(r.0.as_u16(),200,"{}",r.1);
}


#[actix_web::test]
async fn task_resolution_requires_explicit_confirmation_and_preserves_attempts(){
 let app=TestApp::new().await;let(owner,org)=app.energy_org("efresolve").await;
 let ctx=app.ctx(&owner,org).await;
 let bill=app.bill(org,None,"2026-10-01","2026-10-31",Some("100"),Some("20")).await;
 prepare_confirmed(&app,&owner,org,bill).await;
 sqlx::query("UPDATE tbl_energy_bill SET approval_state='approved' WHERE id=$1").bind(bill).execute(&app.core.pool).await.unwrap();
 let mut tx=app.core.pool.begin().await.unwrap();ef_tasks::enqueue_bill(&mut tx,&ctx,bill).await.unwrap();tx.commit().await.unwrap();
 let base=app.e(org,"/ef-tasks");let first=app.post(&owner,&format!("{base}/claim"),json!({"worker":"first"})).await.1["task"].clone();
 let route=format!("{base}/{}",first["id"]);
 app.post(&owner,&route,json!({"token":first["token"],"state":"needs_attention","saved":false,"submitted":false})).await;
 let resolve=format!("{route}/resolve");
 let body=json!({"action":"retry","attempt":1,"expectedState":"needs_attention","reason":"已確認舊表單關閉且未儲存送出","oldFormClosed":true});
 assert_eq!(app.post(&owner,&resolve,json!({"action":"retry"})).await.0.as_u16(),400);
 assert_eq!(app.post(&owner,&resolve,body.clone()).await.0.as_u16(),200);
 assert_eq!(app.post(&owner,&resolve,body).await.0.as_u16(),409);
 let second=app.post(&owner,&format!("{base}/claim"),json!({"worker":"second"})).await.1["task"].clone();
 assert_eq!(second["id"],first["id"]);assert_eq!(second["attempt"],2);assert_ne!(second["token"],first["token"]);
 assert_eq!(app.post(&owner,&route,json!({"token":first["token"],"state":"claimed","saved":false,"submitted":false})).await.0.as_u16(),409);
 app.post(&owner,&route,json!({"token":second["token"],"state":"awaiting_manual_submit","saved":false,"submitted":false,"result":{"status":"ui_filled_business_unverified","completion":{"verified":true},"pending":[],"fields":[{"status":"matched_ui"}]}})).await;
 assert_eq!(app.post(&owner,&resolve,json!({"action":"close","attempt":2,"expectedState":"awaiting_manual_submit","reason":"已核對測試畫面並關閉","oldFormClosed":true})).await.0.as_u16(),200);
 let row=app.get(&owner,&base).await.1["items"][0].clone();assert_eq!(row["state"],"closed");assert_eq!(row["history"].as_array().unwrap().len(),2);
 assert_eq!(app.post(&owner,&format!("{base}/claim"),json!({"worker":"third"})).await.1["task"],serde_json::Value::Null);
}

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
 prepare_confirmed(&app,&owner,org,bill).await;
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
 prepare_confirmed(&app,&owner,org,bill).await;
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
 assert_eq!(app.post(&owner,&update,json!({"token":claimed["token"],"state":"awaiting_manual_submit","saved":false,"submitted":false,"result":{"status":"partial"}})).await.0.as_u16(),422);
 assert_eq!(app.post(&owner,&update,json!({"token":claimed["token"],"state":"awaiting_manual_submit","saved":false,"submitted":false,"result":{"status":"ui_filled_business_unverified","completion":{"verified":true},"pending":[],"fields":[{"status":"matched_ui"}]}})).await.0.as_u16(),200);
 assert_eq!(app.post(&owner,&format!("{route}/claim"),json!({"worker":"restart"})).await.1["task"],serde_json::Value::Null);
}


#[actix_web::test]
async fn confirmation_response_contains_queued_task_without_reload(){
 let app=TestApp::new().await;let(owner,org)=app.energy_org("efvisible").await;
 let bill=app.bill(org,None,"2026-10-01","2026-10-31",Some("100"),Some("20")).await;
 prepare_confirmed(&app,&owner,org,bill).await;
 sqlx::query("UPDATE tbl_energy_bill SET approval_state='approved' WHERE id=$1").bind(bill).execute(&app.core.pool).await.unwrap();
 let url=app.e(org,&format!("/bills/{bill}/easyflow-application"));let p=app.get(&owner,&url).await.1;
 let (status,result)=app.post(&owner,&url,json!({"action":"confirm","sourceRevision":p["sourceRevision"],"draftRevision":p["draftRevision"],"values":{}})).await;
 assert_eq!(status.as_u16(),200,"{result}");assert_eq!(result["efTask"]["state"],"queued");
}

#[actix_web::test]
async fn finance_inbox_keeps_old_pending_batches_beyond_recent_history_limit(){
 let app=TestApp::new().await;let(owner,org)=app.energy_org("pending-inbox").await;
 let route=app.e(org,"/ingest-batches");
 let first=app.post(&owner,&route,json!({"fileCount":1})).await.1;
 let(status,_)=crate::energy_recognition::upload_as(&app,&owner,&format!("{route}/{}/attachments",first["id"]),"old-pending.pdf","application/pdf",b"%PDF-1.4 test".to_vec()).await;assert_eq!(status,200);
 for _ in 0..51{app.post(&owner,&route,json!({"fileCount":1})).await;}
 let r=app.get(&owner,&format!("{route}?pendingOnly=true")).await;assert_eq!(r.0.as_u16(),200);assert!(r.1["items"].as_array().unwrap().iter().any(|x|x["id"]==first["id"]));
}

/// 需獨立 PostgreSQL、MinIO、Node 和 OpenSSL，使用本機模擬 Entra 簽章。
#[actix_web::test]
#[ignore = "run with scripts/secure-access/test-local.sh"]
async fn secure_gateway_approved_task() {
    use std::sync::Arc;
    use actix_web::{App, HttpServer};
    let app = TestApp::new().await;
    let (owner, org) = app.energy_org("secure-demo").await;
    let mail = app.member(org, "service-intake", None).await;
    let ef = app.member(org, "service-ef", None).await;
    for (actor, name, perms) in [
        (mail.id,"intake",vec!["energy:flow:act","energy:flow:view-all","energy:flow:admin","energy:attachment:upload","energy:attachment:download"]),
        (ef.id,"ef",vec!["energy:flow:admin","energy:attachment:download"]),
    ] {
        let role=expect_status!(app.post(&owner,&format!("/api/v1/orgs/{org}/rbac/roles"),json!({
            "scope":"organization","uniqueName":format!("custom:{name}"),"name":name,"permissions":perms
        })).await,201);
        expect_status!(app.post(&owner,&format!("/api/v1/orgs/{org}/rbac/grants"),
            json!({"userId":actor,"roleId":role["id"]})).await,201);
    }
    let bill = app.bill(org,None,"2026-10-01","2026-10-31",Some("100"),Some("20")).await;
    prepare_confirmed(&app,&owner,org,bill).await;
    sqlx::query("UPDATE tbl_energy_bill SET approval_state='approved' WHERE id=$1").bind(bill).execute(&app.core.pool).await.unwrap();
    let mut tx=app.core.pool.begin().await.unwrap();
    ef_tasks::enqueue_bill(&mut tx,&app.ctx(&owner,org).await,bill).await.unwrap();
    tx.commit().await.unwrap();

    let mut core=eo_platform::core::Core::new(app.core.config.clone(),app.clock.clone()).unwrap();
    let key: [u8;32] = rand::random();
    core.gateway_key=Some(key);
    let core=Arc::new(core);
    let system=energy_ops::build_system(&core);
    system.digest().unwrap();
    let system=Arc::new(system);
    let server=HttpServer::new(move || App::new().configure(|cfg| energy_ops::configure_app(cfg,&system,&core)))
        .workers(1).bind(("127.0.0.1",0)).unwrap();
    let base=format!("http://127.0.0.1:{}",server.addrs()[0].port());
    actix_web::rt::spawn(server.run());
    assert_eq!(app.http.get(format!("{base}/api/v1/auth/session")).bearer_auth(&owner.token).send().await.unwrap().status(),401);
    assert_eq!(app.http.post(format!("{base}/api/v1/auth/login")).json(&json!({"username":owner.email,"password":"password123"})).send().await.unwrap().status(),403);
    let status=tokio::process::Command::new("node").arg("--experimental-global-webcrypto")
        .arg("scripts/secure-access/test/access.test.mjs")
        .env("EO_REAL_FIXTURE",json!({"org":org,"upstream":base,"human":owner.id,"ef":ef.id,"intake":mail.id,
            "key":key.iter().map(|b|format!("{b:02x}")).collect::<String>()}).to_string())
        .status().await.unwrap();
    assert!(status.success());
    assert_eq!(app.scalar_i64("SELECT COUNT(*) FROM tbl_energy_ef_task WHERE state='awaiting_manual_submit'").await,1);
}

#[actix_web::test]
async fn tianneng_first_mail_to_invoice_task(){
 let app=TestApp::new().await;
 let (owner,org)=app.energy_org("tn-mail").await;
 let lo=app.landowner(org,"京承能源").await;
 let sid=app.station(org,lo,"11-22-3333-44-5","天能測試案場").await;
 sqlx::query("UPDATE tbl_energy_station SET spv_payee_id=$1,data=$2 WHERE id=$3")
   .bind(lo).bind(json!({"easyflowDefaults":{"companyCode":"002","expectedReceiptDays":7}})).bind(sid).execute(&app.core.pool).await.unwrap();
 let batch=app.post(&owner,&app.e(org,"/ingest-batches"),json!({"fileCount":1})).await.1;
 let base=app.e(org,&format!("/ingest-batches/{}",batch["id"]));
 let (_,attachment)=crate::energy_recognition::upload_as(&app,&owner,&format!("{base}/attachments"),"tn.pdf","application/pdf",b"%PDF-1.4 tn".to_vec()).await;
 let aid=attachment["id"].as_i64().unwrap();
 let raw=json!({"record":{"fields":{"buyerName":{"value":"天能綠電股份有限公司"}},"sourcePages":[
   {"pageNumber":1,"text":"天能綠電股份有限公司 售電電費單 未稅電能費 11-22-3333-44-5 2026年10月"},
   {"pageNumber":2,"text":"發電電號 發電表號 2026年10月 AB12345678 11223333445 CD12345678"}]}});
 sqlx::query("UPDATE tbl_energy_ingest_item SET data=$1 WHERE attachment_id=$2")
   .bind(json!({"ocrRaw":raw})).bind(aid).execute(&app.core.pool).await.unwrap();
 let id=app.bill(org,Some(sid),"2026-10-01","2026-10-31",Some("100"),None).await;
 sqlx::query("UPDATE tbl_energy_bill SET source_attachment_id=$1,doc_type='retailerSale',customer_number_raw='11-22-3333-44-5',detail_fields=$2,ocr_raw=$3 WHERE id=$4")
   .bind(aid).bind(json!({"purchaseEnergyFee":100,"electricityFeeTotal":105})).bind(raw).bind(id).execute(&app.core.pool).await.unwrap();
 let url=app.e(org,&format!("/bills/{id}/easyflow-application"));
 let old=app.get(&owner,&url).await.1;
 assert!(old["missingHandoffFields"].as_array().unwrap().contains(&json!("expectedReceiptDate")));
 let r=app.post(&owner,&format!("{base}/mail-source"),json!({"mailSources":[
   {"messageId":"forwarded","receivedDate":"2027-02-03"},{"messageId":"first","receivedAt":"2027-01-30T18:00:00Z"}]})).await;
 assert_eq!(r.0.as_u16(),200);
 let preview=app.get(&owner,&url).await.1;
 assert_eq!(preview["mailReceivedDate"],"2027-01-31");
 assert_eq!(preview["missingHandoffFields"],json!([]),"{preview}");
 let date=|p:&serde_json::Value|p["fields"].as_array().unwrap().iter().find(|f|f["key"]=="expectedReceiptDate").unwrap()["value"].clone();
 assert_eq!(date(&preview),"2027-02-28");
 let ctx=app.ctx(&owner,org).await;
 let mut tx=app.core.pool.begin().await.unwrap();
 sqlx::query("UPDATE tbl_energy_bill SET approval_state='approved' WHERE id=$1").bind(id).execute(&mut *tx).await.unwrap();
 ef_tasks::approve_and_enqueue_bill(&mut tx,&ctx,id).await.unwrap();
 tx.commit().await.unwrap();
 let task=app.post(&owner,&app.e(org,"/ef-tasks/claim"),json!({"worker":"tn-only"})).await.1;
 assert_eq!(task["task"]["payload"]["applicationType"],"invoice","{task}");
 assert_eq!(date(&task["task"]["payload"]),date(&preview));
 assert_eq!(app.scalar_i64("SELECT COUNT(*) FROM tbl_energy_ef_task").await,1);
}
