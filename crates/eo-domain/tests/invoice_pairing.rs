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

#[test]fn named_list_requires_unique_meter_month_and_account(){
 let main="天能綠電股份有限公司 2026年11月 售電電費單 產出日期：2026-12-14 未稅電能費 102,898 營業稅 5,145 總計電費(含稅) 108,043 電費單名稱 台灣電能-永大特殊鋼 電號 詳如下表 計費期間 2026/11/01~2026/11/30 電號 轉供度數 購售電費率 未稅電能費 07-28-9762-10-2 21,437 4.8000 102,898";
 let mut docs=vec![source(10,"main",vec![main])];
 let fee=FEE.replace("20727017937","07289762102").replace("10月","11月");
 for (id,title) in [(159,"京承-仕隆國小"),(160,"京承-小港國中"),(162,"台灣電能-永大特殊鋼"),(164,"辰宇-登發國小")] {
  let mut f=source(id,&id.to_string(),vec![&fee]);
  f["originalFilename"]=json!(format!("台電費用清單_1-11304-18-003_{title}_2026年11月.pdf"));docs.push(f);
 }
 let resolve=|s:&[Value]|{let mut v=pair("07289762102","2026-11",10,s);eo_domain::invoice_pairing::resolve_named_list(&mut v,s,10,"台灣電能發展股份有限公司","台中西屯永大特殊鋼");v};
 assert_eq!(resolve(&docs)["parts"][1]["attachmentId"],162);
 let raw=json!({"record":{"sourcePages":docs[0]["pages"]}});
 assert_eq!(eo_domain::invoice_pairing::issue_day(&raw).unwrap().to_string(),"2026-12-14");
 let mut other=docs[3].clone();other["hash"]=json!("v2");other["id"]=json!(180);docs.push(other);
 assert_eq!(resolve(&docs)["state"],"ambiguous");
 docs.pop();docs[3]["pages"][0]["text"]=json!(fee.replace("07289762102","07289762103"));
 assert_eq!(resolve(&docs)["state"],"ambiguous");
}

#[test]
fn yongda_greenet_printed_summary_and_lower_meter_table() {
 let text="天能綠電股份有限公司
2026 年 11 月 售電電費單
產出日期: 2026-12-14
用戶名稱 台灣電能發展股份有限公司 未稅電能費 102,898
統一編號 50771381 營業稅 5,145
總計電費(含稅) 108,043
電費單名稱 台灣電能-永大特殊鋼 案場評鑑費(含稅) 0
電號 詳如下表 案場書審費(含稅) 0
計費期間 2026/11/01~2026/11/30 應付總金額(含稅) 108,043
總計未稅電能費 102,898
電號 轉供度數 購售電費率 未稅電能費
07-28-9762-10-2 21,437 4.8000 102,898";
 let raw=json!({"status":"succeeded","sourceFileId":"1","sourceFileName":"test.pdf","issues":[],"record":{"fields":{},"sourcePages":[{"pageNumber":1,"text":text}],"reviewStatus":"needs_review","templateId":"unknown","extractionMethod":"pdf_text"}});
 let result=eo_domain::retailer_bills::recognize_greenet_source(&raw).unwrap();
 let fields=&result["record"]["fields"];
 assert_eq!(fields["purchaseEnergyFee"]["value"],102898.0);
 assert_eq!(fields["businessTax"]["value"],5145.0);
 assert_eq!(fields["purchaseKwh"]["value"],21437.0);
 assert_eq!(fields["billingEndDate"]["value"],"2026-11-30");
 assert_eq!(eo_domain::invoice_pairing::issue_day(&raw).unwrap().to_string(),"2026-12-14");
}

#[test]
fn standalone_notice_is_evidence_only() {
    use eo_domain::invoice_pairing::{is_transfer_notice,is_supporting_fee_list};
    let n="臺灣電力公司 繳 款 通 知 單 繳款通知單編號 FI01 計費期間 2026/10/01~2026/10/31 轉供電能配電服務收入";
    let raw=|pages|json!({"record":{"sourcePages":source(2,"b",pages)["pages"]}});
    assert!(is_transfer_notice(&raw(vec![n])));
    assert!(is_transfer_notice(&raw(vec![n,"全行代理收款傳票"])));
    for other in [MAIN,"再生能源購售電通知單","電子發票證明聯","合約書","",FEE] {
        assert!(!is_transfer_notice(&raw(vec![n,other])));
    }
    assert!(!is_transfer_notice(&raw(vec!["台灣電力公司 繳款通知單 計費期間 繳款通知單編號 一般用電"])));
    assert!(is_supporting_fee_list(&raw(vec![n,FEE])));
    let p=pair("20727017937","2026-10",1,&[source(1,"a",vec![MAIN]),source(2,"b",vec![n])]);
    assert_eq!(p["state"],"missing");
    let p=pair("20727017937","2026-10",1,&[source(1,"a",vec![MAIN]),source(2,"b",vec![n,FEE])]);
    assert_eq!(p["parts"][1]["pages"],json!([1,2]));
}

#[test]
fn filename_issue_dates_are_scoped_to_the_bill() {
    use eo_domain::invoice_pairing::archive_issue_day;
    let raw = serde_json::json!({"record":{"sourcePages":[
        {"text":"天能綠電股份有限公司 2026年9月 售電電費單\n產出日期：2026-10-14"},
        {"text":"台電費用清單 製發日期：2026/10/05"}]}});
    assert_eq!(archive_issue_day(&raw,true).unwrap().to_string(),"2026-10-14");
    assert_eq!(archive_issue_day(&raw,false),None);
    let evidence = |t:&str| serde_json::json!({"record":{"fields":{"x":{"evidence":{"rawText":t}}}}});
    assert_eq!(archive_issue_day(&evidence("製發日期：民國 115 年 10 月 6 日"),false).unwrap().to_string(),"2026-10-06");
    for t in ["繳費期限：2026/10/06", "製發日期：2026/02/30","製發日期：2026/10/05\n製發日期：2026/10/06"] {
        assert_eq!(archive_issue_day(&evidence(t),false),None);
    }
}

#[test]
fn grouped_evidence_is_meter_scoped_and_shared_pages_are_unique(){
 use eo_domain::invoice_pairing::{pair_group,group_summary};
 let members=json!([{"meter":"19441548062","stationName":"雲林北港金聯1"},{"meter":"19441548073","stationName":"雲林北港金聯2"}]);
 let members=members.as_array().unwrap();
 let main="天能綠電股份有限公司 2026年9月 售電電費單 產出日期：2026-10-14
未稅電能費 586,180
營業稅 29,309
總計電費(含稅) 615,489
電費單名稱 京承-金聯北港 案場評鑑費 0
應付總金額(含稅) 615,489
電號 轉供度數 購售電費率 未稅電能費
19-44-1548-06-2 67,224 5.0000 336,120
19-44-1548-07-3 50,012 5.0000 250,060";
 let fee="發電電號 發電表號 2026年09月 AB12345678 19441548062 CD12345678";
 let both=format!("{fee} AB12345678 19441548073 CD12345678");
 let mut docs=vec![source(1,"main",vec![main]),source(2,"both",vec![&both]),source(3,"other",vec![fee])];
 let run=|docs:&[Value],choices:&Value|pair_group(members,"2026-09",1,docs,"京承能源",choices);
 let result=run(&docs,&Value::Null);
 assert_eq!(result["members"][0]["state"],"ambiguous","{result}");
 assert_eq!(result["members"][1]["state"],"matched");
 assert_eq!(result["parts"],json!([]));
 let mut choices=json!({"19441548062":{"source":1,"id":2,"month":"2026-08","meter":"19441548062"}});
 assert_eq!(run(&docs,&choices)["state"],"ambiguous");
 choices["19441548062"]["month"]=json!("2026-09");
 assert_eq!(run(&docs,&choices)["parts"].as_array().unwrap().len(),2);
 docs[1]["originalFilename"]=json!("台電費用清單_1-11112-19-003_京承-金聯北港_2026年9月.pdf");
 docs[2]["originalFilename"]=json!("台電費用清單_1-11112-19-003_京承-其他_2026年9月.pdf");
 assert_eq!(run(&docs,&Value::Null)["state"],"matched");
 assert_eq!(group_summary(&docs,1,"京承能源",members,"2026-09").unwrap(),"天能綠電向京承能源購買綠電（金聯北港）");
 assert!(group_summary(&docs,1,"別家公司",members,"2026-09").is_none());
}
#[test]
fn underscore_in_owner_and_site_name(){
 let mut docs=vec![source(1,"main",vec![&MAIN.replace("電號","電費單名稱 綠順_永康王行(地+水) 電號")]),source(2,"a",vec![FEE]),source(3,"b",vec![FEE])];
 docs[1]["originalFilename"]=json!("台電費用清單_1-11309-19-001_綠青_仁特二期(地面型)_2026年10月.pdf");
 docs[2]["originalFilename"]=json!("台電費用清單_1-11309-19-001_綠順_永康王行(地+水)_2026年10月.pdf");
 let p=eo_domain::invoice_pairing::resolved("20727017937","2026-10",1,&docs,"綠順","台南永康王行段",&Value::Null);
 assert_eq!(p["parts"][1]["attachmentId"],3,"{p}");
}
