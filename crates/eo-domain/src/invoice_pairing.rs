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
   if green && id==source_id && main_meter(&text,meter) && months(&text).contains(month) { main.push(n); }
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
   let identity=format!("{}:{fee_pages:?}",source["hash"].as_str().unwrap_or(""));
   if seen.insert(identity){fees.push(json!({"attachmentId":id,"pages":fee_pages,"role":"taipowerFeeList","originalFilename":source["originalFilename"]}));}
  }
 }
 let(state,message)=if main.len()!=1 {("missing","缺少可唯一辨識的天能主單頁（同發電電號、同計費月份）")}
 else if fees.is_empty(){("missing","缺少同發電電號、同計費月份的台電費用清單；一般台電電費單不能代替")}
 else if fees.len()>1{("ambiguous","找到多份不同內容的台電費用清單，需確認正確版本，不自動選第一份")}
 else{("matched","已依發電電號與計費月份配對，天能主單與台電費用清單將合併為一份 PDF")};
 let mut parts=Vec::new();if state=="matched"{parts.push(json!({"attachmentId":source_id,"pages":main,"role":"tiannengBill"}));parts.push(fees[0].clone());}
 json!({"state":state,"message":message,"meter":meter,"month":month,"parts":parts,"candidates":fees})
}

/// These are invoice evidence, never our payable bill or generation income.
pub fn is_supporting_fee_list(raw:&Value)->bool {
 let text=raw.pointer("/record/sourcePages").and_then(Value::as_array).map(|ps|ps.iter().filter_map(|p|p["text"].as_str()).collect::<Vec<_>>().join("\n")).unwrap_or_default();
 let text=normalized(&text);let c=compact(&text);
 c.contains("發電電號")&&(c.contains("費清單")||c.contains("費用清單"))&&!generators(&text).is_empty()
 && !["售電電費單","購電電費","再生能源購售電通知單","租金計算表"].iter().any(|s|c.contains(s))
}
