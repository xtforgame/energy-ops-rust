use crate::support::TestApp;
use serde_json::{json,Value};

#[actix_web::test]
async fn report_preserves_ambiguous_generation_sources_without_double_counting_distinct_meters(){
 let app=TestApp::new().await;let(admin,org)=app.energy_org("report-meter-ambiguity").await;
 let owner=app.landowner(org,"Meter owner").await;let sid=app.station(org,owner,"METER-REPORT","Meter report").await;
 let mut ids=Vec::new();
 for(meter,kind,kwh)in [("11-00","renewableSurplus","100"),("1100","renewableSurplus","100"),("2200","renewableSurplus","100"),("1100","retailerSale","50")]{
  let id=app.bill(org,Some(sid),"2026-10-01","2026-10-31",None,Some(kwh)).await;ids.push(id);
  sqlx::query("UPDATE tbl_energy_bill SET customer_number_raw=$1,doc_type=$2 WHERE id=$3").bind(meter).bind(kind).bind(id).execute(&app.core.pool).await.unwrap();
 }
 let path=app.e(org,&format!("/reports?stationId={sid}&year=2026&month=10"));
 let report=expect_status!(app.get(&admin,&path).await,200);
 assert_eq!(report["summary"]["generationKwh"]["knownTotal"],"150.000");assert_eq!(report["summary"]["generationKwh"]["missingCount"],2);
 let rows=report["items"].as_array().unwrap();assert_eq!(rows.len(),4,"ambiguous documents stay available for review");
 for id in &ids[..2]{let row=rows.iter().find(|r|r["billId"]==*id).unwrap();assert!(row["generationKwh"].is_null());assert_eq!(row["generationKwhReference"],"100.000");assert_eq!(row["conflictingBillIds"].as_array().unwrap().len(),2);assert!(!row["issues"].as_array().unwrap().is_empty());}
 assert_eq!(rows.iter().find(|r|r["billId"]==ids[2]).unwrap()["customerNumber"],"2200");
 let csv=app.req(Some(&admin),reqwest::Method::GET,&app.e(org,&format!("/reports.csv?stationId={sid}&year=2026&month=10"))).send().await.unwrap().text().await.unwrap();
 assert_eq!(csv.matches("\"100.000\"").count(),1);assert!(csv.contains(&format!("#{}",ids[0])));assert!(csv.contains(&format!("#{}",ids[1])));
}

#[actix_web::test]
async fn undated_fixed_rule_reference_never_adds_to_manual_rental_period(){
 let app=TestApp::new().await;let(admin,org)=app.energy_org("report-manual-reference").await;
 let owner=app.landowner(org,"Reference owner").await;let sid=app.station(org,owner,"MANUAL-REFERENCE","Manual reference station").await;
 let rule=json!({"status":"confirmed","validFrom":"2026-01-01","cycleAnchor":"2026-01-01","cycleMonths":1,"calculationType":"fixed","fixedAmount":"1000","fixedUnit":"month","taxPercent":"0","rounding":"total","payee":"Reference owner","ruleSource":"test","leaseEvidence":{"status":"missing","attachmentIds":[]}});
 expect_status!(app.post(&admin,&app.e(org,&format!("/stations/{sid}/rent-rules")),rule).await,200);
 let batch=expect_status!(app.post(&admin,&app.e(org,"/ingest-batches"),json!({"fileCount":1})).await,200);
 let(status,attachment)=crate::energy_recognition::upload_as(&app,&admin,&app.e(org,&format!("/ingest-batches/{}/attachments",batch["id"])),"worksheet.pdf","application/pdf",b"%PDF-1.4\n% manual report fixture\n".to_vec()).await;assert_eq!(status,200);
 let manual=json!([{"periodStart":"2026-01-01","periodEnd":"2026-01-31","payee":"Reference owner","ruleSource":"verified worksheet","basis":"untaxed","percent":"10","taxPercent":"0","rounding":"total","transfer":false,"receipts":[{"source":"taipower","start":"2026-01-01","end":"2026-01-31","attachmentId":attachment["id"],"page":1,"amount":"10000","kwh":"100"}]}]);
 sqlx::query("UPDATE tbl_energy_station SET data=jsonb_set(data,'{rentPaymentDrafts}',$1) WHERE id=$2").bind(manual).bind(sid).execute(&app.core.pool).await.unwrap();
 assert_eq!(app.scalar_i64("SELECT count(*) FROM tbl_energy_bill").await,0);
 assert_eq!(app.scalar_i64("SELECT count(*) FROM tbl_energy_rent_schedule_period").await,0);
 let report=expect_status!(app.get(&admin,&app.e(org,&format!("/reports?stationId={sid}"))).await,200);
 assert_eq!(report["summary"]["systemRentAmount"]["knownTotal"],"1000");
 assert_eq!(report["summary"]["systemRentAmount"]["knownCount"],1);
 assert_eq!(report["summary"]["systemRentAmount"]["missingCount"],1);
 let reference=report["items"].as_array().unwrap().iter().find(|r|r["ruleId"].is_number()).unwrap();
 assert!(reference["periodStart"].is_null());assert!(reference["systemRentAmount"].is_null());
 assert_eq!(reference["systemRentReferenceAmount"],"1000","{report}");assert!(!reference["issues"].as_array().unwrap().is_empty());
 let month=expect_status!(app.get(&admin,&app.e(org,&format!("/reports?stationId={sid}&year=2026&month=1"))).await,200);
 assert_eq!(month["summary"]["systemRentAmount"]["knownTotal"],"1000","dated auto/manual overlap must not double count either");
 assert_eq!(month["summary"]["systemRentAmount"]["knownCount"],1);
 let csv=app.req(Some(&admin),reqwest::Method::GET,&app.e(org,&format!("/reports.csv?stationId={sid}"))).send().await.unwrap();assert_eq!(csv.status(),200);
 let csv=csv.text().await.unwrap();assert_eq!(csv.matches("\"1000\"").count(),1,"CSV exports only the actual dated calculated amount");
 assert!(csv.contains("缺項說明"));assert!(csv.contains("未確認完整計算期間；公式參考金額未計入系統租金合計"));
}
#[actix_web::test]
async fn report_matches_stored_generation_and_canonical_rent_and_exports_same_values(){
 let app=TestApp::new().await;let(admin,org)=app.energy_org("energy-report").await;
 let owner=app.landowner(org,"Report owner").await;let company=app.landowner(org,"Report company").await;
 let sid=app.station(org,owner,"REPORT","=1+1, Report station").await;
 sqlx::query("UPDATE tbl_energy_station SET spv_payee_id=$1 WHERE id=$2").bind(company).bind(sid).execute(&app.core.pool).await.unwrap();
 let rule=json!({"status":"confirmed","validFrom":"2026-10-01","cycleAnchor":"2026-10-01","cycleMonths":3,"calculationType":"fixed","fixedAmount":"1000","fixedUnit":"month","taxPercent":"0","rounding":"total","payee":"Report owner","ruleSource":"test","leaseEvidence":{"status":"missing","attachmentIds":[]}});
 expect_status!(app.post(&admin,&app.e(org,&format!("/stations/{sid}/rent-rules")),rule).await,200);
 let batch=expect_status!(app.post(&admin,&app.e(org,"/ingest-batches"),json!({"fileCount":1})).await,200);
 let(status,attachment)=crate::energy_recognition::upload_as(&app,&admin,&app.e(org,&format!("/ingest-batches/{}/attachments",batch["id"])),"report.pdf","application/pdf",b"%PDF-1.4\n% report fixture\n".to_vec()).await;assert_eq!(status,200);
 let fixtures:Value=serde_json::from_str(include_str!("fixtures/canonical-samples.json")).unwrap();
 let mut ocr=fixtures["documents"].as_object().unwrap().values().next().unwrap().clone();
 let mut field=ocr["record"]["fields"].as_object().unwrap().values().next().unwrap().clone();field["value"]=json!("100.10");field["evidence"]["pageNumber"]=json!(1);
 ocr["record"]["fields"]["generationKwh"]=field;
 assert!(eo_domain::taipower_extractor::as_canonical_record(&ocr).is_some());
 for _ in 0..2 {
  let id=app.bill(org,Some(sid),"2026-10-01","2026-10-31",Some("400"),Some("100.10")).await;
  sqlx::query("UPDATE tbl_energy_bill SET source_attachment_id=$1,ocr_raw=$2,doc_type='renewableSurplus' WHERE id=$3").bind(attachment["id"].as_i64().unwrap()).bind(&ocr).bind(id).execute(&app.core.pool).await.unwrap();
 }
 app.bill(org,Some(sid),"2026-10-02","2026-10-31",Some("10"),Some("0.20")).await;
 let missing=app.bill(org,Some(sid),"2026-10-03","2026-10-31",None,None).await;
 sqlx::query("UPDATE tbl_energy_bill SET detail_fields=$1 WHERE id=$2").bind(json!({"purchaseKwh":"999"})).bind(missing).execute(&app.core.pool).await.unwrap();
 // Another month/station/organization must not enter the selected report.
 app.bill(org,Some(sid),"2026-09-01","2026-09-30",Some("99"),Some("9999")).await;
 let other_sid=app.station(org,owner,"OTHER-REPORT","Other station").await;
 app.bill(org,Some(other_sid),"2026-10-01","2026-10-31",Some("99"),Some("9999")).await;
 let query=format!("?stationId={sid}&companyId={company}&year=2026&month=10&paymentState=unknown");
 let report=expect_status!(app.get(&admin,&app.e(org,&format!("/reports{query}"))).await,200);
 assert_eq!(report["summary"]["generationKwh"]["knownTotal"],"100.300");
 assert_eq!(report["summary"]["generationKwh"]["knownCount"],2);assert_eq!(report["summary"]["generationKwh"]["missingCount"],1);
 let preview=expect_status!(app.get(&admin,&app.e(org,&format!("/stations/{sid}/rent-payment?periodStart=2026-10-01"))).await,200);
 assert_eq!(report["summary"]["systemRentAmount"]["knownTotal"],preview["items"][0]["grossRent"]);
 assert_eq!(report["items"].as_array().unwrap().iter().filter(|r|r["kind"]=="rent").count(),1);
 assert!(report["items"].as_array().unwrap().iter().all(|r|r["actualPaidAmount"].is_null()&&r["paymentState"]=="unknown"));
 let csv=app.req(Some(&admin),reqwest::Method::GET,&app.e(org,&format!("/reports.csv{query}"))).send().await.unwrap();
 assert_eq!(csv.status(),200);assert!(csv.headers()["content-type"].to_str().unwrap().contains("text/csv"));let text=csv.text().await.unwrap();
 assert!(text.contains("\"'=1+1, Report station\""));assert!(text.contains("100.100"));assert!(text.contains(preview["items"][0]["grossRent"].as_str().unwrap()));assert!(!text.contains("9999"));
 for query in ["?month=13","?month=10","?year=0","?paymentState=confirmed","?stationId=-1"]{expect_status!(app.get(&admin,&app.e(org,&format!("/reports{query}"))).await,400);}
 let paid=expect_status!(app.get(&admin,&app.e(org,"/reports?paymentState=paid")).await,200);assert!(paid["items"].as_array().unwrap().is_empty());
 let outsider=app.member(org,"report-no-role",None).await;expect_status!(app.get(&outsider,&app.e(org,"/reports")).await,403);expect_status!(app.get(&outsider,&app.e(org,"/reports.csv")).await,403);
 let(_,other)=app.energy_org("other-report").await;expect_status!(app.get(&admin,&app.e(other,"/reports")).await,403);
}
