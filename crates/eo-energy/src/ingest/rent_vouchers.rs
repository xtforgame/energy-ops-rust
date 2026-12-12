//! Evidence-backed defaults. A missing invoice is never an assertion of receipt.
use serde_json::{json, Value};
fn filled(v:&Value)->bool {v.as_str().is_some_and(|s|!s.trim().is_empty())}
fn individual_name(s:&str)->bool {
 (2..=4).contains(&s.chars().count()) && s.chars().all(|c|('\u{4e00}'..='\u{9fff}').contains(&c))
 && !["公司","公所","國中","國小","高中","大學","學校","水利","地主","詳","合計"].iter().any(|w|s.contains(w))
}
pub(super) fn decorate(item:&mut Value) {
 let payee=item["payee"].as_str().unwrap_or("").trim().to_string();
 if payee.is_empty(){return}
 let mut kind=item["payeeKind"].as_str().unwrap_or("unknown").to_string();
 if !["individual","company"].contains(&kind.as_str()) {
  if payee.contains("股份有限公司")||payee.ends_with("有限公司")||payee.contains("(股)公司")||payee.contains("（股）公司"){kind="company".into();}
  else {
   let rows=item["assessment"]["knownInputs"]["sourceOwnerEvidence"].as_array();
   let names:Vec<&str>=rows.into_iter().flatten().filter(|r|r["sourceRow"].is_number()&&r["sourceSheet"].as_str().is_some_and(|s|s.contains("土地所有權人"))).filter_map(|r|r["name"].as_str().map(str::trim)).collect();
   if !names.is_empty()&&names.iter().all(|n|individual_name(n))&&names.iter().any(|n|payee.contains(n)) {kind="individual".into();}
  }
 }
 item["payeeKind"]=json!(kind);
 if filled(&item["voucherStatus"]){return}
 let before=item["invoiceTiming"]=="before" || (item["invoiceTiming"]!="later" && (
  item["paymentEvidencePatterns"].as_array().is_some_and(|a|a.iter().any(|p|p=="RP-1")) ||
  item["paymentDeadline"].as_str().is_some_and(|d|d.contains("收到發票")||d.contains("收到地主發票"))));
 if kind=="individual" {item["voucherStatus"]=json!("有，租金計算表");}
 else if before {item["invoiceTiming"]=json!("before");item["voucherStatus"]=json!("未收到，付款前須取得發票／收據");}
 else {
  item["invoiceTiming"]=json!("later");
  item["voucherStatus"]=json!(if kind=="company"{"無，發票後補"}else{"無，後補"});
 }
 item["voucherDefaultSource"]=json!("已確認作業：個人使用租金計算表；尚無發票／收據時標後補，先附憑證案件保留原要求");
}

#[cfg(test)] mod tests {
 use super::*;
 #[test] fn company_without_invoice_gets_later_not_received() {
  let mut i=json!({"payee":"新正工股份有限公司","payeeKind":"company"});
  decorate(&mut i);assert_eq!(i["voucherStatus"],"無，發票後補");assert_eq!(i["invoiceTiming"],"later");
 }
 #[test] fn personal_owner_evidence_supplies_calculation_voucher() {
  let mut i=json!({"payee":"吳安南","assessment":{"knownInputs":{"sourceOwnerEvidence":[{"name":"吳安南","sourceRow":23,"sourceSheet":"1. 土地所有權人清單"}]}}});
  decorate(&mut i);assert_eq!(i["payeeKind"],"individual");assert_eq!(i["voucherStatus"],"有，租金計算表");
 }
 #[test] fn institution_is_not_an_individual_or_a_received_invoice() {
  let mut i=json!({"payee":"小港國中","payeeKind":"unknown"});decorate(&mut i);
  assert_eq!(i["payeeKind"],"unknown");assert_eq!(i["voucherStatus"],"無，後補");
 }
 #[test] fn before_requirement_is_not_changed_to_later() {
  let mut i=json!({"payee":"公司","payeeKind":"company","paymentEvidencePatterns":["RP-1"]});decorate(&mut i);
  assert_eq!(i["invoiceTiming"],"before");assert_eq!(i["voucherStatus"],"未收到，付款前須取得發票／收據");
 }
 #[test] fn known_invoice_and_multi_owner_evidence_survive() {
  let mut i=json!({"payee":"公司","voucherStatus":"有，發票 FD123","invoiceTiming":"before"});decorate(&mut i);assert_eq!(i["voucherStatus"],"有，發票 FD123");
  let mut i=json!({"payee":"林水明三人","assessment":{"knownInputs":{"sourceOwnerEvidence":[{"name":"林水明","sourceRow":53,"sourceSheet":"土地所有權人清單"},{"name":"林源城","sourceRow":54,"sourceSheet":"土地所有權人清單"},{"name":"林春樹","sourceRow":55,"sourceSheet":"土地所有權人清單"}]}}});
  decorate(&mut i);assert_eq!(i["payeeKind"],"individual");
 }
 #[test] fn absent_payee_is_not_invented() {let mut i=json!({});decorate(&mut i);assert!(i["voucherStatus"].is_null());}
 #[test] fn original_requires_invoice_before_payment() {
  let mut i=json!({"payee":"中強光電股份有限公司","paymentDeadline":"收到發票後次日起算15個工作日付款"});decorate(&mut i);
  assert_eq!(i["invoiceTiming"],"before");assert_eq!(i["voucherStatus"],"未收到，付款前須取得發票／收據");
 }
}
