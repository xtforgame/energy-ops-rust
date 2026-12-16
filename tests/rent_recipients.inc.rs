#[actix_web::test]
async fn agency_project_invoice_and_calculation(){
 let app=TestApp::new().await;let(admin,org)=app.energy_org("agency").await;
 let owner=app.landowner(org,"恩富資本").await;
 sqlx::query("UPDATE tbl_energy_landowner SET party_type='subsidiary',data=jsonb_build_object('easyflowCompanyCode','016') WHERE id=$1").bind(owner).execute(&app.core.pool).await.unwrap();
 for (n,code) in ["111BNF0001","111BNF0002","112BNF0003"].iter().enumerate(){
 let sid=app.station(org,owner,code,code).await;
 sqlx::query("UPDATE tbl_energy_station SET spv_payee_id=$1,project_code=$2 WHERE id=$3").bind(owner).bind(code).bind(sid).execute(&app.core.pool).await.unwrap();
 let rules=app.e(org,&format!("/stations/{sid}/rent-rules"));
 let sample=json!({"sourceProjectCode":code,"calculationType":"areaRate","unitRate":300000,"areaUnit":"hectare","rateAreaUnit":"hectare","ratePeriod":"year","cycleMonths":12,"status":"pending","leaseEvidence":{"status":"missing","attachmentIds":[]},"ruleSource":"資產及義務項目清單","payee":"詳北門地主明細表"});
 let actual=std::env::var("EO_COHORT_INPUT").ok().map(|path|{
  let stations:Vec<serde_json::Value>=serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
  let s=stations.iter().find(|s|s["company"]=="恩富資本"&&s["rules"].as_array().is_some_and(|rows|rows.len()==1&&rows[0]["rule"]["sourceProjectCode"]==*code)).unwrap();
  assert_eq!(s["data"]["easyflowDefaults"]["companyCode"],"016");
  s["rules"][0]["rule"].clone()
 });
 let r=expect_status!(app.post(&admin,&rules,actual.unwrap_or(sample)).await,200);
 let mut change=json!({"id":r["id"],"expectedVersion":1,"recipientChange":{"periodStart":"2027-01-01","periodEnd":"2027-12-31","reason":"測試清冊","owners":[{"parcel":"A","owner":"甲","payee":"乙","area":"0.25"},{"parcel":"B","owner":"丙","payee":"丙","area":"1"}]}});
 expect_status!(app.post(&admin,&rules,change.clone()).await,200);
 expect_status!(app.post(&admin,&rules,change.clone()).await,409);
 change["expectedVersion"]=json!(2);change["recipientChange"]["owners"][1]["parcel"]=json!("A");
 expect_status!(app.post(&admin,&rules,change).await,422);
 let read=app.e(org,&format!("/stations/{sid}/rent-payment"));
 let item=expect_status!(app.get(&admin,&read).await,200)["items"][0].clone();
 assert_eq!(item["grossRent"],"393750");assert_eq!(item["tax"],"18750");
 let mut body=json!({"ruleId":r["id"],"periodStart":item["periodStart"],"periodEnd":item["periodEnd"],"sourceRevision":item["application"]["sourceRevision"],"draftRevision":0,"fields":{"paymentDate":"2027-12-28"},"invoiceTiming":"before","action":"confirm","voucherAttachmentIds":[]});
 let write=format!("{read}/application");
 expect_status!(app.post(&admin,&write,body.clone()).await,422);
 let part=reqwest::multipart::Part::bytes(format!("%PDF-1.4\nmock {n}\n%%EOF").into_bytes()).file_name("invoice.pdf").mime_str("application/pdf").unwrap();
 let upload=TestApp::send(app.req(Some(&admin),reqwest::Method::POST,&app.e(org,&format!("/stations/{sid}/rent-invoice"))).multipart(reqwest::multipart::Form::new().part("file",part))).await;
 let inv=expect_status!(upload,200);body["voucherAttachmentIds"]=json!([inv["id"]]);
 let saved=expect_status!(app.post(&admin,&write,body).await,200);
 assert_eq!(saved["handoff"]["state"],"queued","{}",saved);
 let frozen=json!({"id":r["id"],"expectedVersion":2,"recipientChange":{"periodStart":"2027-01-01","periodEnd":"2027-12-31","reason":"禁止改已確認期間","owners":[{"parcel":"A","owner":"甲","payee":"丁","area":"1"}]}});
 expect_status!(app.post(&admin,&rules,frozen).await,409);
 let job=expect_status!(app.post(&admin,&app.e(org,"/ef-tasks/claim"),json!({"worker":"test-agency"})).await,200);
 let cfg=app.e(org,"/archive/config");
 let mut c=app.get(&admin,&cfg).await.1["config"].clone();
 c["enabled"]=json!(true);c["root"]=json!("Z:\\");c["stampStation"]=json!(true);
 expect_status!(app.post(&admin,&cfg,c).await,200);
 let t=expect_status!(app.post(&admin,&app.e(org,&format!("/archive/tasks/{}/claim",inv["id"])),json!({})).await,200);
 let payload=&t["task"]["payload"];
 assert_eq!(payload["documents"][0]["periodStart"],"2027-01-01","{payload}");
 assert_eq!(payload["documents"][0]["invoiceKind"],"rent");
 assert_eq!(payload["config"]["stampStation"],false);
 let p=&job["task"]["payload"];assert_eq!(p["attachments"][0]["id"],inv["id"]);assert_eq!(p["rental"]["payee"],"雲豹能源科技股份有限公司");assert_eq!(p["rental"]["ownerDetails"][0]["payee"],"乙");
 }
}

#[actix_web::test]
async fn recipient_effective_without_contract(){
 let app=TestApp::new().await;let(admin,org)=app.energy_org("recipient").await;
 let owner=app.landowner(org,"甲").await;let sid=app.station(org,owner,"REC","案場").await;
 let rules=app.e(org,&format!("/stations/{sid}/rent-rules"));
 let r=expect_status!(app.post(&admin,&rules,json!({"status":"confirmed","validFrom":"2026-01-01","cycleAnchor":"2026-01-01","cycleMonths":1,"calculationType":"fixed","fixedAmount":"8000","fixedUnit":"month","taxPercent":"0","rounding":"total","payee":"甲","ruleSource":"test","leaseEvidence":{"status":"missing","attachmentIds":[]}})).await,200);
 let read=app.e(org,&format!("/stations/{sid}/rent-payment?periodStart=2026-10-01"));
 let old=expect_status!(app.get(&admin,&read).await,200)["items"][0].clone();
 for (v,name,date) in [(1,"乙","2026-11-01"),(2,"丙","2026-12-01")]{
 let result=expect_status!(app.post(&admin,&rules,json!({"id":r["id"],"expectedVersion":v,"recipientChange":{"owner":"乙","payee":name,"kind":"individual","effectiveFrom":date,"reason":"繼承／指定代收"}})).await,200);
 assert_eq!(result["rule"]["payee"],"甲");assert_eq!(result["rule"]["recipientHistory"].as_array().unwrap().len(),v);
 }
 for (date,name) in [("2026-10-01","甲"),("2026-11-01","乙"),("2026-12-01","丙")]{
 let cur=expect_status!(app.get(&admin,&read.replace("2026-10-01",date)).await,200)["items"][0].clone();
 assert_eq!(cur["payee"],name);assert_eq!(cur["grossRent"],"8000");if name=="甲"{assert_eq!(old["application"]["sourceRevision"],cur["application"]["sourceRevision"]);}
 }
}
async fn test_lease(app:&TestApp,admin:&crate::support::TestUser,org:i64)->i64{
 let batch=expect_status!(app.post(admin,&app.e(org,"/ingest-batches"),json!({"fileCount":1})).await,200);
 let (status,row)=crate::energy_recognition::upload_as(app,admin,&app.e(org,&format!("/ingest-batches/{}/attachments",batch["id"])),"lease.pdf","application/pdf",b"%PDF-1.4\n% synthetic lease\n".to_vec()).await;
 assert_eq!(status,200);row["id"].as_i64().unwrap()
}
