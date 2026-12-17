use crate::support::TestApp;
use eo_energy::workflow::engine::tasks::{self,ActionInput};
use eo_domain::workflow_defs::DEPT_BILL_REVIEW;
use serde_json::json;

#[actix_web::test]
async fn bill_review_without_rent_contract_rules_or_station_binding() {
 let app=TestApp::new().await; let (admin,org)=app.energy_org("split-review").await;
 let dept=app.department(org,DEPT_BILL_REVIEW,"電費審核").await;
 app.dept_member(dept,&admin,"member").await;
 for n in 0..4 {let u=app.member(org,&format!("reviewer-{n}"),Some("energy:operator")).await;app.dept_member(dept,&u,"member").await;}
 let lo=app.landowner(org,"測試").await;let station=app.station(org,lo,"SPLIT-1","測試案場").await;
 let bill=app.bill(org,Some(station),"2026-09-01","2026-09-30",Some("5035"),None).await;
 sqlx::query("UPDATE tbl_energy_bill SET review_status='pendingContract',doc_type='consumptionDevice' WHERE id=$1").bind(bill).execute(&app.core.pool).await.unwrap();
 let batch=expect_status!(app.post(&admin,&app.e(org,"/ingest-batches"),json!({"fileCount":1})).await,200);
 let (s,a)=crate::energy_recognition::upload_as(&app,&admin,&app.e(org,&format!("/ingest-batches/{}/attachments",batch["id"])),"source.pdf","application/pdf",b"%PDF-1.4\n% test\n".to_vec()).await;assert_eq!(s,200);
 sqlx::query("UPDATE tbl_energy_bill SET source_attachment_id=$1 WHERE id=$2").bind(a["id"].as_i64().unwrap()).bind(bill).execute(&app.core.pool).await.unwrap();
 let started=expect_status!(app.post(&admin,&app.e(org,&format!("/bills/{bill}/submit")),json!({})).await,200);
 let exec=started["id"].as_i64().unwrap();let task=app.tasks(exec).await.into_iter().find(|t|t.node_key=="platform-review").unwrap();
 assert_eq!(app.candidates(task.id).await.iter().filter(|c| c.0=="potentialOwner").count(),5);
 let outsider=app.member(org,"outside",Some("energy:operator")).await;
 expect_status!(app.post(&outsider,&app.e(org,&format!("/tasks/{}/claim",task.id)),json!({})).await,403);
 let ctx=app.ctx(&admin,org).await;
 in_tx!(app,tx=>tasks::claim(&mut tx,&ctx,task.id).await).unwrap();
 in_tx!(app,tx=>tasks::perform_action(&mut tx,&ctx,task.id,ActionInput{action_key:"pass".into(),..Default::default()}).await).unwrap();
 let state:String=sqlx::query_scalar("SELECT approval_state FROM tbl_energy_bill WHERE id=$1").bind(bill).fetch_one(&app.core.pool).await.unwrap();assert_eq!(state,"approved");
 assert!(!app.tasks(exec).await.iter().any(|t|t.node_key=="calc"));
 expect_status!(app.post(&admin,&app.e(org,&format!("/bills/{bill}/submit")),json!({})).await,409);

 // 收件台入口也必須走同一條獨立審核；不受舊 workflowPinned 設定影響。
 let b2=app.bill(org,Some(station),"2026-10-01","2026-10-31",Some("4770"),None).await;
 sqlx::query("UPDATE tbl_energy_bill SET review_status='pendingContract',doc_type='renewableSurplus',source_attachment_id=$1 WHERE id=$2").bind(a["id"].as_i64().unwrap()).bind(b2).execute(&app.core.pool).await.unwrap();
 let item:i64=sqlx::query_scalar("INSERT INTO tbl_energy_ingest_item (organization_id,batch_id,attachment_id,original_filename,doc_type,workflow_key,status,data,bill_id) VALUES ($1,$2,$3,'source.pdf','renewableSurplus','bill-approval','extracted','{\"workflowPinned\":true}'::jsonb,$4) RETURNING id")
    .bind(org).bind(batch["id"].as_i64().unwrap()).bind(a["id"].as_i64().unwrap()).bind(b2).fetch_one(&app.core.pool).await.unwrap();
 let ex=in_tx!(app,tx=>eo_energy::ingest::service::submit_item(&mut tx,&ctx,item,None).await).unwrap();
 assert_eq!(ex.len(),1);assert_eq!(ex[0].workflow_key.as_deref(),Some("bill-data-review"));
 assert!(in_tx!(app,tx=>eo_energy::ingest::service::submit_bill(&mut tx,&ctx,b2,None).await).is_err());
 let t=app.tasks(ex[0].id).await.into_iter().find(|t|t.node_key=="platform-review").unwrap();
 in_tx!(app,tx=>tasks::claim(&mut tx,&ctx,t.id).await).unwrap();
 in_tx!(app,tx=>tasks::perform_action(&mut tx,&ctx,t.id,ActionInput{action_key:"pass".into(),..Default::default()}).await).unwrap();
 assert!(!app.tasks(ex[0].id).await.iter().any(|t|t.node_key=="calc"));
}

#[actix_web::test]
async fn retailer_uses_shared_bill_group_even_with_legacy_override_excludes_rent() {
 let app=TestApp::new().await;let(admin,org)=app.energy_org("source-groups").await;
 let lo=app.landowner(org,"測試").await;let station=app.station(org,lo,"GROUP-1","測試來源組別").await;
 let bill=app.bill(org,Some(station),"2026-01-01","2026-01-31",Some("100"),None).await;
 sqlx::query("UPDATE tbl_energy_bill SET doc_type='retailerSale' WHERE id=$1").bind(bill).execute(&app.core.pool).await.unwrap();
 let url=app.e(org,&format!("/bills/{bill}"));

 expect_status!(app.patch(&admin,&url,json!({"reviewGroup":"rent-reviewers"})).await,400);
 let dept=app.department(org,DEPT_BILL_REVIEW,"電費審核").await;
 let mut reviewers=Vec::new();for n in 0..5{let u=app.member(org,&format!("tian-{n}"),Some("energy:operator")).await;app.dept_member(dept,&u,"member").await;reviewers.push(u);}
 let other=app.member(org,"rent-only",Some("energy:operator")).await;
 let pd=app.department(org,"rent-reviewers","租金審核").await;app.dept_member(pd,&other,"member").await;
 expect_status!(app.patch(&admin,&url,json!({"reviewGroup":"tianneng-reviewers"})).await,200);
 let started=expect_status!(app.post(&admin,&format!("{url}/submit"),json!({})).await,200);
 let exec=started["id"].as_i64().unwrap();let task=app.tasks(exec).await.into_iter().find(|t|t.node_key=="platform-review").unwrap();
 assert_eq!(app.candidates(task.id).await.iter().filter(|c|c.0=="potentialOwner").count(),5);
 expect_status!(app.post(&other,&app.e(org,&format!("/tasks/{}/claim",task.id)),json!({})).await,403);
 let locked=app.patch(&admin,&url,json!({"reviewGroup":"bill-reviewers"})).await;assert!([403,409].contains(&locked.0.as_u16()));
 let first=&reviewers[0];expect_status!(app.post(first,&app.e(org,&format!("/tasks/{}/claim",task.id)),json!({})).await,200);
 // No attachment has been supplied: routing works but completion must still be blocked.
 expect_status!(app.post(first,&app.e(org,&format!("/tasks/{}/actions",task.id)),json!({"actionKey":"pass"})).await,422);
}

#[actix_web::test]
async fn grouped_three_meters() {
 for partial in [false,true] {
 let app=TestApp::new().await; let (admin,org)=app.energy_org("group-review").await;
 let dept=app.department(org,DEPT_BILL_REVIEW,"電費審核").await;
 app.dept_member(dept,&admin,"member").await;
 let other=app.member(org,"second",Some("energy:operator")).await;
 app.dept_member(dept,&other,"member").await;
 let lo=app.landowner(org,"京承能源").await;

 let batch=expect_status!(app.post(&admin,&app.e(org,"/ingest-batches"),json!({"fileCount":1})).await,200);
 let (s,a)=crate::energy_recognition::upload_as(&app,&admin,&app.e(org,&format!("/ingest-batches/{}/attachments",batch["id"])),"source.pdf","application/pdf",format!("%PDF-1.4 test {partial}").into_bytes()).await;assert_eq!(s,200);
 let source=a["id"].as_i64().unwrap();
 let meters=["03-43-2888-92-2","03-43-2888-94-4","03-43-2888-96-6"];
 let (_,fee)=crate::energy_recognition::upload_as(&app,&admin,&app.e(org,&format!("/ingest-batches/{}/attachments",batch["id"])),"fees.pdf","application/pdf",b"%PDF-1.4 fee".to_vec()).await;
 let mut raw=json!({"meterGroup":{"netTotal":300.0,"meters":meters},"record":{"fields":{"buyerName":{"value":"天能綠電股份有限公司"}},"sourcePages":[
 {"pageNumber":1,"text":"天能綠電股份有限公司 2026年11月 售電電費單\n電費單名稱 京承-必翔電動機車3案 案場評鑑費 0\n未稅電能費 300\n營業稅 15\n總計電費(含稅) 315\n應付總金額(含稅) 315\n電號 轉供度數 購售電費率 未稅電能費\n03-43-2888-92-2 20 5.0000 100\n03-43-2888-94-4 20 5.0000 100\n03-43-2888-96-6 20 5.0000 100"},
 {"pageNumber":2,"text":"發電電號 發電表號 2026年11月 AB12345678 03432888922 CD12345678"},
 {"pageNumber":3,"text":"發電電號 發電表號 2026年11月 AB12345678 03432888944 CD12345678"},
 {"pageNumber":4,"text":"發電電號 發電表號 2026年11月 AB12345678 03432888966 CD12345678"}]}});
 let fees=raw["record"]["sourcePages"].as_array_mut().unwrap().split_off(1);
 sqlx::query("UPDATE tbl_energy_ingest_item SET data=$1 WHERE attachment_id=$2").bind(json!({"ocrRaw":{"record":{"sourcePages":fees}}})).bind(fee["id"].as_i64().unwrap()).execute(&app.core.pool).await.unwrap();
 sqlx::query("UPDATE tbl_energy_ingest_item SET data=$1 WHERE attachment_id=$2").bind(json!({"ocrRaw":raw})).bind(source).execute(&app.core.pool).await.unwrap();
 expect_status!(app.post(&admin,&app.e(org,&format!("/ingest-batches/{}/mail-source",batch["id"])),json!({"mailSources":[{"messageId":format!("mail-{partial}"),"receivedDate":"2026-12-16"}]})).await,200);
 let mut ids=vec![];
 for (i,m) in meters.iter().enumerate(){
 let station=app.station(org,lo,&format!("M{partial}{i}"),&format!("必翔{partial}{i}")).await;
 sqlx::query("UPDATE tbl_energy_station SET spv_payee_id=$1,data=$3 WHERE id=$2").bind(lo).bind(station).bind(json!({"easyflowDefaults":{"companyCode":"002"}})).execute(&app.core.pool).await.unwrap();
 let b=app.bill(org,Some(station),"2026-11-01","2026-11-30",Some("100"),None).await;
 sqlx::query("UPDATE tbl_energy_bill SET source_attachment_id=$1,customer_number_raw=$2,doc_type='retailerSale',detail_fields=$3,ocr_raw=$4,review_status='reviewed' WHERE id=$5")
 .bind(source).bind(m).bind(json!({"purchaseEnergyFee":100})).bind(&raw).bind(b).execute(&app.core.pool).await.unwrap();
 let started=expect_status!(app.post(&admin,&app.e(org,&format!("/bills/{b}/submit")),json!({})).await,200);
 let e=started["id"].as_i64().unwrap();let t=app.tasks(e).await.into_iter().find(|t|t.node_key=="platform-review").unwrap().id;
 ids.push((e,t));
 if partial && i!=1 {
 expect_status!(app.post(&admin,&app.e(org,&format!("/tasks/{t}/claim")),json!({})).await,200);
 expect_status!(app.post(&admin,&app.e(org,&format!("/tasks/{t}/actions")),json!({"actionKey":"pass"})).await,200);
 }
 }
 let (e,t)=ids[1];
 expect_status!(app.post(&admin,&app.e(org,&format!("/tasks/{t}/claim")),json!({})).await,200);
 let v=expect_status!(app.get(&admin,&app.e(org,&format!("/executions/{e}/actions"))).await,200);
 assert_eq!(v["reviewGroup"]["complete"],true,"{v}");
 let url=app.e(org,&format!("/tasks/{t}/actions"));
 let body=json!({"actionKey":"pass","reviewGroup":v["reviewGroup"]});
 let mut stale=body.clone();stale["reviewGroup"]["netTotal"]=json!("999");
 expect_status!(app.post(&admin,&url,stale).await,409);
 if !partial {
 let last=ids[2].1;
 expect_status!(app.post(&other,&app.e(org,&format!("/tasks/{last}/claim")),json!({})).await,200);
 assert_ne!(app.post(&admin,&url,body.clone()).await.0,200);
 assert_eq!(app.tasks(ids[0].0).await[0].state,"ready");
 expect_status!(app.post(&other,&app.e(org,&format!("/tasks/{last}/release")),json!({})).await,200);
 }
 expect_status!(app.post(&admin,&url,body.clone()).await,200);
 assert_ne!(app.post(&admin,&url,body).await.0,200);
 let count:i64=sqlx::query_scalar("SELECT count(*) FROM tbl_energy_bill WHERE source_attachment_id=$1 AND approval_state='approved'").bind(source).fetch_one(&app.core.pool).await.unwrap();
 assert_eq!(count,3);
 let leader=v["reviewGroup"]["leaderBillId"].as_i64().unwrap();
 let preview=app.get(&admin,&app.e(org,&format!("/bills/{leader}/easyflow-application"))).await.1;
 assert_eq!(preview["missingHandoffFields"],json!([]),"{} {}",preview["missingHandoffFields"],preview["invoiceAttachmentPairing"]);
 assert_eq!(app.scalar_i64("SELECT COUNT(*) FROM tbl_energy_ef_task").await,1);
 let job=app.post(&admin,&app.e(org,"/ef-tasks/claim"),json!({"worker":"group"})).await.1;
 assert_eq!(job["task"]["payload"]["applicationType"],"invoice","{job}");
 assert_eq!(job["task"]["payload"]["attachments"].as_array().unwrap().len(),2);
 assert!(job["task"]["payload"].to_string().contains("天能綠電向京承能源購買綠電（必翔電動機車3案）"),"{job}");
 assert_eq!(job["task"]["payload"]["billId"],leader,"{job}");
 let key:String=sqlx::query_scalar("SELECT subject_key FROM tbl_energy_ef_task WHERE id=$1").bind(job["task"]["id"].as_i64().unwrap()).fetch_one(&app.core.pool).await.unwrap();
 assert_eq!(key,format!("bill:{leader}"));
 }
}
