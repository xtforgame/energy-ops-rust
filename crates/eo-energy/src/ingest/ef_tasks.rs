//! Durable handoff. A prepared browser is never a submitted EasyFlow document.
use actix_web::{web,HttpResponse};
use serde_json::{json,Value};
use sha2::{Digest,Sha256};
use eo_platform::{auth::CurrentUser,core::CoreRef,error::ApiResult};
use crate::{common::{Ctx,Tx,RequestMeta,err},gates};

/// Merge only approved calculated amounts. No second rent/tax calculation and no partial total.
pub fn merge_rental_items(mut items:Vec<Value>)->Result<Value,String>{
 use std::{collections::BTreeSet,str::FromStr};use rust_decimal::Decimal;
 if items.is_empty(){return Err("本期沒有租金資料".into())}
 items.sort_by_key(|i|i["ruleId"].to_string());
 if items.iter().any(|i|i["application"]["state"]!="dataConfirmed"||i["application"]["stale"]==true){return Err("同案場本期仍有租金資料尚未確認，不拆成個別申請".into())}
 for item in &items {
  if let Some(missing)=item["application"]["missingFields"].as_array().filter(|a|!a.is_empty()) {return Err(format!("租金已核對；EF 交接仍缺：{}",missing.iter().filter_map(Value::as_str).map(|k| match k {"paymentDate"=>"指定付款日期","voucherStatus"=>"憑證狀態",_=>k}).collect::<Vec<_>>().join("、")))}
 }
 let cross=super::rent_groups::validate(&items)?;
 if items.len()==1{return Ok(items.remove(0))}
 let mut group=items[0].clone();let mut total=Decimal::ZERO;let mut payees=BTreeSet::new();
 for i in &items{
  if i["periodStart"]!=group["periodStart"]||i["periodEnd"]!=group["periodEnd"]{return Err("合併租金期間不一致".into())}
  let payee=i["payee"].as_str().map(str::trim).filter(|s|!s.is_empty()).ok_or("缺少租金收款對象")?;
  if !payees.insert(payee.to_string())&&!cross{return Err(format!("同一期有重複收款對象 {payee}，請先核對是否重複來源"))}
  let amount=Decimal::from_str(i["grossRent"].as_str().ok_or("缺少已確認租金金額")?).map_err(|_|"租金金額格式不正確")?;
  if amount<Decimal::ZERO{return Err("租金金額不能小於零".into())}total=total.checked_add(amount).ok_or("租金合計超過範圍")?;
 }
 let mut fields=serde_json::Map::new();
 for key in ["companyCode","companyName","applicant","department","applicationDate","paymentMethod","paymentDate","contractOption","voucherStatus"]{
  let values:BTreeSet<String>=items.iter().filter_map(|i|i["application"]["fields"][key].as_str()).map(str::trim).filter(|v|!v.is_empty()).map(str::to_string).collect();
  if values.len()>1{return Err(format!("同案場本期的 {key} 不一致，請先核對後再合併"))}
  fields.insert(key.into(),values.first().map(|v|json!(v)).unwrap_or(Value::Null));
 }
 if cross{group["stationName"]=json!(items.iter().filter_map(|i|i["stationName"].as_str()).collect::<Vec<_>>().join("、"));}
 let summary=format!("支付{}案場租金（{}～{}）",group["stationName"].as_str().unwrap_or(""),group["periodStart"].as_str().unwrap_or(""),group["periodEnd"].as_str().unwrap_or(""));
 fields.insert("summary".into(),json!(summary));
 let digest=format!("{:x}",Sha256::digest(serde_json::to_vec(&items.iter().map(|i|json!([i["stationId"],i["ruleId"],i["application"]["sourceRevision"],i["application"]["draftRevision"]])).collect::<Vec<_>>()).unwrap()));
 let mut lease_ids=BTreeSet::new();let mut vouchers=BTreeSet::new();let mut missing_lease=Vec::new();
 for i in &items{
  let ids:Vec<i64>=i["leaseEvidence"]["attachmentIds"].as_array().into_iter().flatten().filter_map(Value::as_i64).collect();
  if ids.is_empty(){missing_lease.push(i["payee"].clone())}lease_ids.extend(ids);
  vouchers.extend(i["application"]["voucherAttachmentIds"].as_array().into_iter().flatten().filter_map(Value::as_i64));
 }
 group["grossRent"]=json!(total.to_string());group["payee"]=json!(if cross{items[0]["payee"].as_str().unwrap_or("").to_string()}else{items.iter().filter_map(|i|i["payee"].as_str()).map(str::trim).collect::<Vec<_>>().join("、")});group["ruleId"]=Value::Null;
 group["lines"]=json!(items.iter().flat_map(|i|i["lines"].as_array().cloned().unwrap_or_default()).collect::<Vec<_>>());
 group["sourceAttachments"]=json!(items.iter().flat_map(|i|i["sourceAttachments"].as_array().cloned().unwrap_or_default()).collect::<Vec<_>>());
 group["leaseEvidence"]=json!({"attachmentIds":lease_ids});group["missingLeasePayees"]=json!(missing_lease);
 // These are per-component bases/rates, not a second formula for the group.
 for key in ["income","baseRent","tax","percent","taxPercent","formulaSummary","ruleVersion"]{group[key]=Value::Null;}
 group["ruleSource"]=json!(items.iter().map(|i|format!("{}：{}",i["payee"].as_str().unwrap_or(""),i["ruleSource"].as_str().unwrap_or("來源待補"))).collect::<Vec<_>>().join("；"));
 for key in ["issues","requirements","sourceBlockers"]{group[key]=json!(items.iter().flat_map(|i|i[key].as_array().cloned().unwrap_or_default()).collect::<Vec<_>>());}
 group["application"]=json!({"state":"dataConfirmed","stale":false,"fields":fields,"sourceRevision":digest,"draftRevision":0,"voucherAttachmentIds":vouchers});
 if cross && group["paymentGroup"]["calculation"]=="fixedGroupOnce" {
  let amount=items[0]["grossRent"].clone();
  if items.iter().any(|i|i["amountScope"]!="sharedGroup"||i["grossRent"]!=amount||i["calculationType"]!="fixed"){return Err("合併固定租金來源金額或範圍不一致".into())}
  group["grossRent"]=amount;group["combinedPaymentLine"]=json!(true);group["amountScope"]=json!("sharedGroup");
  group["formulaSummary"]=json!("依原表整組固定租金，只支付一次，不加總重複年額");
  group["stationIds"]=json!(items.iter().filter_map(|i|i["stationId"].as_i64()).collect::<BTreeSet<_>>());
  group["customerNumber"]=json!(items.iter().filter_map(|i|i["customerNumber"].as_str()).collect::<Vec<_>>().join("、"));
 } else if cross {
  let monthly=super::rent_groups::is_monthly(&group["paymentGroup"]);
  if (!monthly&&(group["paymentGroup"]["calculation"]!="aggregateThenRound"||group["rounding"]!="total"))||group["taxMode"]!="added"||monthly&&group["calculationType"]!="percentage"{return Err("合併付款的計算與取整方式尚未支援".into())}
  if monthly {super::rent_groups::monthly(&items,&mut group)?;} else {
  let raw=items.iter().try_fold(Decimal::ZERO,|n,i|Decimal::from_str(i["baseRentRaw"].as_str().ok_or("合併付款缺未進位租金")?).map(|v|n+v).map_err(|_|"合併付款租金格式不正確"))?;
  let rate=Decimal::from_str(items[0]["taxPercent"].as_str().ok_or("合併付款缺稅率")?).map_err(|_|"合併付款稅率不正確")?;
  let base=raw.round_dp_with_strategy(0,rust_decimal::RoundingStrategy::MidpointAwayFromZero);let tax=(base*rate/Decimal::from(100)).round_dp_with_strategy(0,rust_decimal::RoundingStrategy::MidpointAwayFromZero);
  group["baseRentRaw"]=json!(raw.normalize().to_string());group["baseRent"]=json!(base.to_string());group["tax"]=json!(tax.to_string());group["grossRent"]=json!((base+tax).to_string());group["combinedPaymentLine"]=json!(true);
  }
  group["income"]=json!(items.iter().try_fold(Decimal::ZERO,|n,i|Decimal::from_str(i["income"].as_str().ok_or("缺少合併收入")?).map(|v|n+v).map_err(|_|"合併收入格式錯誤"))?.to_string());
  group["percent"]=items[0]["percent"].clone();group["taxPercent"]=items[0]["taxPercent"].clone();
  if !monthly {
  group["formulaSummary"]=json!(format!("兩電號收入合併後乘 {}%，租金取整後外加 {}% 營業稅",group["percent"].as_str().unwrap_or(""),group["taxPercent"].as_str().unwrap_or("")));}
  group["customerNumber"]=json!(items.iter().filter_map(|i|i["customerNumber"].as_str()).collect::<Vec<_>>().join("、"));
  group["leaseEvidence"]["status"]=json!(if items.iter().all(|i|i["leaseEvidence"]["status"]=="complete"){"complete"}else{"excerpt"});
  for k in ["taxRaw","grossRentRaw","periodTrialBase","periodTrialGross","periodTrialTax"]{group.as_object_mut().unwrap().remove(k);}
  group["sourceContributions"]=json!(items.iter().flat_map(|i|i["sourceContributions"].as_array().cloned().unwrap_or_default()).collect::<Vec<_>>());
  group["stationIds"]=json!(items.iter().filter_map(|i|i["stationId"].as_i64()).collect::<BTreeSet<_>>());
 }
 if cross{
  let leader=super::rent_groups::leader(&items);
  group["representativeStationId"]=json!(leader);
  if let Some(id)=leader{group["stationId"]=json!(id);}
  for i in &items{
   let adj=&i["groupAdjustment"];
   if !adj.is_object(){continue}
   if i["stationId"]!=group["stationId"]||adj["original"]!=group["grossRent"]{return Err("合併金額已改變，請重新核對代表案場的本期尾差".into())}
   group["adjustment"]=adj.clone();group["grossRent"]=adj["finalAmount"].clone();
   group["formulaSummary"]=json!(format!("{}，原額 {} 元，尾差 {} 元（{}）",group["formulaSummary"].as_str().unwrap_or(""),adj["original"].as_str().unwrap_or(""),adj["delta"],adj["reason"].as_str().unwrap_or("")));
  }
 }
 group["components"]=json!(items);Ok(group)
}

#[cfg(test)]mod group_tests {
 use super::*;
 fn item(id:i64,payee:&str,amount:&str)->Value{json!({"ruleId":id,"stationName":"案場甲","periodStart":"2026-10-01","periodEnd":"2026-10-31","payee":payee,"grossRent":amount,"lines":[],"application":{"state":"dataConfirmed","sourceRevision":format!("s{id}"),"draftRevision":1,"fields":{"companyCode":"002","paymentDate":"2026-12-10","voucherStatus":"有，租金計算表"},"voucherAttachmentIds":[]}})}
 #[test]fn merges_confirmed_payees_once_and_preserves_individual_amounts(){
  let a=item(1,"地主甲","100.10");let b=item(2,"地主乙","200.20");let group=merge_rental_items(vec![a.clone(),b.clone()]).unwrap();
  assert_eq!(group["grossRent"],"300.30");assert_eq!(group["payee"],"地主甲、地主乙");assert_eq!(group["components"].as_array().unwrap().len(),2);
  let mut changed=b.clone();changed["application"]["state"]=json!("draft");assert!(merge_rental_items(vec![a.clone(),changed]).is_err());
  let mut duplicate=b;duplicate["payee"]=json!("地主甲");assert!(merge_rental_items(vec![a,duplicate]).is_err());
 }
 #[test]fn explicit_cross_station_group_merges_same_payee_but_not_unrelated_rules(){
  let mut a=item(62,"金吉昌","29646");let mut b=item(63,"金吉昌","22055");
  let group=json!({"key":"beigang","meters":["19441548062","19441548073"],"calculation":"aggregateThenRound","source":"原件第1頁"});
  for (i,sid,meter,raw) in [(&mut a,159,"19441548062","28234.08"),(&mut b,160,"19441548073","21005.04")] {
   i["income"]=json!("100");i["stationId"]=json!(sid);i["customerNumber"]=json!(meter);i["paymentGroup"]=group.clone();i["baseRentRaw"]=json!(raw);i["taxPercent"]=json!("5");i["taxMode"]=json!("added");i["rounding"]=json!("total");i["percent"]=json!("8");i["basis"]=json!("gross");i["calculationType"]=json!("percentage");
  }
  let merged=merge_rental_items(vec![a.clone(),b.clone()]).unwrap();assert_eq!(merged["grossRent"],"51701");assert_eq!(merged["payee"],"金吉昌");assert_eq!(merged["stationIds"],json!([159,160]));
  let mut incomplete=b.clone();incomplete["application"]["state"]=json!("draft");assert!(merge_rental_items(vec![a.clone(),incomplete]).is_err());
  assert!(merge_rental_items(vec![a.clone()]).is_err());
  let mut ar=a.clone();let mut br=b.clone();ar["baseRentRaw"]=json!("100.49");br["baseRentRaw"]=json!("100.49");assert_eq!(merge_rental_items(vec![ar,br]).unwrap()["grossRent"],"211");
  b["paymentGroup"]["key"]=json!("unrelated");assert!(merge_rental_items(vec![a.clone(),b.clone()]).is_err());
  b["paymentGroup"]=group;b["customerNumber"]=a["customerNumber"].clone();assert!(merge_rental_items(vec![a,b]).is_err());
 }
 #[test]fn shared_meters_across_seven_fixed_projects(){
  let ids=[255,256,257,162,258,259,260];
  let group=json!({"key":"fixed-projects","stationIds":ids,"representativeStationId":255,
    "calculation":"fixedGroupOnce","source":"付款紀錄 BV111:BV117 202607210009"});
  let mut all=vec![];
  for (n,m) in ["19917274018","19916572222","19916572222","19916572111","19916544023","19912298867","19912298867"].iter().enumerate(){
   let mut v=item(n as i64+1,"晁陽農產科技股份有限公司","838761");
   v["paymentGroup"]=group.clone();v["amountScope"]=json!("sharedGroup");v["calculationType"]=json!("fixed");v["stationId"]=json!(ids[n]);v["customerNumber"]=json!(m);all.push(v);
  }
  let r=merge_rental_items(all.clone()).unwrap();
  assert_eq!(r["grossRent"],"838761");assert_eq!(r["stationIds"].as_array().unwrap().len(),7);
  assert_eq!(super::super::rent_groups::leader(&all),Some(255));
  all[6]["stationId"]=json!(259);assert!(merge_rental_items(all.clone()).is_err());
  all.pop();assert!(merge_rental_items(all).is_err());
 }
 #[test]fn seven_fixed_representative(){
 let meters:Vec<_>=(0..7).map(|i|format!("1234567890{i}")).collect();
 let g=json!({"key":"fixed7","meters":meters,"representativeMeter":meters[4],"calculation":"fixedGroupOnce","source":"契約整組年額"});
 let mut all=vec![];
 for (n,m) in meters.iter().enumerate(){
 let mut v=item(n as i64+1,"公所","200000");
 v["paymentGroup"]=g.clone();v["amountScope"]=json!("sharedGroup");v["calculationType"]=json!("fixed");v["stationId"]=json!(n+1);v["customerNumber"]=json!(m);all.push(v);
 }
 assert_eq!(super::super::rent_groups::leader(&all),Some(5));
 let r=merge_rental_items(all.clone()).unwrap();assert_eq!(r["grossRent"],"200000");assert_eq!(r["stationIds"].as_array().unwrap().len(),7);
 all.pop();assert!(merge_rental_items(all).is_err());
 }
 #[test]fn shared_fixed_amount_is_paid_once_and_requires_both_members(){
  let mut a=item(1,"公所","200000");let mut b=item(2,"公所","200000");
  let g=json!({"key":"source-fixed","meters":["12521406964","12521400968"],"calculation":"fixedGroupOnce","source":"資產表合併年額"});
  for (i,sid,m) in [(&mut a,126,"12521406964"),(&mut b,127,"12521400968")] {i["paymentGroup"]=g.clone();i["amountScope"]=json!("sharedGroup");i["calculationType"]=json!("fixed");i["stationId"]=json!(sid);i["customerNumber"]=json!(m);}
  let group=merge_rental_items(vec![a.clone(),b.clone()]).unwrap();assert_eq!(group["grossRent"],"200000");assert_eq!(group["combinedPaymentLine"],true);
  assert!(merge_rental_items(vec![a.clone()]).is_err());b["grossRent"]=json!("199999");assert!(merge_rental_items(vec![a,b]).is_err());
 }
 #[test]fn incomplete_handoff_does_not_queue_even_after_amount_confirmation(){
  let mut a=item(1,"甲","12982");a["application"]["missingFields"]=json!(["paymentDate"]);
  assert!(merge_rental_items(vec![a]).unwrap_err().contains("指定付款日期"));
 }
 #[test]fn different_payment_dates_do_not_pick_the_first_silently(){
  let a=item(1,"甲","100");let mut b=item(2,"乙","200");b["application"]["fields"]["paymentDate"]=json!("2026-12-11");assert!(merge_rental_items(vec![a,b]).is_err());
 }
}

pub async fn enqueue(tx:&mut Tx<'_>,ctx:&Ctx,key:&str,payload:Value)->ApiResult<()> {
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))").bind(format!("{}:{key}",ctx.org_id())).execute(&mut **tx).await?;
    let locked:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM tbl_energy_ef_task WHERE organization_id=$1 AND subject_key=$2 AND state IN ('submitting','submitted','submission_unknown'))").bind(ctx.org_id()).bind(key).fetch_one(&mut **tx).await?;
    if locked{return Ok(())}
    let revision=format!("{:x}",Sha256::digest(serde_json::to_vec(&json!([payload["sourceRevision"],payload["draftRevision"]])).unwrap()));
    // Serialize producers for one subject without relying on a SELECT-before-INSERT.
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))").bind(format!("{}:{key}",ctx.org_id())).execute(&mut **tx).await?;
    sqlx::query("UPDATE tbl_energy_ef_task SET state='superseded',updated_at=clock_timestamp() WHERE organization_id=$1 AND subject_key=$2 AND revision<>$3 AND (state='queued' OR (state='needs_attention' AND result->>'status' IN ('historical_payment_record','rent_evidence_missing')))")
        .bind(ctx.org_id()).bind(key).bind(&revision).execute(&mut **tx).await?;
    sqlx::query("INSERT INTO tbl_energy_ef_task(organization_id,subject_key,revision,payload) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING")
        .bind(ctx.org_id()).bind(key).bind(revision).bind(payload).execute(&mut **tx).await?;
    Ok(())
}
fn bill_ready(p:&Value)->bool {p["approvalState"]=="approved" && p["applicationReview"]["state"]=="confirmed_for_handoff" && p["applicationReview"]["stale"]!=true && p["missingHandoffFields"].as_array().is_some_and(|a|a.is_empty())}

#[cfg(test)] mod readiness_tests {use super::*;#[test]fn requires_explicit_complete_confirmation(){let mut p=json!({"approvalState":"approved","applicationReview":{"state":"draft"},"missingHandoffFields":[]});assert!(!bill_ready(&p));p["applicationReview"]["state"]=json!("confirmed_for_handoff");assert!(bill_ready(&p));p["applicationReview"]["stale"]=json!(true);assert!(!bill_ready(&p));}}

fn automatic_confirmation(p:&Value)->Option<Value>{
 if p["approvalState"]!="approved" || !p["missingHandoffFields"].as_array().is_some_and(|a|a.is_empty()){return None}
 let allowed=["companyCode","applicant","department","applicationDate","summary","expectedReceiptDate","paymentMethod","paymentTerms","voucherStatus","contractOption"];
 let mut values=serde_json::Map::new();
 for f in p["fields"].as_array().into_iter().flatten(){if let Some(k)=f["key"].as_str(){if allowed.contains(&k){if let Some(v)=f["value"].as_str(){values.insert(k.into(),json!(v));}}}}
 Some(json!({"values":values,"sourceRevision":p["sourceRevision"],"state":"confirmed_for_handoff"}))
}
/// Called only by final workflow approval, in the same transaction as that approval.
pub async fn approve_and_enqueue_bill(tx:&mut Tx<'_>,ctx:&Ctx,id:i64)->ApiResult<()>{
 let bill=super::bills::bill_in_org(tx,ctx.org_id(),id,false).await?;
 let id=super::handlers::invoice_group(tx,ctx,&bill).await?.and_then(|g|g["leaderBillId"].as_i64()).unwrap_or(id);

 let p=super::handlers::application_snapshot(tx,ctx,id).await?;
 let mut forms=vec![p.clone()];forms.extend(p["relatedApplications"].as_array().cloned().unwrap_or_default());
 for p in forms {if !bill_ready(&p){if let Some(mut saved)=automatic_confirmation(&p){
  saved["reviewedBy"]=json!(ctx.user_id());saved["reviewedAt"]=json!(ctx.now());saved["updatedBy"]=json!(ctx.user_id());saved["updatedAt"]=json!(ctx.now());saved["confirmationSource"]=json!("workflowApproval");
  let key=if p["applicationPurpose"]=="payment"{"easyflowPaymentApplication"}else{"easyflowApplication"};
  sqlx::query("UPDATE tbl_energy_bill SET data=jsonb_set(COALESCE(data,'{}'::jsonb),ARRAY[$4]::text[],$1,true),updated_at=clock_timestamp() WHERE id=$2 AND organization_id=$3").bind(&saved).bind(id).bind(ctx.org_id()).bind(key).execute(&mut **tx).await?;
  crate::audit::record(tx,ctx,crate::audit::AuditInput::new("bill.corrected",id,"審核通過，自動準備 EF 填表任務（未送出）").payload(json!({"applicationPurpose":p["applicationPurpose"],"changes":{(key):{"from":p["applicationReview"],"to":saved}},"markReviewed":false}))).await?;
 }}}
 enqueue_bill(tx,ctx,id).await
}

pub async fn enqueue_bill(tx:&mut Tx<'_>,ctx:&Ctx,id:i64)->ApiResult<()> {
 let p=super::handlers::application_snapshot(tx,ctx,id).await?;
 let mut forms=vec![p.clone()];forms.extend(p["relatedApplications"].as_array().cloned().unwrap_or_default());
 for mut p in forms {
  if !bill_ready(&p){continue}
  p.as_object_mut().unwrap().remove("relatedApplications");p["kind"]=json!("bill");
  let id=p["billId"].as_i64().unwrap_or(id);
  let key=if p["applicationPurpose"]=="payment"{format!("bill:{id}:payment")}else{format!("bill:{id}")};
  enqueue(tx,ctx,&key,p).await?;
 }
 Ok(())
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
    let key=if p["rental"]["components"].is_array(){format!("rent-group:{sid}:{}:{}",p["periodStart"],p["periodEnd"])}else{format!("rent:{sid}:{}:{}:{}",p["ruleId"],p["periodStart"],p["periodEnd"])};
    // A changed grouping must never hide an earlier transmission for a member.
    let members=p["rental"]["components"].as_array().cloned().unwrap_or_else(||vec![p["rental"].clone()]);
    for member in &members{
     let conflict:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM tbl_energy_ef_task t
      CROSS JOIN LATERAL jsonb_array_elements(COALESCE(t.payload#>'{rental,components}',jsonb_build_array(t.payload->'rental'))) c
      WHERE t.organization_id=$1 AND t.subject_key<>$2 AND t.payload->>'kind'='rent'
      AND t.state IN ('claimed','submitting','submitted','submission_unknown','awaiting_manual_submit')
      AND c->'stationId'=$3 AND c->'ruleId'=$4 AND c->>'periodStart'<=$5 AND c->>'periodEnd'>=$6)")
      .bind(ctx.org_id()).bind(&key).bind(&member["stationId"]).bind(&member["ruleId"]).bind(member["periodEnd"].as_str()).bind(member["periodStart"].as_str()).fetch_one(&mut **tx).await?;
     if conflict{return Err(err(409,"rent_member_already_in_process"))}
    }
    // Retire queued individual versions when this period is now one combined application.
    if p["rental"]["components"].is_array(){
     sqlx::query("UPDATE tbl_energy_ef_task SET state='superseded',updated_at=clock_timestamp() WHERE organization_id=$1 AND payload->>'kind'='rent' AND (payload->'stationId'=$2 OR payload->'stationId' IN (SELECT value FROM jsonb_array_elements($6))) AND payload->'periodStart'=$3 AND payload->'periodEnd'=$4 AND subject_key<>$5 AND COALESCE(payload#>>'{rental,paymentMode}','')<>'separate' AND state='queued'").bind(ctx.org_id()).bind(json!(sid)).bind(&p["periodStart"]).bind(&p["periodEnd"]).bind(&key).bind(p["rental"]["stationIds"].as_array().map(|a|json!(a)).unwrap_or(json!([]))).execute(&mut **tx).await?;
    }
    let historical=p["rental"]["historicalPayment"].is_object();
    let components=p["rental"]["components"].as_array().cloned().unwrap_or_else(||vec![p["rental"].clone()]);
    let gaps:Vec<String>=components.iter().flat_map(|c|{let mut g=Vec::new();let who=c["payee"].as_str().unwrap_or("案場");if !c["agencyProject"].is_string() && !c["leaseEvidence"]["attachmentIds"].as_array().is_some_and(|a|!a.is_empty()){g.push(format!("{who}：尚未關聯合約租金頁面附件"));}if c["application"]["invoiceTiming"]=="before"&&!c["application"]["voucherAttachmentIds"].as_array().is_some_and(|a|!a.is_empty()){g.push(format!("{who}：先附憑證尚未關聯附件"));}g}).collect();
    let complete=p["attachments"].as_array().unwrap().len()==ids.len();
    if !complete{return Err(err(422,"rent_archive_attachment_missing"))}
    enqueue(tx,ctx,&key,p.clone()).await?;
    if !historical&&gaps.is_empty()&&complete {
     sqlx::query("INSERT INTO tbl_energy_rent_archive(task_id,organization_id)
       SELECT id,organization_id FROM tbl_energy_ef_task WHERE organization_id=$1 AND subject_key=$2 AND payload=$3 AND state='queued'
       ON CONFLICT DO NOTHING").bind(ctx.org_id()).bind(&key).bind(p).execute(&mut **tx).await?;
    }
    if historical {sqlx::query("UPDATE tbl_energy_ef_task SET state='needs_attention',result=jsonb_build_object('status','historical_payment_record','pending',jsonb_build_array('已有付款單號／付款紀錄，僅供歷史核對，不自動重送EF')),updated_at=clock_timestamp() WHERE organization_id=$1 AND subject_key=$2 AND state='queued'").bind(ctx.org_id()).bind(&key).execute(&mut **tx).await?;}
    if !historical&&!gaps.is_empty(){sqlx::query("UPDATE tbl_energy_ef_task SET state='needs_attention',result=$3,updated_at=clock_timestamp() WHERE organization_id=$1 AND subject_key=$2 AND state='queued'").bind(ctx.org_id()).bind(&key).bind(json!({"status":"rent_evidence_missing","pending":gaps})).execute(&mut **tx).await?;}
    Ok(())
}
pub async fn enqueue_rent_period(tx:&mut Tx<'_>,ctx:&Ctx,sid:i64,station:&Value,item:&Value)->ApiResult<Value>{
 let mut items=if super::rent_groups::separate(item){vec![item.clone()]}else if item["paymentGroup"].is_object(){super::rent_groups::collect(ctx,item,Some(item)).await?}else{
 let from=item["periodStart"].as_str().and_then(crate::common::parse_day);let to=item["periodEnd"].as_str().and_then(crate::common::parse_day);
 let mut items=super::rent_payment::station_items(&ctx.core,ctx.org_id(),sid,station,from.zip(to)).await?;
 items.retain(|i|i["periodStart"]==item["periodStart"]&&i["periodEnd"]==item["periodEnd"]&&i["rentRequired"]!=false&&super::rent_groups::same_payment(i,item));
 super::rent_cases::decorate_items(ctx,sid,station,&mut items).await?;
 if let Some(i)=items.iter_mut().find(|i|i["ruleId"]==item["ruleId"]){*i=item.clone();}items};
 items.sort_by_key(|i|i["stationId"].as_i64());let sid=super::rent_groups::leader(&items).unwrap_or(sid);
 let count=items.len();
 match merge_rental_items(items){
  Ok(group)=>{enqueue_rent(tx,ctx,sid,group).await?;
   let state:Option<String>=sqlx::query_scalar("SELECT state FROM tbl_energy_ef_task WHERE organization_id=$1 AND payload->'stationId'=$2 AND payload->'periodStart'=$3 AND payload->'periodEnd'=$4 AND state<>'superseded' ORDER BY id DESC LIMIT 1").bind(ctx.org_id()).bind(json!(sid)).bind(&item["periodStart"]).bind(&item["periodEnd"]).fetch_optional(&mut **tx).await?;
   Ok(json!({"state":if item["historicalPayment"].is_object(){"historicalRecorded".to_string()}else{state.unwrap_or("waiting".into())},"components":count}))},
  Err(reason)=>{
   sqlx::query("UPDATE tbl_energy_ef_task SET state='superseded',updated_at=clock_timestamp() WHERE organization_id=$1 AND payload->>'kind'='rent' AND payload->'stationId'=$2 AND payload->'periodStart'=$3 AND payload->'periodEnd'=$4 AND COALESCE(payload#>>'{rental,paymentMode}','')<>'separate' AND state='queued'").bind(ctx.org_id()).bind(json!(sid)).bind(&item["periodStart"]).bind(&item["periodEnd"]).execute(&mut **tx).await?;
   Ok(json!({"state":"waiting","reason":reason,"components":count}))
  }
 }
}
async fn current(tx:&mut Tx<'_>,ctx:&Ctx,p:&Value)->ApiResult<bool> {
    Ok(check_source(tx,ctx,p,&mut Vec::new()).await?)
}
async fn check_source(tx:&mut Tx<'_>,ctx:&Ctx,p:&Value,reasons:&mut Vec<&'static str>)->ApiResult<bool> {
    if p["rental"]["historicalPayment"].is_object(){return Ok(false)}
    if p["kind"]=="bill" {
        let id=p["billId"].as_i64().ok_or_else(||err(409,"invalid_task_source"))?;
        let b=super::bills::bill_in_org(tx,ctx.org_id(),id,false).await?;
        let v=super::handlers::application_variant(tx,ctx,b.id,p["applicationPurpose"].as_str().unwrap_or("primary")).await?;
        if v["approvalState"]!="approved" { reasons.push("單據尚未完成審核，請先查看流程單。"); }
        if v["sourceRevision"]!=p["sourceRevision"] || v["applicationReview"]["stale"]==true { reasons.push("原單、案場或附件資料有變動，請重新核對申請表。"); }
        if v["draftRevision"]!=p["draftRevision"] || v["applicationReview"]["state"]=="prepared" { reasons.push("申請草稿已變更，請核對後按「儲存補正並重試 EF」。"); }
        if v["missingHandoffFields"].as_array().is_some_and(|a|!a.is_empty()) { reasons.push("申請仍有缺項，請打開 EasyFlow 申請表查看。"); }
        return Ok(bill_ready(&v) && v["sourceRevision"]==p["sourceRevision"] && v["draftRevision"]==p["draftRevision"])
    }
    let sid=p["stationId"].as_i64().ok_or_else(||err(409,"invalid_task_source"))?;
    let s:Option<Value>=sqlx::query_scalar("SELECT jsonb_build_object('name',name,'customerNumber',customer_number,'data',data) FROM tbl_energy_station WHERE organization_id=$1 AND id=$2 AND deleted_at IS NULL")
        .bind(ctx.org_id()).bind(sid).fetch_optional(&mut **tx).await?;
    let Some(s)=s else{return Ok(false)};
    let period=p["periodStart"].as_str().and_then(crate::common::parse_day).zip(p["periodEnd"].as_str().and_then(crate::common::parse_day));
    let mut items=super::rent_payment::station_items(&ctx.core,ctx.org_id(),sid,&s,period).await?;
    items.retain(|i|i["periodStart"]==p["periodStart"]&&i["periodEnd"]==p["periodEnd"]&&i["rentRequired"]!=false);
    super::rent_cases::decorate_items(ctx,sid,&s,&mut items).await?;
    if !p["rental"]["paymentGroup"].is_object(){items.retain(|i|super::rent_groups::same_payment(i,&p["rental"]));}
    if p["rental"]["paymentGroup"].is_object(){
     let Some(origin)=items.iter().find(|i|i["paymentGroup"]==p["rental"]["paymentGroup"])else{return Ok(false)};
     items=match super::rent_groups::collect(ctx,origin,None).await{Ok(v)=>v,Err(_)=>return Ok(false)};
    }
    Ok(merge_rental_items(items).is_ok_and(|i|i["application"]["sourceRevision"]==p["sourceRevision"]&&i["application"]["draftRevision"]==p["draftRevision"]))
}
async fn context(core:&web::Data<CoreRef>,u:&CurrentUser,org:i64,m:&RequestMeta)->ApiResult<Ctx>{
    Ok(Ctx::new(core,core.rbac.authorize_org(u,org,gates::FLOW_ADMIN).await?,m))
}
pub async fn list(core:web::Data<CoreRef>,u:CurrentUser,m:RequestMeta,org:web::Path<i64>)->ApiResult<HttpResponse>{
    let ctx=context(&core,&u,org.into_inner(),&m).await?;
    let rows:Vec<Value>=sqlx::query_scalar("SELECT jsonb_build_object('id',id,'subject',subject_key,'state',state,'result',result,'updatedAt',updated_at,'attempt',attempt,'history',history,'kind',payload->>'kind','billId',payload->'billId','stationId',COALESCE(payload->'stationId',payload->'rental'->'stationId'),'stationName',COALESCE(payload->'stationName',payload->'rental'->'stationName')) FROM tbl_energy_ef_task WHERE organization_id=$1 ORDER BY CASE WHEN state='needs_attention' THEN 0 WHEN state IN ('queued','claimed','awaiting_manual_submit') THEN 1 ELSE 2 END,id DESC LIMIT 200")
        .bind(ctx.org_id()).fetch_all(&core.pool).await?;
    Ok(HttpResponse::Ok().json(json!({"items":rows,"capabilities":{"automaticSubmission":true}})))
}
pub async fn claim(core:web::Data<CoreRef>,u:CurrentUser,m:RequestMeta,org:web::Path<i64>,body:web::Json<Value>)->ApiResult<HttpResponse>{
    let ctx=context(&core,&u,org.into_inner(),&m).await?;
    let worker=body["worker"].as_str().filter(|s|!s.is_empty()&&s.len()<150).ok_or_else(||err(400,"worker_required"))?;
    let mut tx=core.pool.begin().await?;
    sqlx::query("UPDATE tbl_energy_ef_task SET state='submission_unknown',result=jsonb_set(COALESCE(result,'{}'::jsonb),'{submitted}','null'::jsonb),updated_at=clock_timestamp() WHERE organization_id=$1 AND state='submitting' AND updated_at < clock_timestamp()-interval '10 minutes'").bind(ctx.org_id()).execute(&mut *tx).await?;
    // Expired claims are NOT requeued: a browser might already contain a partly filled form.
    sqlx::query("UPDATE tbl_energy_ef_task SET state='needs_attention',result='{\"reason\":\"worker_interrupted\",\"submitted\":false}',updated_at=clock_timestamp() WHERE organization_id=$1 AND state='claimed' AND updated_at < clock_timestamp()-interval '10 minutes'")
        .bind(ctx.org_id()).execute(&mut *tx).await?;
    for _ in 0..50 {
        let row:Option<(i64,Value,i32)>=sqlx::query_as("SELECT id,payload,attempt FROM tbl_energy_ef_task q WHERE organization_id=$1 AND state='queued' AND NOT EXISTS (SELECT 1 FROM tbl_energy_ef_task old WHERE old.organization_id=q.organization_id AND (old.subject_key=q.subject_key OR (old.payload->>'kind'='rent' AND q.payload->>'kind'='rent' AND old.payload->'stationId'=q.payload->'stationId' AND old.payload->'periodStart'=q.payload->'periodStart' AND old.payload->'periodEnd'=q.payload->'periodEnd')) AND old.id<>q.id AND old.state IN ('claimed','submitting','submitted','submission_unknown','awaiting_manual_submit','needs_attention')) ORDER BY id FOR UPDATE SKIP LOCKED LIMIT 1")
            .bind(ctx.org_id()).fetch_optional(&mut *tx).await?;
        let Some((id,p,attempt))=row else{tx.commit().await?;return Ok(HttpResponse::Ok().json(json!({"task":null})))};
        sqlx::query("SAVEPOINT ef_source_check").execute(&mut *tx).await?;
        let mut reasons=Vec::new();
        let valid=match check_source(&mut tx,&ctx,&p,&mut reasons).await {
            Ok(v)=>v,
            Err(_)=>{
                sqlx::query("ROLLBACK TO SAVEPOINT ef_source_check").execute(&mut *tx).await?;
                sqlx::query("UPDATE tbl_energy_ef_task SET state='needs_attention',result='{\"reason\":\"source_unavailable\"}',updated_at=clock_timestamp() WHERE id=$1").bind(id).execute(&mut *tx).await?;
                continue
            }
        };
        sqlx::query("RELEASE SAVEPOINT ef_source_check").execute(&mut *tx).await?;
        if !valid {
            if reasons.is_empty(){reasons.push("申請確認狀態或來源已變更，請重新核對後再交接。");}
            sqlx::query("UPDATE tbl_energy_ef_task SET state='superseded',result=$2,updated_at=clock_timestamp() WHERE id=$1").bind(id).bind(json!({"status":"source_changed_before_claim","pending":reasons,"submitted":false})).execute(&mut *tx).await?;continue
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
fn complete_evidence(r:&Value)->bool {
 r["status"]=="ui_filled_business_unverified"&&r["completion"]["verified"]==true&&r["pending"].as_array().is_some_and(|a|a.is_empty())&&r["fields"].as_array().is_some_and(|rows|!rows.is_empty()&&rows.iter().all(|f|matches!(f["status"].as_str(),Some("matched_ui"|"preserved"))))
}
fn valid_submission_result(r:&Value)->bool {complete_evidence(r)&&r["submission"]["receipt"].as_str().is_some_and(|v|v.len()==12&&v.bytes().all(|b|b.is_ascii_digit()))&&r["submitted"]==true&&r["submission"]["status"]=="confirmed"&&r["submission"]["message"].as_str().is_some_and(|s|!s.trim().is_empty())&&r["submission"]["observedAt"].as_str().is_some_and(|s|chrono::DateTime::parse_from_rfc3339(s).is_ok())}
pub async fn update(core:web::Data<CoreRef>,u:CurrentUser,m:RequestMeta,path:web::Path<(i64,i64)>,body:web::Json<Value>)->ApiResult<HttpResponse>{
 let(org,id)=path.into_inner();let ctx=context(&core,&u,org,&m).await?;
 let state=body["state"].as_str().filter(|s|["claimed","submitting","submitted","submission_unknown","awaiting_manual_submit","needs_attention"].contains(s)).ok_or_else(||err(400,"invalid_task_state"))?;
 if body["saved"]!=false{return Err(err(400,"independent_save_not_supported"))}
 let r=&body["result"];
 if state=="submitted" {if body["submitted"]!=true||!valid_submission_result(r){return Err(err(422,"submission_receipt_required"))}}
 else if state=="submission_unknown" {if !body["submitted"].is_null(){return Err(err(400,"unknown_is_not_unsent"))}}
 else if body["submitted"]!=false{return Err(err(400,"invalid_submission_flag"))}
 if ["submitting","awaiting_manual_submit"].contains(&state)&&!complete_evidence(r){return Err(err(422,"task_completion_evidence_required"))}
 let token=body["token"].as_str().ok_or_else(||err(400,"claim_token_required"))?;let mut tx=core.pool.begin().await?;
 let row:Option<(String,Value)>=sqlx::query_as("SELECT state,payload FROM tbl_energy_ef_task WHERE id=$1 AND organization_id=$2 AND claim_token=$3 FOR UPDATE").bind(id).bind(org).bind(token).fetch_optional(&mut *tx).await?;
 let(from,p)=row.ok_or_else(||err(409,"claim_not_active"))?;
 if from=="submitted"&&state=="submitted"{tx.commit().await?;return Ok(HttpResponse::Ok().json(json!({"state":"submitted","submitted":true})))}
 let allowed=match from.as_str(){"claimed"=>["claimed","submitting","awaiting_manual_submit","needs_attention"].contains(&state),"submitting"|"submission_unknown"=>["submitted","submission_unknown"].contains(&state),_=>false};
 if !allowed{return Err(err(409,"invalid_task_transition"))}
 // Once clicked, preserve the actual outcome even if someone edits source data meanwhile.
 if from=="claimed"&&!current(&mut tx,&ctx,&p).await?{sqlx::query("UPDATE tbl_energy_ef_task SET state='needs_attention',result='{\"reason\":\"source_changed\"}' WHERE id=$1").bind(id).execute(&mut *tx).await?;tx.commit().await?;return Err(err(409,"task_source_changed"))}
 let result=json!({"status":r["status"],"fields":r["fields"],"pending":r["pending"],"completion":r["completion"],"submission":r["submission"],"saved":false,"submitted":body["submitted"]});
 sqlx::query("UPDATE tbl_energy_ef_task SET state=$2,result=$3,updated_at=clock_timestamp() WHERE id=$1").bind(id).bind(state).bind(result).execute(&mut *tx).await?;
 tx.commit().await?;Ok(HttpResponse::Ok().json(json!({"state":state,"submitted":body["submitted"]})))
}

#[cfg(test)] mod automatic_handoff_tests {
 use super::*;
 #[test]fn approval_freezes_defaults_without_second_confirmation(){
  let p=json!({"approvalState":"approved","fields":[{"key":"companyCode","value":"002"},{"key":"applicationDate","value":"2026-12-10"}],"missingHandoffFields":[],"sourceRevision":"abc"});
  assert_eq!(automatic_confirmation(&p).unwrap()["values"]["companyCode"],"002");
  let mut blocked=p.clone();blocked["missingHandoffFields"]=json!(["sourceAttachment"]);assert!(automatic_confirmation(&blocked).is_none());
  blocked=p;blocked["approvalState"]=json!("pending");assert!(automatic_confirmation(&blocked).is_none());
 }
}
#[cfg(test)]mod submission_tests{use super::*;
 #[test]fn sent_requires_positive_receipt_and_complete_field_evidence(){
 let r=json!({"status":"ui_filled_business_unverified","fields":[{"status":"matched_ui"}],"pending":[],"completion":{"verified":true},"submission":{"status":"confirmed","message":"表單傳送成功","receipt":"202612110001","observedAt":"2026-12-11T00:00:00Z"},"submitted":true});
 assert!(valid_submission_result(&r));let mut missing=r.clone();missing["submission"]["receipt"]=Value::Null;assert!(!valid_submission_result(&missing));missing["submission"]=Value::Null;assert!(!valid_submission_result(&missing));let mut incomplete=r;incomplete["completion"]["verified"]=json!(false);assert!(!valid_submission_result(&incomplete));
 }
}
