use eo_domain::invoice_pairing::pair;
use serde_json::{json,Value};
fn source(id:i64,hash:&str,pages:Vec<&str>)->Value{json!({"id":id,"hash":hash,"originalFilename":"source.pdf","pages":pages.iter().enumerate().map(|(n,t)|json!({"pageNumber":n+1,"text":t})).collect::<Vec<_>>()})}
const MAIN:&str="天能綠電股份有限公司 2026年10月 售電電費單 未稅電能費 電號 20-72-7017-93-7 轉供度數";
const FEE:&str="費用清單 2026年10月 服務編號1-11205-20-00214 發電電號 發電表號 04414947152 TA20851858 20727017937 KU23709897";
#[test]fn same_file_selects_only_invoice_and_fee_pages(){let p=pair("20727017937","2026-10",1,&[source(1,"a",vec!["租金計算表",MAIN,"繳款通知單 2026/10/01~2026/10/31 轉供電能輸電服務收入","全行代理收款傳票",FEE])]);assert_eq!(p["state"],"matched");assert_eq!(p["parts"][0]["pages"],json!([2]));assert_eq!(p["parts"][1]["pages"],json!([3,4,5]));}
#[test]fn separate_documents_and_hash_duplicates_match_once(){let p=pair("20727017937","2026-10",1,&[source(1,"a",vec![MAIN]),source(2,"b",vec![FEE]),source(3,"b",vec![FEE])]);assert_eq!(p["state"],"matched");assert_eq!(p["parts"][1]["attachmentId"],2);}
#[test]fn wrong_month_consumer_number_and_multiple_versions_do_not_match(){for f in [FEE.replace("2026年10月","2026年09月"),FEE.replace("04414947152 TA20851858 20727017937","20727017937 TA20851858 04414947152")]{assert_eq!(pair("20727017937","2026-10",1,&[source(1,"a",vec![MAIN]),source(2,"b",vec![&f])])["state"],"missing");}assert_eq!(pair("20727017937","2026-10",1,&[source(1,"a",vec![MAIN]),source(2,"b",vec![FEE]),source(3,"c",vec![FEE])])["state"],"ambiguous");}

#[test]fn fee_lists_are_evidence_not_payment_or_rental_income(){let raw=json!({"record":{"sourcePages":[{"text":FEE}]}});assert!(eo_domain::invoice_pairing::is_supporting_fee_list(&raw));let mixed=json!({"record":{"sourcePages":[{"text":FEE},{"text":MAIN}]}});assert!(!eo_domain::invoice_pairing::is_supporting_fee_list(&mixed));}
#[test]fn fee_continuation_rows_keep_generator_identity_without_consumer_meter(){
 let second="天能綠電股份有限公司 2026年10月 售電電費單 未稅電能費 電號 19-44-1548-07-3 轉供度數";
 let fee=format!("{FEE}\nTA20851858 19441548073 TU18773904 36,981 0.0778 2877");
 assert_eq!(pair("19441548073","2026-10",1,&[source(1,"a",vec![second]),source(2,"b",vec![&fee])])["state"],"matched");
 assert_eq!(pair("04414947152","2026-10",1,&[source(1,"a",vec![second]),source(2,"b",vec![&fee])])["state"],"missing");
}
