use crate::support::TestApp;
use serde_json::json;
#[actix_web::test]
async fn fixed_periods_are_created_without_bills_once_and_never_approved(){
 let app=TestApp::new().await;let(admin,org)=app.energy_org("scheduled-rent").await;
 let owner=app.landowner(org,"Scheduled owner").await;let sid=app.station(org,owner,"SCHEDULE","Scheduled station").await;
 let rule=json!({"status":"confirmed","validFrom":"2026-11-01","cycleAnchor":"2026-11-01","cycleMonths":1,"calculationType":"fixed","fixedAmount":"8000","fixedUnit":"month","taxPercent":"0","rounding":"total","payee":"Scheduled owner","ruleSource":"test","leaseEvidence":{"status":"missing","attachmentIds":[]}});
 expect_status!(app.post(&admin,&app.e(org,&format!("/stations/{sid}/rent-rules")),rule).await,200);
 let check=app.e(org,"/reminders/run-check");
 let before=expect_status!(app.post(&admin,&check,json!({"asOf":"2026-11-29"})).await,200);assert_eq!(before["rentPeriodsCreated"],0);
 let due=expect_status!(app.post(&admin,&check,json!({"asOf":"2026-12-01"})).await,200);assert_eq!(due["rentPeriodsCreated"],1);
 let twice=expect_status!(app.post(&admin,&check,json!({"asOf":"2026-12-01"})).await,200);assert_eq!(twice["rentPeriodsCreated"],0);
 let items=expect_status!(app.get(&admin,&app.e(org,&format!("/stations/{sid}/rent-payment"))).await,200);
 assert_eq!(items["items"][0]["grossRent"],"8000");assert_eq!(items["items"][0]["periodStart"],"2026-11-01");assert_eq!(items["items"][0]["application"]["state"],"draft");
 assert_eq!(app.scalar_i64("SELECT count(*) FROM tbl_energy_bill").await,0);assert_eq!(app.scalar_i64("SELECT count(*) FROM tbl_energy_ef_task").await,0);
}
#[actix_web::test]
async fn explicit_rental_payment_and_voucher_deadlines_reconcile_after_upload(){
 let app=TestApp::new().await;let(admin,org)=app.energy_org("rental-reminders").await;let owner=app.landowner(org,"Invoice owner").await;let sid=app.station(org,owner,"VOUCHER","Voucher station").await;
 expect_status!(app.put(&admin,&app.e(org,"/reminder-rules"),json!({"rules":[{"kind":"rentPaymentDue","enabled":true},{"kind":"rentVoucherDue","enabled":true}]})).await,200);
 let data=json!({"rentApplications":[{"ruleId":null,"periodStart":"2026-11-01","periodEnd":"2026-11-30","invoiceTiming":"later","voucherDueDate":"2026-12-03","voucherAttachmentIds":[],"fields":{"paymentDate":"2026-12-03"}}]});
 sqlx::query("UPDATE tbl_energy_station SET data=$1 WHERE id=$2").bind(data.clone()).bind(sid).execute(&app.core.pool).await.unwrap();
 let check=app.e(org,"/reminders/run-check");expect_status!(app.post(&admin,&check,json!({"asOf":"2026-12-03"})).await,200);
 assert_eq!(app.scalar_i64("SELECT count(*) FROM tbl_energy_notification WHERE deleted_at IS NULL").await,2);
 expect_status!(app.post(&admin,&check,json!({"asOf":"2026-12-03"})).await,200);assert_eq!(app.scalar_i64("SELECT count(*) FROM tbl_energy_notification WHERE deleted_at IS NULL").await,2);
 let batch=expect_status!(app.post(&admin,&app.e(org,"/ingest-batches"),json!({"fileCount":1})).await,200);
 let(status,attachment)=crate::energy_recognition::upload_as(&app,&admin,&app.e(org,&format!("/ingest-batches/{}/attachments",batch["id"])),"invoice.pdf","application/pdf",b"%PDF-1.4\n% test invoice\n".to_vec()).await;assert_eq!(status,200);
 let mut data=data;data["rentApplications"][0]["voucherAttachmentIds"]=json!([attachment["id"]]);sqlx::query("UPDATE tbl_energy_station SET data=$1 WHERE id=$2").bind(data).bind(sid).execute(&app.core.pool).await.unwrap();
 expect_status!(app.post(&admin,&check,json!({"asOf":"2026-12-04"})).await,200);
 assert_eq!(app.scalar_i64("SELECT count(*) FROM tbl_energy_calendar_event WHERE kind='rentVoucherDue' AND status='done' AND deleted_at IS NULL").await,1);
 assert_eq!(app.scalar_i64("SELECT count(*) FROM tbl_energy_calendar_event WHERE kind='rentVoucherDue' AND occurred_on='2026-12-04' AND deleted_at IS NULL").await,1,"completion records discovery date, not the earlier deadline");
 assert_eq!(app.scalar_i64("SELECT count(*) FROM tbl_energy_notification WHERE deleted_at IS NULL").await,1);
 assert_eq!(app.scalar_i64("SELECT count(*) FROM tbl_energy_ef_task").await,0);
 sqlx::query("UPDATE tbl_energy_station SET data=jsonb_set(data,'{rentApplications}','[]'::jsonb) WHERE id=$1").bind(sid).execute(&app.core.pool).await.unwrap();
 expect_status!(app.post(&admin,&check,json!({"asOf":"2026-12-05"})).await,200);
 assert_eq!(app.scalar_i64("SELECT count(*) FROM tbl_energy_calendar_event WHERE kind IN ('rentPaymentDue','rentVoucherDue') AND deleted_at IS NULL").await,0);
 assert_eq!(app.scalar_i64("SELECT count(*) FROM tbl_energy_notification WHERE deleted_at IS NULL").await,0);
}

fn fixed_rule(start:&str)->serde_json::Value {
 json!({"status":"confirmed","validFrom":start,"cycleAnchor":start,"cycleMonths":1,"calculationType":"fixed","fixedAmount":"8000","fixedUnit":"month","taxPercent":"0","rounding":"total","payee":"Scheduled owner","ruleSource":"test","leaseEvidence":{"status":"missing","attachmentIds":[]}})
}

#[actix_web::test]
async fn rent_schedule_catches_up_across_years_replays_and_repairs_missing_periods(){
 let app=TestApp::new().await;let(admin,org)=app.energy_org("rent-catchup").await;
 let owner=app.landowner(org,"Scheduled owner").await;let sid=app.station(org,owner,"CATCHUP","Catchup station").await;
 expect_status!(app.post(&admin,&app.e(org,&format!("/stations/{sid}/rent-rules")),fixed_rule("2016-11-01")).await,200);
 let check=app.e(org,"/reminders/run-check");let body=json!({"asOf":"2027-01-01"});
 assert_eq!(expect_status!(app.post(&admin,&check,body.clone()).await,200)["rentPeriodsCreated"],120);
 assert_eq!(expect_status!(app.post(&admin,&check,body.clone()).await,200)["rentPeriodsCreated"],2);
 assert_eq!(expect_status!(app.post(&admin,&check,body.clone()).await,200)["rentPeriodsCreated"],0);
 assert_eq!(app.scalar_i64("SELECT count(*) FROM tbl_energy_rent_schedule_period").await,122);
 assert_eq!(app.scalar_i64("SELECT count(*) FROM tbl_energy_calendar_event WHERE kind='rentCalculationReady' AND deleted_at IS NULL").await,122);
 assert_eq!(app.scalar_i64("SELECT count(*) FROM tbl_energy_rent_schedule_period WHERE period_start='2026-12-01' AND period_end='2026-12-31'").await,1);
 sqlx::query("DELETE FROM tbl_energy_rent_schedule_period WHERE organization_id=$1 AND period_start='2017-01-01'").bind(org).execute(&app.core.pool).await.unwrap();
 assert_eq!(expect_status!(app.post(&admin,&check,body).await,200)["rentPeriodsCreated"],1);
 assert_eq!(app.scalar_i64("SELECT count(*) FROM tbl_energy_calendar_event WHERE kind='rentCalculationReady' AND deleted_at IS NULL").await,122);
 // Replaying an earlier date does not erase already-created later identities/events.
 expect_status!(app.post(&admin,&check,json!({"asOf":"2017-01-01"})).await,200);
 assert_eq!(app.scalar_i64("SELECT count(*) FROM tbl_energy_calendar_event WHERE kind='rentCalculationReady' AND deleted_at IS NULL").await,122);
 assert_eq!(app.scalar_i64("SELECT count(*) FROM tbl_energy_ef_task").await,0);
}

#[actix_web::test]
async fn rental_ready_tracks_current_confirmation_and_retires_disabled_or_selfbuilt_events(){
 let app=TestApp::new().await;let(admin,org)=app.energy_org("rent-lifecycle").await;
 let owner=app.landowner(org,"Scheduled owner").await;let sid=app.station(org,owner,"LIFECYCLE","Lifecycle station").await;
 expect_status!(app.put(&admin,&app.e(org,"/reminder-rules"),json!({"rules":[{"kind":"rentCalculationReady","enabled":true}]})).await,200);
 expect_status!(app.post(&admin,&app.e(org,&format!("/stations/{sid}/rent-rules")),fixed_rule("2026-11-01")).await,200);
 let check=app.e(org,"/reminders/run-check");
 expect_status!(app.post(&admin,&check,json!({"asOf":"2026-12-01"})).await,200);
 let item=expect_status!(app.get(&admin,&app.e(org,&format!("/stations/{sid}/rent-payment"))).await,200)["items"][0].clone();
 // A fixture confirmation uses the real canonical hash; no approval or EF action is invoked.
 let saved=json!([{"ruleId":item["ruleId"],"periodStart":item["periodStart"],"periodEnd":item["periodEnd"],"sourceRevision":item["application"]["sourceRevision"],"state":"dataConfirmed","fields":{},"voucherAttachmentIds":[]}]);
 sqlx::query("UPDATE tbl_energy_station SET data=jsonb_set(data,'{rentApplications}',$1) WHERE id=$2").bind(saved).bind(sid).execute(&app.core.pool).await.unwrap();
 expect_status!(app.post(&admin,&check,json!({"asOf":"2026-12-04"})).await,200);
 assert_eq!(app.scalar_i64("SELECT count(*) FROM tbl_energy_calendar_event WHERE kind='rentCalculationReady' AND status='done' AND occurred_on='2026-12-04' AND deleted_at IS NULL").await,1);
 assert_eq!(app.scalar_i64("SELECT count(*) FROM tbl_energy_notification WHERE deleted_at IS NULL").await,0);
 expect_status!(app.post(&admin,&check,json!({"asOf":"2026-12-05"})).await,200);
 assert_eq!(app.scalar_i64("SELECT count(*) FROM tbl_energy_calendar_event WHERE occurred_on='2026-12-04' AND deleted_at IS NULL").await,1);
 sqlx::query("UPDATE tbl_energy_station_rent_rule SET version=version+1 WHERE station_id=$1").bind(sid).execute(&app.core.pool).await.unwrap();
 expect_status!(app.post(&admin,&check,json!({"asOf":"2026-12-06"})).await,200);
 assert_eq!(app.scalar_i64("SELECT count(*) FROM tbl_energy_calendar_event WHERE kind='rentCalculationReady' AND status<>'done' AND occurred_on IS NULL AND deleted_at IS NULL").await,1,"stale persisted confirmation must reopen the task");
 sqlx::query("UPDATE tbl_energy_station SET enabled=false WHERE id=$1").bind(sid).execute(&app.core.pool).await.unwrap();
 expect_status!(app.post(&admin,&check,json!({"asOf":"2026-12-07"})).await,200);
 assert_eq!(app.scalar_i64("SELECT count(*) FROM tbl_energy_calendar_event WHERE kind='rentCalculationReady' AND deleted_at IS NULL").await,0);
 assert_eq!(app.scalar_i64("SELECT count(*) FROM tbl_energy_notification WHERE deleted_at IS NULL").await,0);
 sqlx::query("UPDATE tbl_energy_station SET enabled=true WHERE id=$1").bind(sid).execute(&app.core.pool).await.unwrap();
 assert_eq!(expect_status!(app.post(&admin,&check,json!({"asOf":"2026-12-08"})).await,200)["rentPeriodsCreated"],0);
 assert_eq!(app.scalar_i64("SELECT count(*) FROM tbl_energy_calendar_event WHERE kind='rentCalculationReady' AND deleted_at IS NULL").await,1);
 sqlx::query("UPDATE tbl_energy_station SET category='業主自建案' WHERE id=$1").bind(sid).execute(&app.core.pool).await.unwrap();
 expect_status!(app.post(&admin,&check,json!({"asOf":"2026-12-09"})).await,200);
 assert_eq!(app.scalar_i64("SELECT count(*) FROM tbl_energy_calendar_event WHERE kind='rentCalculationReady' AND deleted_at IS NULL").await,0);
 assert_eq!(app.scalar_i64("SELECT count(*) FROM tbl_energy_notification WHERE deleted_at IS NULL").await,0);
 assert_eq!(app.scalar_i64("SELECT count(*) FROM tbl_energy_ef_task").await,0);
}
