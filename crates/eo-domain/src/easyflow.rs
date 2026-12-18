//! Read-only application preparation. No workflow approval, landlord calculation or EF submission.
//! Stable field keys are the automation contract; values only come from saved final bill/master data.
use rust_decimal::Decimal;
use serde_json::{json, Value};

/// Customer-confirmed EF form accounts (2026-12-03). These are defaults only;
/// explicit station settings and saved drafts retain precedence. No credentials.
pub fn confirmed_actor_default(kind:&str,key:&str)->Option<&'static str>{
 match (kind,key){
  ("invoice","applicant")=>Some("JVSS01"),
  ("invoice","department")=>Some("J05000"),
  ("payment"|"rent","applicant")=>Some("JVSS02"),
  ("payment"|"rent","department")=>Some("J03102"),
  _=>None,
 }
}

/// Data readiness only; never authorizes external submission or replaces workflow approval.
pub fn missing_handoff_fields(application: &Value) -> Vec<String> {
    let mut required=vec!["siteName","companyName","counterpartyName","amount","companyCode","applicant","department","applicationDate","summary"];
    match application["applicationType"].as_str() {
        Some("payment")=>required.extend(["paymentMethod","paymentTerms","voucherStatus","contractOption"]),
        Some("invoice")=>required.push("expectedReceiptDate"),
        _=>required.push("applicationType"),
    }
    if application["invoiceGroup"].is_object()&&application["invoiceGroup"]["complete"]!=true{return vec!["invoiceGroup".into()]}
    let fields=application["fields"].as_array();
    let mut missing=Vec::new();
    for key in required {
        let value=fields.and_then(|f|f.iter().find(|f|f["key"]==key)).and_then(|f|f["value"].as_str()).filter(|s|!s.trim().is_empty());
        if value.is_none() || (["applicationDate","expectedReceiptDate"].contains(&key) && value.is_some_and(|v|chrono::NaiveDate::parse_from_str(v,"%Y-%m-%d").is_err())) {missing.push(key.to_string());}
    }
    if application["applicationType"]=="payment" && fields.and_then(|fs|fs.iter().find(|f|f["key"]=="amount"))
        .and_then(|f|f["value"].as_str()).is_some_and(|s|s.trim().parse::<Decimal>().is_ok_and(|v|v<=Decimal::ZERO)){
        missing.push("nonPositivePayment".into());
    }
    if application["applicationType"]=="payment" && application["lineItemsReconciled"]!=true {missing.push("paymentLineItems".into());}
    if application["attachments"].as_array().is_none_or(|a|a.is_empty()){missing.push("sourceAttachment".into());}
    if application["invoiceSop"]["key"]=="tianneng_invoice" && application["invoiceAttachmentPairing"]["state"]!="matched" {missing.push("tiannengAttachmentPair".into());}
    missing
}
use std::str::FromStr;
pub fn apply_saved_values(result:&mut Value,saved:&Value) {
 if let Some(fields)=result["fields"].as_array_mut(){for f in fields{
  if let Some(value)=saved["values"].get(f["key"].as_str().unwrap_or("")).filter(|v|v.as_str().is_some_and(|s|!s.trim().is_empty())){
   // 草稿存了與帶入值相同的值（改版前畫面存草稿連帶入值一起存；確認時凍結全部）：值固定在本期、不再跟隨帶入來源，
   // 保留原來源並加註，畫面顯示「同預設值（本期已存）」（2026-12-08 欄位分級）。
   if f["value"].as_str().map(str::trim)==value.as_str().map(str::trim) {
    let original=f["source"].as_str().unwrap_or("").to_string();
    f["source"]=json!(format!("{original}（本期草稿已存同值）"));continue;
   }
   f["value"]=value.clone();f["status"]=json!("available");f["source"]=json!("承辦人填寫（申請草稿）");
  }
 }}
}

#[cfg(test)]mod known_field_tests {
 use super::*;
 #[test]fn blank_draft_does_not_erase_master_values(){let mut r=json!({"fields":[{"key":"companyCode","value":"002"},{"key":"summary","value":"自動摘要"}]});apply_saved_values(&mut r,&json!({"values":{"companyCode":" ","summary":"手動摘要"}}));assert_eq!(r["fields"][0]["value"],"002");assert_eq!(r["fields"][1]["value"],"手動摘要");}
 #[test]fn saved_value_equal_to_known_value_keeps_its_source(){let mut r=json!({"fields":[{"key":"applicant","value":"JVSS02","source":"已確認的 EF 表單承辦帳號與部門；案場設定優先"},{"key":"summary","value":"自動摘要","source":"依案場名稱與申請類型產生摘要"}]});apply_saved_values(&mut r,&json!({"values":{"applicant":" JVSS02 ","summary":"手動摘要"}}));assert_eq!(r["fields"][0]["source"],"已確認的 EF 表單承辦帳號與部門；案場設定優先（本期草稿已存同值）");assert_eq!(r["fields"][1]["source"],"承辦人填寫（申請草稿）");assert_eq!(r["fields"][1]["value"],"手動摘要");}
 #[test]fn unmatched_bill_keeps_printed_seller(){let b=json!({"docType":"retailerSale","ocrRaw":{"record":{"fields":{"sellerName":{"value":"京承能源股份有限公司","status":"extracted"}}}}});let r=build_application(&b,&Value::Null,&json!([]));assert_eq!(r["fields"].as_array().unwrap().iter().find(|f|f["key"]=="companyName").unwrap()["value"],"京承能源股份有限公司");}
}

fn text(v: &Value) -> Option<String> {
    match v { Value::String(s) if !s.trim().is_empty() => Some(s.trim().into()), Value::Number(n) => Some(n.to_string()), _ => None }
}
fn amount(v: &Value) -> Option<String> {
    Decimal::from_str(&text(v)?.replace(',', "")).ok().map(|d| d.normalize().to_string())
}
// Only a known Taipower bill may use its printed service district as a fallback.
// Keep the original department separately; internal teams are not invoice entities.
fn taipower_counterparty(v: &Value) -> Option<String> {
    let raw = text(v)?;
    let district = raw.trim_start_matches("服務部門").trim_start_matches([':', '：']).trim();
    let end = ["區營業處", "分處", "服務所"].iter().find_map(|suffix|district.find(suffix).map(|i|i+suffix.len()))?;
    let district = district[..end].trim();
    Some(if district.starts_with("台灣電力") { district.to_string() }
        else { format!("台灣電力股份有限公司{district}") })
}
fn field(fields: &mut Vec<Value>, key: &str, label: &str, value: Option<String>, source: &str) {
    fields.push(json!({"key":key,"label":label,"status":if value.is_some(){"available"}else{"pending"},"value":value,"source":source}));
}

pub fn build_application(bill: &Value, station: &Value, attachments: &Value) -> Value {
    let companion = bill["docType"]=="renewableSurplus" && bill["applicationPurpose"]=="payment";
    let kind = if companion {"payment"} else {match bill["docType"].as_str().unwrap_or("") {
        "renewableSurplus" | "retailerSale" => "invoice",
        "renewableNoSurplus" | "consumptionDevice" | "consumptionDeviceRental" | "consumptionBill" => "payment",
        _ => "unconfirmed",
    }};
    let mut detail = bill["detailFields"].clone();
    if !detail.is_object() { detail = json!({}); }
    // Legacy platform detail omitted this canonical field. Use OCR's explicit subtotal only
    // when the saved field is absent; an explicitly cleared/corrected field always wins.
    let subtotal = &bill["ocrRaw"]["record"]["fields"]["meterRentalSubtotal"];
    let rental_from_subtotal = detail.get("meterRentalFee").is_none()
        && matches!(subtotal["status"].as_str(), Some("ocr_extracted" | "extracted" | "confirmed"))
        && amount(&subtotal["value"]).is_some();
    if rental_from_subtotal { detail["meterRentalFee"] = subtotal["value"].clone(); }
    // Old bills predate these detail mappings. Preserve explicit corrections, including null.
    let mut canonical_sources = Vec::new();
    for key in ["purchaseEnergyFee", "businessTax", "electricityFeeTotal", "payableTotal", "usageEnergyFee", "baseEnergyFee", "flowEnergyFee", "powerFactorAdjustmentFee", "electricityAdjustmentAmount", "meterReadingDiscount", "taxBeforeAmount", "latePaymentFee"] {
        let original=&bill["ocrRaw"]["record"]["fields"][key];
        if detail.get(key).is_none() && matches!(original["status"].as_str(),Some("extracted"|"ocr_extracted"|"confirmed")) && amount(&original["value"]).is_some() {
            detail[key]=original["value"].clone();canonical_sources.push(key);
        }
    }
    let high_voltage = bill["templateId"]=="high_voltage" || bill["ocrRaw"]["record"]["fields"]["templateId"]["value"]=="high_voltage";
    let mut fields = Vec::new();
    let retailer = bill["docType"]=="retailerSale";
    let buyer_tax = &bill["ocrRaw"]["record"]["fields"]["buyerTaxId"]["value"];
    let counterparty_tax = if retailer {buyer_tax} else {&station["counterpartyTaxId"]};

    for (key,label,v,source) in [
        ("customerNumber","電號",&bill["customerNumberRaw"],"bill.customerNumberRaw"),
        ("siteCode","案場編號",&station["projectCode"],"station.projectCode / imported plantNo"),
        ("siteName","案場名稱",&station["name"],"station.name"),
        ("counterpartyTaxId","對象統一編號",counterparty_tax,if retailer {"原單發票買受人統編"}else{"station.invoice.counterpartyTaxId"}),
        // 售電業購售電單：買方是收受發票的購電方，非電廠企業。
        ("buyerTaxId","買方統一編號",&bill["ocrRaw"]["record"]["fields"]["buyerTaxId"]["value"],"bill.ocrRaw.record.fields.buyerTaxId"),
        ("billingPeriodStart","計費期間起日",&bill["billingPeriodStart"],"bill.billingPeriodStart"),
        ("billingPeriodEnd","計費期間迄日（原單）",&bill["billingPeriodEnd"],"bill.billingPeriodEnd"),
        ("currentReadingDate","本次抄表日",&detail["currentReadingDate"],"bill.detailFields.currentReadingDate"),
        ("nextReadingDate","下期抄表日",&detail["nextReadingDate"],"bill.detailFields.nextReadingDate"),
        ("dueDate","單據繳費期限",&bill["dueDate"],"bill.dueDate"),
    ] { field(&mut fields,key,label,text(v),source); }
    // 卡 20261126-0214：spv 名字優先；沒有才用案場層設定的 easyflowDefaults.companyName（例如沒帶 spvPayee 的舊案場）。
    let company_name = text(&station["companyName"]);
    let configured_company=text(&station["easyflowDefaults"]["companyName"]);
    field(&mut fields,"companyName","公司名稱",company_name.clone().or(configured_company.clone()).or_else(||text(&bill["ocrRaw"]["record"]["fields"]["sellerName"]["value"])),
        if company_name.is_some() {"station.spvPayee.name"} else if configured_company.is_some(){"station.data.easyflowDefaults.companyName"}else{"原單賣方公司名稱（不代表案場已對應）"});
    let counterparty = if retailer {text(&bill["ocrRaw"]["record"]["fields"]["buyerName"]["value"])}else{text(&station["counterpartyName"])};
    field(&mut fields,"counterpartyName","收款／付款對象",counterparty.clone().or_else(|| if retailer || kind=="unconfirmed" {None}else{taipower_counterparty(&detail["serviceDepartment"])}),
        if retailer {"原單發票買受人名稱（缺值不沿用台電對象）"}else if counterparty.is_some() {"station.invoice.counterpartyName"} else {"依台電原單服務區處整理名稱；已設定的對象主檔優先"});
    field(&mut fields,"serviceDepartment","原單服務部門",text(&detail["serviceDepartment"]),"bill.detailFields.serviceDepartment（保留原文）");
    for (key,label) in [("purchaseEnergyFee","購電電費（未稅）"),("businessTax","營業稅"),("electricityFeeTotal","電費合計"),
        ("meterRentalFee","電表租費（原始正負號）"),("latePaymentFee","遲付費用"),("usageEnergyFee","設備發電使用電費"),("payableTotal","應付總金額（明細）"),
        ("baseEnergyFee","基本電費（約定）"),("flowEnergyFee","流動電費"),("powerFactorAdjustmentFee","功率因數調整費"),
        ("meterReadingDiscount","電子帳單優惠減收金額"),("electricityAdjustmentAmount","電價調整金額"),("taxBeforeAmount","稅前應繳總金額")] {
        let source = if key == "meterRentalFee" && rental_from_subtotal { "bill.ocrRaw.record.fields.meterRentalSubtotal（原單電表租費小計）".into() }
            else if canonical_sources.contains(&key) {format!("bill.ocrRaw.record.fields.{key}（舊單據原始辨識值）")}
            else {format!("bill.detailFields.{key}")};
        field(&mut fields,key,label,amount(&detail[key]),&source);
    }
    field(&mut fields,"totalAmount","平台計算基準金額",amount(&bill["totalAmount"]),"bill.totalAmount（躉購單可能是未稅收入，非原單應付額）");
    let payment_total = if companion {
        let values:Vec<Decimal>=["meterRentalFee","usageEnergyFee","latePaymentFee"].iter().filter_map(|k|amount(&detail[*k]).and_then(|v|Decimal::from_str(&v).ok())).collect();
        (!values.is_empty()).then(||values.iter().map(|v|v.abs()).sum::<Decimal>().normalize().to_string())
    } else if detail.get("payableTotal").is_some() { amount(&detail["payableTotal"]) } else {amount(&bill["totalAmount"])};
    // No fallback from net total to invoice revenue. Unknown is never zero.
    let application_amount = match kind {
        "invoice" => amount(&detail["purchaseEnergyFee"]),
        "payment" => payment_total.clone().and_then(|s| Decimal::from_str(&s).ok()).map(|d| d.abs().normalize().to_string()),
        _ => None,
    };
    field(&mut fields,"amount",if kind=="invoice"{"開立金額（未稅）"}else{"付款申請總金額"}, application_amount,
        if kind=="invoice"{"bill.detailFields.purchaseEnergyFee"}else if companion {"同張台電有餘電單：電表租費、設備使用電費、遲付費用的絕對值合計；不是售電收入或應收淨額"}else{"abs(bill.detailFields.payableTotal)，舊資料無此欄才取 bill.totalAmount"});
    field(&mut fields,"currency","幣別",Some("TWD".into()),"Taiwan electricity bill scope");
    for (key,label) in [("companyCode","EasyFlow 公司代碼"),("applicant","申請人"),("department","申請部門"),
        ("applicationDate","申請日期"),("summary","申請摘要／項目說明"),("expectedReceiptDate","預計收款日"),
        ("paymentMethod","付款方式"),("paymentTerms","付款條件"),("voucherStatus","憑證狀態"),("contractOption","有合約／簽呈選項")] {
        let configured = text(&station["easyflowDefaults"][key]);
        let generated = if key == "companyCode" { text(&station["companyCode"]) } else if key == "summary" && kind != "unconfirmed" {
            text(&station["name"]).map(|name| format!("{name}{}", if kind == "invoice" { "發電收入" } else { "電費付款" }))
        } else { confirmed_actor_default(kind,key).map(str::to_owned) };
        let source = if configured.is_none() && generated.is_some() { if key=="companyCode" {"已確認的公司主檔 EF 代碼".into()} else if key=="summary" {"依案場名稱與申請類型產生摘要".into()} else {"已確認的 EF 表單承辦帳號與部門；案場設定優先".into()} }
            else { format!("station.data.easyflowDefaults.{key}（未設定則待確認）") };
        field(&mut fields,key,label,configured.or(generated),&source);
    }
    // A printed/confirmed receipt date wins over estimates; never substitute a payment due date.
    let receipt=detail.get("expectedReceiptDate").and_then(text).or_else(||{
      if detail.get("expectedReceiptDate").is_some(){return None}
      let f=&bill["ocrRaw"]["record"]["fields"]["expectedReceiptDate"];
      matches!(f["status"].as_str(),Some("extracted"|"ocr_extracted"|"confirmed")).then(||text(&f["value"])).flatten()
    }).filter(|d|chrono::NaiveDate::parse_from_str(d,"%Y-%m-%d").is_ok());
    if let Some(date)=receipt {if let Some(f)=fields.iter_mut().find(|f|f["key"]=="expectedReceiptDate"&&f["value"].is_null()){f["value"]=json!(date);f["status"]=json!("available");f["source"]=json!("原單已確認的預計收款日期；不是繳費期限或範例日期");}}
    let inverter=matches!(bill["docType"].as_str(),Some("consumptionDevice"|"consumptionDeviceRental"));
    let mut line_items = Vec::new();
    if kind=="payment" && high_voltage {
        for (key,label) in [("baseEnergyFee","基本電費（約定）"),("flowEnergyFee","流動電費"),("powerFactorAdjustmentFee","功率因數調整費"),
            ("meterReadingDiscount","電子帳單優惠減收金額"),("meterRentalFee","電器租費"),("electricityAdjustmentAmount","電價調整金額")] {
            if let Some(d)=amount(&detail[key]) {
                let source=if canonical_sources.contains(&key){format!("bill.ocrRaw.record.fields.{key}")}else{format!("bill.detailFields.{key}")};
                line_items.push(json!({"key":key,"description":label,"amount":d,"source":source}));
            }
        }
    } else if kind=="payment" {
        for (key,label) in [("meterRentalFee","電表租費"),("usageEnergyFee",if inverter {"逆變器使用電費"} else {"設備發電使用電費"}),("latePaymentFee","遲付費用")] {
            if let Some(d)=amount(&detail[key]).and_then(|s|Decimal::from_str(&s).ok()) {
                line_items.push(json!({"key":key,"description":format!("{}{label}",station["name"].as_str().unwrap_or("")),"currency":"TWD","amount":d.abs().normalize().to_string(),"source":format!("abs(bill.detailFields.{key})")}));
            }
        }
    }
    if kind=="payment" {
        // Payment barcode is distinct from invoice carrier/footer barcodes. Unknown is not absent.
        let barcode=detail["hasPaymentBarcode"].as_bool().or_else(||{
            let f=&bill["ocrRaw"]["record"]["fields"]["hasPaymentBarcode"];
            if matches!(f["status"].as_str(),Some("extracted"|"ocr_extracted"|"confirmed")){f["value"].as_bool()}else{None}
        });
        let known=|key:&str| {let f=&bill["ocrRaw"]["record"]["fields"][key];if matches!(f["status"].as_str(),Some("extracted"|"ocr_extracted"|"confirmed")){text(&f["value"])}else{None}};
        let invoice=text(&detail["invoiceNumber"]).or_else(||known("rentalInvoiceNumber"));
        let proxy=known("proxyAccount").is_some();
        let note=known("paymentNote").unwrap_or_default();
        let method=if note.contains("匯款至")||note.contains("匯款到"){Some("匯款（請附存摺影本）".to_string())}else if companion||proxy{Some("自動扣款".to_string())}else{barcode.map(|yes|if yes{"匯款（請附存摺影本）"}else{"自動扣款"}.to_string())};
        let voucher=invoice.map(|n|format!("有，電表租費發票{n}")).or_else(||if companion||barcode==Some(false)||(proxy&&bill["ocrRaw"]["record"]["fields"]["rentalInvoiceNumber"]["status"]=="not_applicable"){Some("無，後補".to_string())}else{None});
        // 客戶電費單超強表格「電費單付款」F21：購電金額 0，匯款／無，後補。
        // Only a known zero on a renewable payment bill; missing is never zero.
        let zero_purchase = bill["docType"]=="renewableNoSurplus" && amount(&detail["purchaseEnergyFee"])
            .and_then(|v|Decimal::from_str(&v).ok()).is_some_and(|v|v==Decimal::ZERO);
        let zero_method = zero_purchase && method.is_none();
        let zero_voucher = zero_purchase && voucher.is_none();
        let method=method.or_else(||zero_purchase.then(||"匯款（請附存摺影本）".to_string()));
        let voucher=voucher.or_else(||zero_purchase.then(||"無，後補".to_string()));
        let summary=line_items.iter().filter_map(|l|l["description"].as_str()).collect::<Vec<_>>().join("、");
        let rules=[
          ("contractOption",if inverter{Some("無合約".to_string())}else if companion||bill["docType"]=="renewableNoSurplus"{Some("有合約／簽呈".to_string())}else{None}),
          ("paymentMethod",method),
          ("paymentTerms",Some("依公司正常請款規定".to_string())),
          ("voucherStatus",voucher),
          ("summary",if summary.is_empty(){None}else{Some(summary)}),
        ];
        for (key,value) in rules {if text(&station["easyflowDefaults"][key]).is_none(){if let Some(value)=value{if let Some(f)=fields.iter_mut().find(|f|f["key"]==key){f["value"]=json!(value);f["status"]=json!("available");f["source"]=json!(if (key=="paymentMethod"&&zero_method)||(key=="voucherStatus"&&zero_voucher) {"客戶電費單超強表格／電費單付款 F21：已知購電金額為 0，匯款／無，後補；保留原單發票與明確付款依據"} else {"2026-11-25 客戶 EF 填寫規則；原單付款說明、代繳帳號、發票或已確認付款條碼及費用明細"});}}}}
    }
    let line_sum: Decimal = line_items.iter().filter_map(|x|x["amount"].as_str().and_then(|s|Decimal::from_str(s).ok())).sum();
    let total=payment_total.as_deref().and_then(|s|Decimal::from_str(s).ok());
    let rounded_sum=line_sum.round_dp_with_strategy(0,rust_decimal::RoundingStrategy::MidpointAwayFromZero);
    let tax_reconciled=amount(&detail["taxBeforeAmount"]).and_then(|s|Decimal::from_str(&s).ok())
        .zip(amount(&detail["businessTax"]).and_then(|s|Decimal::from_str(&s).ok())).zip(total)
        .is_some_and(|((net,tax),gross)|net+tax==gross);
    let required_present=["baseEnergyFee","flowEnergyFee"].iter().all(|k|amount(&detail[*k]).is_some());
    let explicit_missing=["powerFactorAdjustmentFee","meterReadingDiscount","meterRentalFee","electricityAdjustmentAmount"].iter()
        .any(|k|detail.get(*k).is_some()&&amount(&detail[*k]).is_none());
    let reconciled = kind=="payment" && !line_items.is_empty() && if high_voltage {
        required_present && !explicit_missing && tax_reconciled && total.is_some_and(|d|d==rounded_sum)
    } else {total.is_some_and(|d|d.abs()==line_sum)};
    // EF expense categories are separate from the source bill reconciliation lines.
    // Group only after every original charge and the tax breakdown reconcile.
    let mut payment_lines=if high_voltage {Vec::new()}else{line_items.clone()};
    if kind=="payment" && high_voltage && inverter && reconciled {
        let rental=amount(&detail["meterRentalFee"]).and_then(|s|Decimal::from_str(&s).ok()).unwrap_or(Decimal::ZERO);
        let late=amount(&detail["latePaymentFee"]).and_then(|s|Decimal::from_str(&s).ok()).unwrap_or(Decimal::ZERO);
        let usage=total.unwrap()-rental-late;
        for(key,label,n)in [("usageEnergyFee","逆變器使用電費",usage),("meterRentalFee","電表租費",rental),("latePaymentFee","遲付費用",late)]{
            if n!=Decimal::ZERO{payment_lines.push(json!({"key":key,"description":format!("{}{label}",station["name"].as_str().unwrap_or("")),"currency":"TWD","amount":n.normalize().to_string(),"source":"原單明細及稅額核對通過後，按付款總額拆分使用費、租費及遲付費；整元差額納入使用費"}));}
        }
        if text(&station["easyflowDefaults"]["summary"]).is_none(){if let Some(f)=fields.iter_mut().find(|f|f["key"]=="summary"){
            f["value"]=json!(payment_lines.iter().filter_map(|l|l["description"].as_str()).collect::<Vec<_>>().join("、"));
        }}
    }
    let reconciliation=if high_voltage {json!({"basis":"signed_bill_charges_including_tax","lineSum":line_sum.normalize().to_string(),
       "roundedLineSum":rounded_sum.normalize().to_string(),"roundingDifference":(rounded_sum-line_sum).normalize().to_string(),
       "taxBreakdownReconciled":tax_reconciled,"message":"依原單計費項目保留正負號加總，按整元核對總額；稅前總額＋營業稅另行驗算，營業稅不重複加入明細。"})}else{Value::Null};
    // Customer SOP (天能綠電電費單開立發票SOP.docx), reviewed with its screenshots.
    // Match the actual invoice buyer, never every retailer or the landlord.
    let buyer=text(&bill["ocrRaw"]["record"]["fields"]["buyerName"]["value"]);
    let tianneng=retailer && matches!(buyer.as_deref(),Some("天能綠電股份有限公司"|"天能綠電"));
    let mut invoice_sop=Value::Null;
    if tianneng {
        for f in &mut fields {
            if f["key"]=="counterpartyTaxId" && f["value"].is_null() {
                f["value"]=json!("83213541");f["status"]=json!("available");f["source"]=json!("天能綠電開票 SOP：收款對象統編；原單已有值優先保留");
            }
            if f["key"]=="counterpartyName" && buyer.as_deref()==Some("天能綠電") {f["value"]=json!("天能綠電股份有限公司");}
        }
        let company=fields.iter().find(|f|f["key"]=="companyName").and_then(|f|text(&f["value"]));
        if text(&station["easyflowDefaults"]["summary"]).is_none() {
            if let (Some(company),Some(site))=(company.as_deref(),text(&station["name"])) {
                if let Some(f)=fields.iter_mut().find(|f|f["key"]=="summary") {f["value"]=json!(format!("天能綠電向{company}購買綠電({site})"));f["source"]=json!("天能綠電開票 SOP 項目說明：買方＋開票公司＋案場");}
            }
        }
        let company_code=fields.iter().find(|f|f["key"]=="companyCode").and_then(|f|text(&f["value"]));
        let month_end=matches!(company_code.as_deref(),Some("049"|"050")) || matches!(company.as_deref(),Some("綠青"|"綠青能源"|"綠青能源股份有限公司"|"綠順"|"綠順科技"|"綠順科技股份有限公司"));
        invoice_sop=json!({"key":"tianneng_invoice","source":"天能綠電電費單開立發票SOP.docx",
          "receiptDateRule":if month_end{"applicationMonthEnd"}else{"mailPlusOneMonth"},
          "instructions":["本案只辦理開立發票；不需要付款對象、付款方式或付款申請。",
            "開立金額取再生能源電費單上的未稅電能費，不取含稅總額。",
            "申請附件：天能發電端電費單＋台電費用／轉供單清單；新案場另附購售電合約（不是地主租約）。",
            "兩份單據依同案場、同一期核對後合併，採申請表的開立發票歸檔名。附件清單需另核對，這段說明不代表已合併或備齊。",
            "開票後記錄申請單、發票開立日期與轉寄日期，保存發票電子檔，再由承辦確認寄給 GN_OD 群組。"],
          "receiptDateNote":if month_end{"SOP：綠青／綠順預計收款日為申請當月月底；已填日期保留。"}else{"依天能主單首次收信日加一個月，次月無同日則取月底；已填日期保留。"}});
    }
    let mut pending = vec![
        json!({"key":"workflowApproval","message":"這是資料準備草稿，不代表審核通過，不可據此自動送出 EasyFlow。"}),
        json!({"key":"ledgerPeriodConvention","message":"紀錄表計費迄日採原單計費日或本次抄表日待確認；兩個日期分別保留。"}),
        json!({"key":"applicationOptions","message":"申請人、部門、公司代碼、日期及選項依實際作業補齊；範例選項不套用所有單據。"}),
    ];
    if kind=="unconfirmed" { pending.push(json!({"key":"applicationType","message":"單別尚不能決定付款或開票，請先校對單別。"})); }
    if kind=="payment" && !reconciled { pending.push(json!({"key":"lineItems","message":"已取得的費用明細尚未與付款總額對平；可能含補收、調整或其他電費，不自動猜拆分。"})); }
    for f in &fields {
        if ["amount","customerNumber","siteCode","siteName","companyName","counterpartyName","counterpartyTaxId"].contains(&f["key"].as_str().unwrap_or("")) && f["value"].is_null() {
            pending.push(json!({"key":f["key"],"message":format!("{}缺少來源值",f["label"].as_str().unwrap_or(""))}));
        }
    }
    if attachments.as_array().is_none_or(|a| a.is_empty()) { pending.push(json!({"key":"sourceAttachment","message":"尚未取得來源附件，請補上原始單據。"})); }
    json!({"schemaVersion":"easyflow.application.v1","state":"draft","submissionAllowed":false,
        "billId":bill["id"],"reviewStatus":bill["reviewStatus"],"approvalState":bill["approvalState"],
        "sourceDocType":bill["docType"],"applicationPurpose":if companion {"payment"}else{"primary"},"applicationType":kind,"fields":fields,"lineItems":line_items,"paymentLineItems":payment_lines,"lineItemsReconciled":reconciled,"reconciliation":reconciliation,
        "attachments":attachments,"pending":pending,"invoiceSop":invoice_sop})
}

/// 卡 20261126-0214：只補還是空的 `applicationDate`／`expectedReceiptDate`，已有值（手填或草稿存過）的不覆蓋。
/// 呼叫端要在 `sourceRevision` 雜湊算完之後才叫這支——否則每天換日都會把既有草稿變成 stale。
pub fn fill_date_defaults(result: &mut Value, today: chrono::NaiveDate, expected_receipt_days: Option<i64>) {
    let today_str = today.format("%Y-%m-%d").to_string();
    let Some(fields) = result["fields"].as_array_mut() else { return };
    let mut application_date = None;
    for f in fields.iter_mut() {
        if f["key"]=="applicationDate" {
            if f["value"].is_null() {
                f["value"] = json!(today_str);
                f["status"] = json!("available");
                f["source"] = json!("今天（系統預設，台北時區）");
            }
            application_date = f["value"].as_str().map(String::from);
        }
    }
    let Some(application_date) = application_date else { return };
    if result["applicationType"] != "invoice" { return }
    if result["invoiceSop"]["receiptDateRule"]=="mailPlusOneMonth" {
        let manual=result["mailReceivedDate"].is_null();
        let received=result["mailReceivedDate"].as_str().or(result["invoiceIssueDate"].as_str())
            .and_then(|d|chrono::NaiveDate::parse_from_str(d,"%Y-%m-%d").ok());
        let receipt=received.and_then(|d|d.checked_add_months(chrono::Months::new(1)));
        for f in result["fields"].as_array_mut().into_iter().flatten() {
            if f["key"]!="expectedReceiptDate" || !f["value"].is_null(){continue}
            if let (Some(base),Some(date))=(received,receipt) {
                f["value"]=json!(date.to_string());
                f["status"]=json!("available");
                f["source"]=if manual{json!(format!("手動上傳，依主單產出日 {base} 加一個月預填"))}else{json!(format!("天能主單收信日 {base} 加一個月，次月無同日取月底"))};
            } else {
                f["source"]=json!("缺天能主單收信日期，請補預計收款日");
            }
        }
        return;
    }
    if result["invoiceSop"]["receiptDateRule"]=="applicationMonthEnd" {
        use chrono::Datelike;
        if let Ok(base)=chrono::NaiveDate::parse_from_str(&application_date,"%Y-%m-%d") {
            let (year,month)=if base.month()==12{(base.year()+1,1)}else{(base.year(),base.month()+1)};
            if let Some(last)=chrono::NaiveDate::from_ymd_opt(year,month,1).and_then(|d|d.pred_opt()) {
                if let Some(fields)=result["fields"].as_array_mut(){for f in fields {if f["key"]=="expectedReceiptDate" && f["value"].is_null(){f["value"]=json!(last.format("%Y-%m-%d").to_string());f["status"]=json!("available");f["source"]=json!("天能開票 SOP：綠青／綠順申請當月月底；非電費計費月份月底");}}}
            }
        }
        return;
    }
    let weekdays = expected_receipt_days.is_none() && result["sourceDocType"]=="renewableSurplus";
    let Some(days) = expected_receipt_days.or(if weekdays {Some(7)}else{None}) else { return };
    let Ok(base) = chrono::NaiveDate::parse_from_str(&application_date, "%Y-%m-%d") else { return };
    let mut date=base;
    if weekdays { use chrono::Datelike; let mut left=days; while left>0 {date+=chrono::Duration::days(1);if date.weekday().number_from_monday()<=5{left-=1;}} } else {date+=chrono::Duration::days(days);}
    let receipt = date.format("%Y-%m-%d").to_string();
    if let Some(fields) = result["fields"].as_array_mut() {
        for f in fields.iter_mut() {
            if f["key"]=="expectedReceiptDate" && f["value"].is_null() {
                f["value"] = json!(receipt);
                f["status"] = json!("available");
                f["source"] = json!(if weekdays {"依已提供台電開票作業範例：申請日起七個工作日預估（排除週末；特殊休假可修正）".to_string()} else {format!("申請日期 + {days} 天（station.data.easyflowDefaults.expectedReceiptDays）")});
            }
        }
    }
}

/// UTF-8 BOM for Excel. All cells quoted; untrusted text cannot become spreadsheet formulas.
pub fn electricity_ledger_csv(p: &Value) -> String {
    let get=|key:&str|p["fields"].as_array().and_then(|f|f.iter().find(|x|x["key"]==key)).and_then(|f|text(&f["value"])).unwrap_or_default();
    let headers=["公槽","申請人","日期","公司名稱","案場名稱","電表租費","開立發票金額(發電收入)-未稅","計費區間/下期抄表日","送財會日","發票開立送件日","付款申請單送件日","發票寄送日","紙本/Mail","已傳送","已讀取","白單收據","匯款日","平台單據ID","原單計費起日","原單計費迄日","本次抄表日","下期抄表日","對照說明"];
    let rental=Decimal::from_str(&get("meterRentalFee")).ok().map(|n|n.abs().normalize().to_string()).unwrap_or_default();
    // Date convention in the customer's combined H column is unresolved; do not silently substitute reading date.
    let values=vec![String::new(),get("applicant"),String::new(),get("companyName"),get("siteName"),rental,get("purchaseEnergyFee"),String::new(),String::new(),String::new(),String::new(),String::new(),String::new(),String::new(),String::new(),String::new(),String::new(),text(&p["billId"]).unwrap_or_default(),get("billingPeriodStart"),get("billingPeriodEnd"),get("currentReadingDate"),get("nextReadingDate"),"草稿：前17欄沿用紀錄表順序；收件／送件／付款日期不推測。合併期間欄規則待確認，原始日期另列。".into()];
    fn cell(s:&str)->String {let guarded=if s.trim_start().starts_with(['=','+','-','@']){format!("'{s}")}else{s.into()};format!("\"{}\"",guarded.replace('"',"\"\""))}
    format!("\u{feff}{}\r\n{}\r\n",headers.iter().map(|s|cell(s)).collect::<Vec<_>>().join(","),values.iter().map(|s|cell(s)).collect::<Vec<_>>().join(","))
}

pub fn application_csv(p: &Value) -> String {
    fn cell(s: &str) -> String {
        let guarded = if s.trim_start().starts_with(['=', '+', '-', '@']) { format!("'{s}") } else { s.into() };
        format!("\"{}\"",guarded.replace('"',"\"\""))
    }
    let mut out = "\u{feff}欄位鍵,欄位名稱,值,狀態,資料來源\r\n".to_string();
    if let Some(fields)=p["fields"].as_array() {
        for f in fields {
            let status = if f["status"]=="available" {"已取得（草稿）"} else {"待確認"};
            let row = [text(&f["key"]).unwrap_or_default(),text(&f["label"]).unwrap_or_default(),text(&f["value"]).unwrap_or_default(),status.into(),text(&f["source"]).unwrap_or_default()];
            out.push_str(&row.iter().map(|s| cell(s)).collect::<Vec<_>>().join(","));out.push_str("\r\n");
        }
    }
    for (key,label) in [("schemaVersion","格式版本"),("billId","平台單據 ID"),("applicationType","申請類型"),("state","資料狀態")] {
        let row=[key.to_string(),label.to_string(),text(&p[key]).unwrap_or_default(),"草稿，未送出".into(),"platform".into()];
        out.push_str(&row.iter().map(|s|cell(s)).collect::<Vec<_>>().join(","));out.push_str("\r\n");
    }
    for (section,label) in [("pending","待確認事項"),("attachments","來源附件清單"),("lineItems","原單費用明細"),("paymentLineItems","EF申請分項"),("reconciliation","明細對帳與整元差額")] {
        let row=[section.to_string(),label.to_string(),p[section].to_string(),"草稿，未送出".into(),"platform".into()];
        out.push_str(&row.iter().map(|s|cell(s)).collect::<Vec<_>>().join(","));out.push_str("\r\n");
    }
    out
}

#[cfg(test)] mod payment_eight_tests {
 use super::*;
 fn value(r:&Value,k:&str)->Value{r["fields"].as_array().unwrap().iter().find(|f|f["key"]==k).unwrap()["value"].clone()}
 #[test] fn inverter_groups_only_reconciled_charges_and_keeps_originals(){
 let b=json!({"docType":"consumptionDeviceRental","templateId":"high_voltage","detailFields":{"baseEnergyFee":514.2,"flowEnergyFee":2711.2,"powerFactorAdjustmentFee":-49.2,"meterReadingDiscount":-10,"meterRentalFee":1549,"electricityAdjustmentAmount":54.8,"taxBeforeAmount":4543,"businessTax":227,"payableTotal":4770,"serviceDepartment":"豐原分處"},"ocrRaw":{"record":{"fields":{"proxyAccount":{"status":"extracted","value":"00266035******"},"rentalInvoiceNumber":{"status":"not_applicable","value":null}}}}});
 let r=build_application(&b,&json!({"name":"八方夜市","companyName":"京承能源"}),&json!([]));
 assert_eq!(r["paymentLineItems"][0]["amount"],"3221");assert_eq!(r["paymentLineItems"][1]["amount"],"1549");assert_eq!(r["lineItems"].as_array().unwrap().len(),6);
 assert_eq!(value(&r,"summary"),"八方夜市逆變器使用電費、八方夜市電表租費");assert_eq!(value(&r,"paymentMethod"),"自動扣款");assert_eq!(value(&r,"voucherStatus"),"無，後補");assert_eq!(value(&r,"contractOption"),"無合約");assert_eq!(value(&r,"counterpartyName"),"台灣電力股份有限公司豐原分處");
 let mut bad=b.clone();bad["detailFields"]["payableTotal"]=json!(5000);assert!(build_application(&bad,&json!({}),&json!([]))["paymentLineItems"].as_array().unwrap().is_empty());
 }
 #[test] fn payment_note_and_real_invoice_are_used_without_fabricating_bbr(){
 let b=json!({"docType":"renewableNoSurplus","detailFields":{"meterRentalFee":-132,"payableTotal":-132},"ocrRaw":{"record":{"fields":{"paymentNote":{"status":"extracted","value":"表租132元請臨櫃繳納或匯款至本處"},"rentalInvoiceNumber":{"status":"extracted","value":"UJ28211985"}}}}});
 let r=build_application(&b,&json!({"name":"三爺"}),&json!([]));assert_eq!(value(&r,"paymentMethod"),"匯款（請附存摺影本）");assert_eq!(value(&r,"voucherStatus"),"有，電表租費發票UJ28211985");
 }
}

/// A surplus invoice can also need a separate expense application. Never include sale income.
pub fn has_companion_payment(p:&Value)->bool {
 p["sourceDocType"]=="renewableSurplus" && p["fields"].as_array().is_some_and(|fs|fs.iter().any(|f|["meterRentalFee","usageEnergyFee","latePaymentFee"].contains(&f["key"].as_str().unwrap_or("")) && amount(&f["value"]).and_then(|v|Decimal::from_str(&v).ok()).is_some_and(|v|v!=Decimal::ZERO)))
}
#[cfg(test)]mod companion_tests {use super::*;
 #[test]fn surplus_expenses_are_separate_from_revenue_and_net_receivable(){
 let mut b=json!({"docType":"renewableSurplus","detailFields":{"purchaseEnergyFee":10000,"businessTax":500,"payableTotal":9900,"meterRentalFee":-500,"usageEnergyFee":-100}});
 let invoice=build_application(&b,&json!({"name":"案場"}),&json!([{"id":1}]));assert!(has_companion_payment(&invoice));
 b["applicationPurpose"]=json!("payment");let p=build_application(&b,&json!({"name":"案場"}),&json!([{"id":1}]));
 let get=|k:&str|p["fields"].as_array().unwrap().iter().find(|f|f["key"]==k).unwrap()["value"].clone();
 assert_eq!(get("amount"),"600");assert_eq!(get("paymentMethod"),"自動扣款");assert_eq!(get("applicant"),"JVSS02");assert_eq!(p["lineItemsReconciled"],true);assert_eq!(p["paymentLineItems"].as_array().unwrap().len(),2);
 b["docType"]=json!("retailerSale");assert!(!has_companion_payment(&build_application(&b,&json!({}),&json!([]))));
 }
}
#[cfg(test)] mod company_code_master_tests {
 use super::*;
 #[test] fn company_code_from_master_fills_both_bill_forms_but_not_overrides(){
  let bill=json!({"docType":"renewableSurplus","detailFields":{"purchaseEnergyFee":100,"meterRentalFee":-5}});
  let station=json!({"name":"案場","companyName":"富迪能源","companyCode":"004"});
  for companion in [false,true] {
   let mut b=bill.clone();b["applicationPurpose"]=json!(if companion {"payment"} else {"invoice"});
   let p=build_application(&b,&station,&json!([]));
   assert_eq!(p["fields"].as_array().unwrap().iter().find(|f|f["key"]=="companyCode").unwrap()["value"],"004");
  }
  let mut s=station;s["easyflowDefaults"]=json!({"companyCode":"CUSTOM"});
  let p=build_application(&bill,&s,&json!([]));assert_eq!(p["fields"].as_array().unwrap().iter().find(|f|f["key"]=="companyCode").unwrap()["value"],"CUSTOM");
 }
}

#[test]
fn zero_payment_cannot_be_handed_off(){
 let p=json!({"applicationType":"payment","fields":[{"key":"amount","value":"0.00"}],"lineItemsReconciled":true});
 assert!(missing_handoff_fields(&p).iter().any(|k|k=="nonPositivePayment"));
}
