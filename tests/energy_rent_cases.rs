use crate::support::TestApp;
use serde_json::json;
#[actix_web::test]
async fn two_landowners_one_period_waits_for_both_and_queues_one_application(){
 let app=TestApp::new().await;let(admin,org)=app.energy_org("group-rent").await;
 let owner=app.landowner(org,"Owner A").await;let sid=app.station(org,owner,"GROUP","Group station").await;
 let lease=test_lease(&app,&admin,org).await;
 let rules=app.e(org,&format!("/stations/{sid}/rent-rules"));
 for (name,amount) in [("Owner A","100.10"),("Owner B","200.20")]{
  expect_status!(app.post(&admin,&rules,json!({"status":"confirmed","validFrom":"2026-11-01","cycleAnchor":"2026-11-01","cycleMonths":1,"calculationType":"fixed","fixedAmount":amount,"fixedUnit":"month","taxPercent":"0","rounding":"total","payee":name,"ruleSource":"test contract","leaseEvidence":{"status":"excerpt","attachmentIds":[lease]}})).await,200);
 }
 let read=app.e(org,&format!("/stations/{sid}/rent-payment?periodStart=2026-11-01"));
 let write=app.e(org,&format!("/stations/{sid}/rent-payment/application"));
 let items=expect_status!(app.get(&admin,&read).await,200)["items"].as_array().unwrap().clone();assert_eq!(items.len(),2);
 for (index,item) in items.iter().enumerate(){
  let saved=expect_status!(app.post(&admin,&write,json!({"ruleId":item["ruleId"],"periodStart":item["periodStart"],"periodEnd":item["periodEnd"],"sourceRevision":item["application"]["sourceRevision"],"draftRevision":0,"fields":{"paymentDate":"2026-12-10","companyName":"Test","companyCode":"002"},"invoiceTiming":"later","voucherAttachmentIds":[],"action":"confirm"})).await,200);
  assert_eq!(saved["handoff"]["state"],if index==0{"waiting"}else{"queued"});
 }
 assert_eq!(app.scalar_i64("SELECT count(*) FROM tbl_energy_ef_task WHERE state='queued'").await,1);
 let claimed=expect_status!(app.post(&admin,&app.e(org,"/ef-tasks/claim"),json!({"worker":"group-test"})).await,200);
 let r=&claimed["task"]["payload"]["rental"];assert_eq!(r["components"].as_array().unwrap().len(),2);assert_eq!(r["grossRent"],"300");
 let again=expect_status!(app.post(&admin,&app.e(org,"/ef-tasks/claim"),json!({"worker":"other"})).await,200);assert!(again["task"].is_null());
 sqlx::query("UPDATE tbl_energy_station_rent_rule SET version=version+1 WHERE station_id=$1").bind(sid).execute(&app.core.pool).await.unwrap();
 expect_status!(app.post(&admin,&app.e(org,&format!("/ef-tasks/{}",claimed["task"]["id"])),json!({"token":claimed["task"]["token"],"state":"claimed","saved":false,"submitted":false})).await,409);
}
#[actix_web::test]
async fn rental_handoff_persists_versions_and_any_group_member_can_confirm(){
 let app=TestApp::new().await;let(admin,org)=app.energy_org("rental-handoff").await;
 let owner=app.landowner(org,"Synthetic owner").await;let sid=app.station(org,owner,"HANDOFF","Synthetic station").await;
 let lease=test_lease(&app,&admin,org).await;
 let rule=json!({"status":"confirmed","validFrom":"2026-11-01","cycleAnchor":"2026-11-01","cycleMonths":1,"calculationType":"fixed","fixedAmount":"100","fixedUnit":"month","taxPercent":"5","rounding":"total","payee":"Synthetic owner","ruleSource":"verified","leaseEvidence":{"status":"excerpt","attachmentIds":[lease]}});
 expect_status!(app.post(&admin,&app.e(org,&format!("/stations/{sid}/rent-rules")),rule).await,200);

 let read=app.e(org,&format!("/stations/{sid}/rent-payment"));let write=format!("{read}/application");let read=format!("{read}?periodStart=2026-11-01");
 let batch=expect_status!(app.post(&admin,&app.e(org,"/ingest-batches"),json!({"fileCount":1})).await,200);
 let(status,attachment)=crate::energy_recognition::upload_as(&app,&admin,&app.e(org,&format!("/ingest-batches/{}/attachments",batch["id"])),"voucher.pdf","application/pdf",b"%PDF-1.4\n% synthetic voucher\n".to_vec()).await;assert_eq!(status,200);
 let item=expect_status!(app.get(&admin,&read).await,200)["items"][0].clone();
 let mut body=json!({"ruleId":item["ruleId"],"periodStart":item["periodStart"],"periodEnd":item["periodEnd"],"sourceRevision":item["application"]["sourceRevision"],"draftRevision":0,"fields":{"applicant":"Synthetic clerk"},"invoiceTiming":"later","voucherAttachmentIds":[attachment["id"]],"action":"save"});
 body["voucherDueDate"]=json!("2026-02-30");expect_status!(app.post(&admin,&write,body.clone()).await,400);
 body["voucherDueDate"]=json!("2026-12-20");
 let saved=expect_status!(app.post(&admin,&write,body.clone()).await,200);assert_eq!(saved["application"]["draftRevision"],1);assert_eq!(saved["invoiceTiming"],"later");assert_eq!(saved["application"]["fields"]["applicant"],"Synthetic clerk");assert_eq!(saved["application"]["voucherDueDate"],"2026-12-20");
 expect_status!(app.post(&admin,&write,body.clone()).await,409);
 let clerk=app.member(org,"rent-clerk",Some("energy:operator")).await;
 body["draftRevision"]=json!(1);body["action"]=json!("confirm");expect_status!(app.post(&clerk,&write,body.clone()).await,403);
 let dept:i64=sqlx::query_scalar("INSERT INTO tbl_energy_department(organization_id,key,name) VALUES($1,$2,'Rental review') RETURNING id").bind(org).bind(eo_domain::workflow_defs::DEPT_RENT_REVIEW).fetch_one(&app.core.pool).await.unwrap();
 sqlx::query("INSERT INTO mn_energy_department_member(department_id,user_id,role) VALUES($1,$2,'member')").bind(dept).bind(clerk.id).execute(&app.core.pool).await.unwrap();
 let confirmed=expect_status!(app.post(&clerk,&write,body.clone()).await,200);assert_eq!(confirmed["application"]["state"],"dataConfirmed");assert_eq!(confirmed["application"]["confirmedBy"],clerk.id);assert!(!confirmed["application"]["missingFields"].as_array().unwrap().is_empty());assert_eq!(confirmed["paymentAllowed"],false);
 let bill_count:i64=sqlx::query_scalar("SELECT count(*) FROM tbl_energy_bill WHERE station_id=$1").bind(sid).fetch_one(&app.core.pool).await.unwrap();assert_eq!(bill_count,0);
 let refresh=expect_status!(app.get(&admin,&read).await,200);assert_eq!(refresh["items"][0]["application"]["state"],"dataConfirmed");
 assert_eq!(confirmed["handoff"]["state"],"waiting");
 body["draftRevision"]=json!(2);body["fields"]=json!({"companyName":"Test","companyCode":"002","paymentDate":"2026-12-10"});
 let ready=expect_status!(app.post(&clerk,&write,body.clone()).await,200);
 assert_eq!(ready["handoff"]["state"],"queued","{}",ready);
 assert_eq!(app.scalar_i64("SELECT count(*) FROM tbl_energy_ef_task WHERE state='queued'").await,1);
 let claimed=expect_status!(app.post(&admin,&app.e(org,"/ef-tasks/claim"),json!({"worker":"rent-test"})).await,200);
 assert_eq!(claimed["task"]["payload"]["kind"],"rent");
 assert_eq!(claimed["task"]["payload"]["attachments"][1]["id"],attachment["id"]);
 assert_eq!(claimed["task"]["payload"]["attachments"][1]["originalFilename"],"voucher.pdf");
 assert_eq!(claimed["task"]["payload"]["attachments"][1]["hash"].as_str().unwrap().len(),64);
 assert_eq!(claimed["task"]["payload"]["rental"]["application"]["state"],"dataConfirmed");
 sqlx::query("UPDATE tbl_energy_attachment SET deleted_at=clock_timestamp() WHERE id=$1").bind(attachment["id"].as_i64().unwrap()).execute(&app.core.pool).await.unwrap();
 let missing_voucher=expect_status!(app.get(&admin,&read).await,200);assert_eq!(missing_voucher["items"][0]["application"]["state"],"stale");body["draftRevision"]=json!(3);expect_status!(app.post(&clerk,&write,body.clone()).await,404);
 expect_status!(app.post(&admin,&app.e(org,&format!("/ef-tasks/{}",claimed["task"]["id"])),json!({"token":claimed["task"]["token"],"state":"claimed","saved":false,"submitted":false})).await,409);
 assert_eq!(app.scalar_i64("SELECT count(*) FROM tbl_energy_ef_task WHERE state='needs_attention'").await,1);
 sqlx::query("UPDATE tbl_energy_station_rent_rule SET rule=jsonb_set(rule,'{fixedAmount}','\"101\"'::jsonb),version=version+1 WHERE station_id=$1").bind(sid).execute(&app.core.pool).await.unwrap();
 let stale=expect_status!(app.get(&admin,&read).await,200);assert_eq!(stale["items"][0]["application"]["state"],"stale");assert_eq!(stale["items"][0]["application"]["fields"]["applicant"],"Synthetic clerk");
 body["draftRevision"]=json!(3);expect_status!(app.post(&clerk,&write,body.clone()).await,409);
 sqlx::query("UPDATE tbl_energy_station_rent_rule SET rule=jsonb_set(rule - 'fixedAmount','{status}','\"pending\"'::jsonb),status='pending',version=version+1 WHERE station_id=$1").bind(sid).execute(&app.core.pool).await.unwrap();
 let pending=expect_status!(app.get(&admin,&read).await,200)["items"][0].clone();body["sourceRevision"]=pending["application"]["sourceRevision"].clone();expect_status!(app.post(&clerk,&write,body).await,422);

}
include!("rent_recipients.inc.rs");

#[actix_web::test]
async fn independent_payees_adjustment_and_archive(){
 let app=TestApp::new().await;let(admin,org)=app.energy_org("group-rent").await;
 let owner=app.landowner(org,"Owner A").await;let sid=app.station(org,owner,"GROUP","Group station").await;
 let lease=test_lease(&app,&admin,org).await;
 let rules=app.e(org,&format!("/stations/{sid}/rent-rules"));
 for (name,amount) in [("Owner A","91"),("Owner B","200.20")]{
  expect_status!(app.post(&admin,&rules,json!({"paymentMode":"separate","status":"confirmed","validFrom":"2026-11-01","cycleAnchor":"2026-11-01","cycleMonths":1,"calculationType":"fixed","fixedAmount":amount,"fixedUnit":"month","taxPercent":"0","rounding":"total","payee":name,"ruleSource":"test contract","leaseEvidence":{"status":"excerpt","attachmentIds":[lease]}})).await,200);
 }
 let read=app.e(org,&format!("/stations/{sid}/rent-payment?periodStart=2026-11-01"));
 let write=app.e(org,&format!("/stations/{sid}/rent-payment/application"));
 let items=expect_status!(app.get(&admin,&read).await,200)["items"].as_array().unwrap().clone();assert_eq!(items.len(),2);
 for (index,item) in items.iter().enumerate(){
  let saved=expect_status!(app.post(&admin,&write,json!({"ruleId":item["ruleId"],"periodStart":item["periodStart"],"periodEnd":item["periodEnd"],"sourceRevision":item["application"]["sourceRevision"],"draftRevision":0,"fields":{"paymentDate":"2026-12-10","companyName":"Test","companyCode":"002"},"invoiceTiming":"later","voucherAttachmentIds":[],"action":"confirm","adjustment":if index==0{json!({"delta":-1,"reason":"核對尾差"})}else{serde_json::Value::Null}})).await,200);
  assert_eq!(saved["handoff"]["state"],"queued");
 }
 assert_eq!(app.scalar_i64("SELECT count(*) FROM tbl_energy_ef_task WHERE state='queued'").await,2);

 let config=app.e(org,"/archive/config");
 let mut c=app.get(&admin,&config).await.1["config"].clone();c["enabled"]=json!(true);c["root"]=json!("Z:\\");
 expect_status!(app.post(&admin,&config,c).await,200);
 let jobs=app.get(&admin,&app.e(org,"/archive/rent")).await.1;
 let rows=jobs["jobs"].as_array().unwrap();assert_eq!(rows.len(),2);
 let j=rows.iter().find(|j|j["snapshot"]["rental"]["payee"]=="Owner A").unwrap();
 assert_eq!(j["snapshot"]["rental"]["grossRent"],"90");
 assert_eq!(j["snapshot"]["rental"]["adjustment"]["original"],"91");
 let r=app.e(org,"/archive/rent/result");
 expect_status!(app.post(&admin,&r,json!({"taskId":j["taskId"],"revision":j["revision"],"state":"retry","reason":"offline"})).await,200);
 assert_eq!(app.scalar_i64("SELECT count(*) FROM tbl_energy_rent_archive WHERE state='retry'").await,1);
 assert_eq!(app.scalar_i64("SELECT count(*) FROM tbl_energy_ef_task WHERE state='queued'").await,2);
 let next=app.get(&admin,&app.e(org,&format!("/stations/{sid}/rent-payment?periodStart=2026-12-01"))).await.1;
 assert!(next["items"].as_array().unwrap().iter().any(|i|i["payee"]=="Owner A"&&i["grossRent"]=="91"));
}

#[actix_web::test]
async fn seven_fixed_without_bills_one_archive_and_one_payment(){check_seven(false).await;}
#[actix_web::test]
async fn seven_fixed_by_station_ids_uses_one_annual_total(){check_seven(true).await;}
async fn check_seven(by_id:bool){
 let app=TestApp::new().await;let(admin,org)=app.energy_org("fixed-seven").await;
 let owner=app.landowner(org,"Owner").await;
 let lease=test_lease(&app,&admin,org).await;
 let meters:Vec<_>=(0..7).map(|i|format!("1234567890{i}")).collect();
 let mut stations=vec![];
 for m in &meters{
  let sid=app.station(org,owner,m,m).await;stations.push(sid);
 }
 for sid in &stations{
  let g=if by_id{json!({"key":"seven","source":"付款表 202607210009","calculation":"fixedGroupOnce","stationIds":stations,"representativeStationId":stations[2]})}else{json!({"key":"seven","source":"test","calculation":"fixedGroupOnce","meters":meters,"representativeMeter":meters[2]})};
  let mut rule=json!({"status":"confirmed","paymentGroup":g,"validFrom":"2026-01-01","cycleAnchor":"2026-01-01","cycleMonths":12,"calculationType":"fixed","fixedAmount":"7000","fixedUnit":"year","taxPercent":"0","rounding":"total","payee":"Owner","ruleSource":"test contract","leaseEvidence":{"status":"excerpt","attachmentIds":[lease]}});
  if by_id{rule["fixedAmount"]=json!("798820");rule["taxPercent"]=json!("5");rule["taxMode"]=json!("added");}
  expect_status!(app.post(&admin,&app.e(org,&format!("/stations/{sid}/rent-rules")),rule).await,200);
 }
 for (n,sid) in stations.iter().enumerate(){
  let read=app.e(org,&format!("/stations/{sid}/rent-payment?periodStart=2026-01-01"));
  let write=app.e(org,&format!("/stations/{sid}/rent-payment/application"));
  let result=expect_status!(app.get(&admin,&read).await,200);
  let item=&result["items"][0];
  assert!(item["paymentGroupPreview"]["grossRent"].is_string(),"{} {} {}",item["paymentGroupIssue"],item["issues"],item["sourceBlockers"]);
  let mut body=json!({"ruleId":item["ruleId"],"periodStart":item["periodStart"],"periodEnd":item["periodEnd"],"sourceRevision":item["application"]["sourceRevision"],"draftRevision":0,"fields":{"paymentDate":"2027-01-10","companyName":"Test","companyCode":"002"},"invoiceTiming":"later","voucherAttachmentIds":[],"action":"confirm"});
  if n==2&&!by_id{body["adjustment"]=json!({"delta":1,"reason":"核對尾差"});}
  let v=expect_status!(app.post(&admin,&write,body).await,200);
  assert_eq!(v["handoff"]["state"],if n==6{"queued"}else{"waiting"},"{}",v["handoff"]);
 }
 assert_eq!(app.scalar_i64("SELECT count(*) FROM tbl_energy_rent_archive").await,1);
 assert_eq!(app.scalar_i64("SELECT count(*) FROM tbl_energy_ef_task").await,1);
 let task=expect_status!(app.post(&admin,&app.e(org,"/ef-tasks/claim"),json!({"worker":"seven"})).await,200);
 let p=&task["task"]["payload"];
 assert_eq!(p["stationId"],stations[2]);assert_eq!(p["rental"]["grossRent"],if by_id{"838761"}else{"7001"});
}

#[actix_web::test]
async fn january_payment_independent_year_and_month(){
 let app=TestApp::new().await;let(admin,org)=app.energy_org("group-rent").await;
 let owner=app.landowner(org,"Owner A").await;let sid=app.station(org,owner,"GROUP","Group station").await;
 let lease=test_lease(&app,&admin,org).await;
 let rules=app.e(org,&format!("/stations/{sid}/rent-rules"));
 for (name,amount) in [("Owner A","91"),("Owner B","200.20")]{
  expect_status!(app.post(&admin,&rules,json!({"paymentMode":"separate","status":"confirmed","validFrom":"2026-01-01","cycleAnchor":"2026-01-01","cycleMonths":if name=="Owner A"{12}else{1},"calculationType":"fixed","fixedAmount":amount,"fixedUnit":if name=="Owner A"{"year"}else{"month"},"taxPercent":"0","rounding":"total","payee":name,"ruleSource":"test contract","leaseEvidence":{"status":"excerpt","attachmentIds":[lease]}})).await,200);
 }
 let read=app.e(org,&format!("/stations/{sid}/rent-payment?paymentMonth=2027-01"));
 let write=app.e(org,&format!("/stations/{sid}/rent-payment/application"));
 let items=expect_status!(app.get(&admin,&read).await,200)["items"].as_array().unwrap().clone();assert_eq!(items.len(),2);
 for item in &items {
  assert_eq!(item["periodEnd"],"2026-12-31");assert_eq!(item["periodStart"],if item["payee"]=="Owner A"{"2026-01-01"}else{"2026-12-01"});
  let saved=expect_status!(app.post(&admin,&write,json!({"ruleId":item["ruleId"],"periodStart":item["periodStart"],"periodEnd":item["periodEnd"],"sourceRevision":item["application"]["sourceRevision"],"draftRevision":0,"fields":{"paymentDate":"2027-01-10","companyName":"Test","companyCode":"002"},"invoiceTiming":"later","voucherAttachmentIds":[],"action":"confirm"})).await,200);
  assert_eq!(saved["handoff"]["state"],"queued");
 }
 assert_eq!(app.scalar_i64("SELECT count(*) FROM tbl_energy_ef_task WHERE state='queued'").await,2);

}

#[actix_web::test]
async fn renewal_does_not_reprice_prior_month(){
 let app=TestApp::new().await;let(admin,org)=app.energy_org("group-rent").await;
 let owner=app.landowner(org,"Owner A").await;let sid=app.station(org,owner,"GROUP","Group station").await;
 let lease=test_lease(&app,&admin,org).await;
 let rules=app.e(org,&format!("/stations/{sid}/rent-rules"));
 for (start,end,amount) in [("2026-11-01",Some("2026-11-30"),"91"),("2026-12-01",None,"100")]{
  expect_status!(app.post(&admin,&rules,json!({"paymentMode":"separate","status":"confirmed","validFrom":start,"validTo":end,"cycleAnchor":start,"cycleMonths":1,"calculationType":"fixed","fixedAmount":amount,"fixedUnit":"month","taxPercent":"0","rounding":"total","payee":"Owner A","ruleSource":"test contract","leaseEvidence":{"status":"excerpt","attachmentIds":[lease]}})).await,200);
 }
 for (period,amount) in [("2026-12-01","100"),("2026-11-01","91")] {
   let read=app.e(org,&format!("/stations/{sid}/rent-payment?periodStart={period}"));
   let res=expect_status!(app.get(&admin,&read).await,200);
   let rows=res["items"].as_array().unwrap();
   assert_eq!(rows.len(),1);
   assert_eq!(rows[0]["grossRent"],amount);
 }
}
