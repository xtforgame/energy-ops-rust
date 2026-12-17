//! Evidence-only matching. Consumer meters never identify the generating station.
use regex::Regex;
use serde_json::{json,Value};
use std::collections::BTreeSet;
use unicode_normalization::UnicodeNormalization;
fn normalized(s:&str)->String{s.nfkc().collect()}
fn compact(s:&str)->String{s.chars().filter(|c|!c.is_whitespace()).collect()}
pub fn months(text:&str)->BTreeSet<String>{
 let re=Regex::new(r"(?:民國)?(20\d{2}|1\d{2})\s*[年/\-]\s*(\d{1,2})\s*(?:月|[/\-])").unwrap();
 re.captures_iter(text).filter_map(|c|{let y=c[1].parse::<u32>().ok()?;let m=c[2].parse::<u32>().ok()?;if !(1..=12).contains(&m){return None}Some(format!("{:04}-{:02}",if y<1911{y+1911}else{y},m))}).collect()
}
fn generators(text:&str)->BTreeSet<String>{
 // Consumer meter may be blank on continuation rows. The consumer register,
 // GENERATOR meter and generator register still identify the column precisely.
 let re=Regex::new(r"\b[A-Za-z]{2}\d{8}\s+(\d{11})\s+[A-Za-z]{2}\d{8}\b").unwrap();
 re.captures_iter(text).map(|c|c[1].to_string()).collect()
}
fn main_meter(text:&str,meter:&str)->bool{
 let re=Regex::new(r"\b\d{2}-\d{2}-\d{4}-\d{2}-\d\b").unwrap();
 let numbers:BTreeSet<String>=re.find_iter(text).map(|m|m.as_str().replace('-',"")).collect();
 (numbers.len()==1&&numbers.contains(meter)) || crate::retailer_bills::greenet_allocations(text).is_some_and(|rows|rows.iter().any(|r|r["meter"].as_str().is_some_and(|m|m.replace('-',"")==meter)))
}
pub fn pair(meter:&str,month:&str,source_id:i64,sources:&[Value])->Value{
 let mut main=Vec::new();let mut fees=Vec::new();let mut seen=BTreeSet::new();
 for source in sources {
  let id=source["id"].as_i64().unwrap_or(0);
  let Some(pages)=source["pages"].as_array() else{continue};
  let mut fee_pages=Vec::new();let mut fee_text=String::new();let mut has_fee=false;let mut notice_open=false;
  for p in pages {
   let text=normalized(p["text"].as_str().unwrap_or(""));let c=compact(&text);
   let n=p["pageNumber"].as_u64().unwrap_or(0);if n==0{continue}
   let green=c.contains("天能綠電股份有限公司")&&c.contains("售電電費單")&&c.contains("未稅電能費");
   if green && id==source_id && main_meter(&text,meter) && bill_month(&text,month) { main.push(n); }
   let fee=c.contains("發電電號")&&c.contains("發電表號");
   let notice=c.contains("繳款通知單")&&(c.contains("轉供電能")||c.contains("全行代理"));
   let bank=c.contains("全行代理收款傳票");
   if fee {fee_pages.push(n);fee_text.push_str(&text);fee_text.push('\n');has_fee=true;notice_open=false;}
   else if notice && !bank {
       let range=Regex::new(r"(20\d{2}|1\d{2})\s*[/年-]\s*(\d{1,2})\s*[/月-]\s*\d{1,2}\s*(?:日)?\s*[~～至-]\s*(20\d{2}|1\d{2})\s*[/年-]\s*(\d{1,2})").unwrap();
       notice_open=range.captures_iter(&text).any(|r|{let y=r[1].parse::<u32>().unwrap_or(0);let m=r[2].parse::<u32>().unwrap_or(0);r[1]==r[3]&&r[2]==r[4]&&format!("{:04}-{:02}",if y<1911{y+1911}else{y},m)==month});
       if notice_open{fee_pages.push(n);}
   }else if bank&&notice_open {fee_pages.push(n);}
   else {notice_open=false;}
  }
  let gens=generators(&fee_text);let periods=months(&fee_text);
  if has_fee && gens.contains(meter) && periods.len()==1 && periods.contains(month){
   let identity=format!("{}:{fee_pages:?}",source["hash"].as_str().filter(|h|!h.is_empty()).map(str::to_owned).unwrap_or_else(||format!("id-{id}")));
   if seen.insert(identity){fees.push(json!({"attachmentId":id,"pages":fee_pages,"role":"taipowerFeeList","originalFilename":source["originalFilename"]}));}
  }
 }
 let(state,message)=if main.len()!=1 {("missing","缺少可唯一辨識的天能主單頁（同發電電號、同計費月份）")}
 else if fees.is_empty(){("missing","缺少同發電電號、同計費月份的台電費用清單；一般台電電費單不能代替")}
 else if fees.len()>1{("ambiguous","找到多份不同內容的台電費用清單，需確認正確版本，不自動選第一份")}
 else{("matched","已依發電電號與計費月份配對，天能主單與台電費用清單將合併為一份 PDF")};
 let mut parts=Vec::new();if state=="matched"{parts.push(json!({"attachmentId":source_id,"pages":main,"role":"tiannengBill"}));parts.push(fees[0].clone());}
 json!({"mainPages":main,"state":state,"message":message,"meter":meter,"month":month,"parts":parts,"candidates":fees})
}

/// These are invoice evidence, never our payable bill or generation income.
/// 獨立的轉供繳款通知單可能附收款傳票。不可僅憑客戶、月份配給某一案場。
pub fn is_transfer_notice(raw: &Value) -> bool {
    let Some(pages) = raw.pointer("/record/sourcePages").and_then(Value::as_array) else { return false };
    let mut found = false;
    for page in pages {
        let Some(text) = page["text"].as_str() else { return false };
        let c = compact(&normalized(text));
        if ["售電電費單", "電費通知單", "購電電費", "購售電通知單", "租金計算表",
            "發電電號", "費用清單", "電子發票證明聯", "租賃契約", "繳費通知單", "電費單名稱"]
            .iter().any(|s| c.contains(s)) { return false }
        if found && c.contains("全行代理收款傳票") { continue }
        let header: String = c.chars().take(160).collect();
        if !header.contains("繳款通知單")
            || !(header.contains("台灣電力公司") || header.contains("臺灣電力公司"))
            || !(c.contains("轉供電能輸電服務收入") || c.contains("轉供電能配電服務收入"))
            || !c.contains("計費期間") || !c.contains("繳款通知單編號")
        { return false }
        found = true;
    }
    found
}

pub fn is_supporting_fee_list(raw:&Value)->bool {
 let text=raw.pointer("/record/sourcePages").and_then(Value::as_array).map(|ps|ps.iter().filter_map(|p|p["text"].as_str()).collect::<Vec<_>>().join("\n")).unwrap_or_default();
 let text=normalized(&text);let c=compact(&text);
 c.contains("發電電號")&&(c.contains("費清單")||c.contains("費用清單"))&&!generators(&text).is_empty()
 && !["售電電費單","購電電費","再生能源購售電通知單","租金計算表"].iter().any(|s|c.contains(s))
}

// A single Taipower report may contain every generator in the contract. Require
// the existing meter/month proof first, then use the printed account label.
// Account name from the main page only. Support column-order and row-order text extraction.
fn norm(s:&str)->String {compact(&normalized(s)).replace('臺',"台")}
fn account(text:&str,company:&str)->Option<(String,String)> {
 let t=norm(text);
 let (_,after)=t.split_once("電費單名稱")?;
 let company=norm(company);
 let base=company.trim_end_matches("股份有限公司").trim_end_matches("有限公司");
 let prefix=match base {"台灣電能發展"=>"台灣電能","綠順科技"=>"綠順",_=>base.strip_suffix("能源").unwrap_or(base)};
 if prefix.chars().count()<2{return None}
 for owner in [base,prefix] {
  for sep in ["-","_"] {
   let start=format!("{owner}{sep}");
   let Some((left,right))=after.split_once(&start) else{continue};
   if !left.trim_matches(':').is_empty()&&!left.ends_with("請依總計電費開立發票)"){continue}
   let end=["案場評鑑費","電號","計費期間","案場書審費"].iter().filter_map(|k|right.find(k)).min()?;
   let site=&right[..end];
   if !site.is_empty()&&site.chars().count()<=60{return Some((owner.to_owned(),site.to_owned()))}
  }
 }
 None
}

pub fn group_summary(sources:&[Value],main_id:i64,company:&str,members:&[Value],month:&str)->Option<String>{
 let pages=sources.iter().find(|s|s["id"]==main_id)?["pages"].as_array()?;
 let mut sites=BTreeSet::new();
 for page in pages {
  let t=normalized(page["text"].as_str().unwrap_or(""));
  if !compact(&t).contains("售電電費單") || !bill_month(&t,month) || !members.iter().all(|m|main_meter(&t,m["meter"].as_str().unwrap_or(""))){continue}
  if let Some((_,name))=account(&t,company){sites.insert(name);}
 }
 if sites.is_empty(){
  for member in members{
   let station=norm(member["stationName"].as_str()?);
   sites.insert(station.trim_end_matches("(高壓)").trim_end_matches("(低壓)").to_owned());
  }
 }
 if sites.len()!=1{return None}
 Some(format!("天能綠電向{company}購買綠電（{}）",sites.first()?))
}

fn bill_month(text:&str,month:&str)->bool{
 let t=compact(text);
 if let Some(c)=Regex::new(r"(20\d{2})年(\d{1,2})月售電電費單").unwrap().captures(&t){
  return format!("{}-{:0>2}",&c[1],&c[2])==month
 }
 months(text).len()==1 && months(text).contains(month)
}

pub fn resolve_named_list(pairing:&mut Value,sources:&[Value],main_id:i64,company:&str,station:&str) {
 if pairing["state"]!="ambiguous"{return}
 let meter=pairing["meter"].as_str().unwrap_or("");
 let month=pairing["month"].as_str().unwrap_or("");
 let Some(page)=sources.iter().find(|s|s["id"]==main_id).and_then(|s|s["pages"].as_array()).and_then(|pages|pages.iter().find(|p|{
  let t=normalized(p["text"].as_str().unwrap_or(""));
  compact(&t).contains("售電電費單")&&main_meter(&t,meter)&&bill_month(&t,month)
 })) else{return};
 let Some((owner,label))=account(page["text"].as_str().unwrap_or(""),company) else{return};
 let station=norm(station);
 let simple=|s:&str|s.split('(').next().unwrap_or("").to_string();
 let stem=simple(&label);
 if stem.chars().count()<3||!station.contains(&stem){return}
 let Some(fees)=pairing["candidates"].as_array() else{return};
 let mut choices=Vec::new();
 let re=Regex::new(r"^(.+_[^_\-]+)[_\-]([^_]+)_(\d{4})年(\d{1,2})月\.[pP][dD][fF]$").unwrap();
 for fee in fees {
  let name=norm(fee["originalFilename"].as_str().unwrap_or(""));
  let Some(c)=re.captures(&name) else{return};
  if format!("{}-{:0>2}",&c[3],&c[4])!=month{return}
  if c[1].ends_with(&format!("_{owner}")) && c[2]==label {choices.push(fee.clone());}
 }
 if choices.len()!=1{return}
 pairing["parts"]=json!([{"attachmentId":main_id,"pages":[page["pageNumber"]],"role":"tiannengBill"},choices[0]]);
 pairing["state"]=json!("matched");
 pairing["message"]=json!("同電號、同月份有多份清單，已依天能主單電費單名稱、案場主檔及清單檔名唯一配對。");
}
pub fn resolved(meter:&str,month:&str,source:i64,sources:&[Value],company:&str,station:&str,choice:&Value)->Value {
 let mut p=pair(meter,month,source,sources);
 if p["state"]=="ambiguous" && choice["month"]==month && choice["meter"]==meter && choice["source"]==source {
  if let Some(selected)=p["candidates"].as_array().and_then(|a|a.iter().find(|c|c["attachmentId"]==choice["id"])).cloned(){
   p["parts"]=json!([{"attachmentId":source,"pages":p["mainPages"],"role":"tiannengBill"},selected]);
   p["state"]=json!("matched");
   p["message"]=json!("已採用財務核對的台電費用清單，並重新核對電號及月份。");
  }
 }
 resolve_named_list(&mut p,sources,source,company,station);
 p.as_object_mut().unwrap().remove("mainPages");
 p
}

pub fn pair_group(members:&[Value],month:&str,source:i64,sources:&[Value],company:&str,choices:&Value)->Value{
 let mut merged=Vec::new();
 let mut results=Vec::new();
 let label=group_summary(sources,source,company,members,month)
  .and_then(|s|s.split_once('（').map(|(_,v)|v.trim_end_matches('）').to_owned()));
 let mut problems=Vec::new();
 for member in members {
  let meter=member["meter"].as_str().unwrap_or("");
  let mut p=resolved(meter,month,source,sources,company,label.as_deref().unwrap_or_else(||member["stationName"].as_str().unwrap_or("")),&choices[meter]);
  p["stationName"]=member["stationName"].clone();
  if p["state"]!="matched"{problems.push(format!("{} {}",meter,p["message"].as_str().unwrap_or("")));}
  for part in p["parts"].as_array().into_iter().flatten(){
   if !merged.iter().any(|x:&Value|x["attachmentId"]==part["attachmentId"]&&x["pages"]==part["pages"]){merged.push(part.clone());}
  }
  results.push(p);
 }
 let ambiguous=results.iter().any(|p|p["state"]=="ambiguous");
 if members.is_empty()||merged.iter().filter(|p|p["role"]=="tiannengBill").count()>1{problems.push("天能主單頁不一致，請核對來源".to_owned());}
 let ok=problems.is_empty();
 if !ok{merged.clear();}
 json!({"state":if ok{"matched"}else if ambiguous{"ambiguous"}else{"missing"},"month":month,"members":results,"parts":merged,"candidates":[],
 "message":if ok{"已逐一核對合併主單內所有發電電號及同期台電費用清單；合併開立一張發票".to_string()}else{problems.join("；")}})
}
pub fn issue_day(raw:&Value)->Option<chrono::NaiveDate>{
 let re=Regex::new(r"產出日期:?([0-9]{4}[-/][0-9]{1,2}[-/][0-9]{1,2})(?:[^0-9]|$)").unwrap();
 let mut dates=BTreeSet::new();
 for page in raw.pointer("/record/sourcePages")?.as_array()? {
  let t=compact(&normalized(page["text"].as_str()?));
  if !t.contains("天能綠電股份有限公司")||!t.contains("售電電費單"){continue}
  for d in re.captures_iter(&t){dates.insert(chrono::NaiveDate::parse_from_str(&d[1].replace('/',"-"),"%Y-%m-%d").ok()?);}
 }
 if dates.len()==1{dates.into_iter().next()}else{None}
}


/// Archive file names use the bill's explicit issue date, never a remittance or due date.
pub fn archive_issue_day(raw: &Value, retailer: bool) -> Option<chrono::NaiveDate> {
    let re = Regex::new(r"(製發日期|產出日期):?(?:民國)?([0-9]{3,4})[-/年]([0-9]{1,2})[-/月]([0-9]{1,2})").unwrap();
    let mut dates = BTreeSet::new();
    let pages = raw.pointer("/record/sourcePages").and_then(Value::as_array).into_iter()
        .flatten().filter_map(|p| p["text"].as_str());
    let evidence = raw.pointer("/record/fields").and_then(Value::as_object).into_iter()
        .flat_map(|f| f.values()).filter_map(|f| f.pointer("/evidence/rawText")?.as_str());
    for text in pages.chain(evidence) {
        let t = compact(&normalized(text));
        if retailer && !t.contains("售電電費單") { continue; }
        if !retailer && (t.contains("售電電費單") || t.contains("費用清單")) { continue; }
        for c in re.captures_iter(&t) {
            if t[c.get(0)?.end()..].starts_with(|ch: char| ch.is_ascii_digit()) { continue; }
            if (&c[1] == "產出日期") != retailer { continue; }
            let year = c[2].parse::<i32>().ok()? + if c[2].len() == 3 {1911} else {0};
            dates.insert(chrono::NaiveDate::from_ymd_opt(year,c[3].parse().ok()?,c[4].parse().ok()?)?);
        }
    }
    if dates.len() == 1 { dates.into_iter().next() } else { None }
}
