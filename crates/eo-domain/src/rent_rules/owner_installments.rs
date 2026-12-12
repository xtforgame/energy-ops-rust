use super::*;
use std::collections::BTreeSet;

// Payment month and electricity billing period need not be the same.
// A schedule must account for the entire annual amount, including the final balance.
pub(super) fn installment_lines(v:&Value,month:u32)->Result<Vec<Value>,String>{
    if v["calculationType"]!="fixed" || v["fixedUnit"]!="year" || v["taxMode"]!="included" ||
       v["cycleMonths"]!=1 || v["groupAllocationMissing"]==true {
        return Err("分戶付款須有確定的內含年額及按月付款清單".into())
    }
    let mut total=0i64;
    let mut seen=BTreeSet::new();
    let mut due=Vec::new();
    for owner in v["ownerInstallments"].as_array().ok_or("缺少地主付款明細")? {
        let name=owner["name"].as_str().map(str::trim).filter(|s|!s.is_empty()).ok_or("缺少地主姓名")?;
        if !seen.insert(name) {return Err("地主付款明細重複".into())}
        let entries=owner["amounts"].as_array().filter(|a|a.len()==12).ok_or("每位地主須列全年十二個月")?;
        let annual=entries.iter().try_fold(0i64,|a,x|x.as_i64().filter(|n|*n>=0).and_then(|n|a.checked_add(n))).ok_or("分期金額不正確")?;
        if annual<=0 || owner["annual"]!=annual {return Err("地主分期合計與年額不符".into())}
        total=total.checked_add(annual).ok_or("租金合計超界")?;
        let n=entries[(month-1) as usize].as_i64().unwrap();
        if n>0 {due.push(json!({"payee":name,"amount":n,"annual":annual,"source":owner["source"]}));}
    }
    if total<=0 || number(&v["fixedAmount"])!=Some(rust_decimal::Decimal::from(total)){return Err("分戶年額合計與整組年額不符".into())}
    Ok(due)
}

pub(super) fn preview_due(v:&Value,day:&str,bills:&[Value])->Value{
    let Ok((a,b))=cycle(v,day) else{return pending("缺少付款月份")};
    if a.day()!=1 || a.month()!=b.month() || b.succ_opt().is_none_or(|x|x.day()!=1){return pending("分戶付款須以完整曆月計算")}
    let due=match installment_lines(v,a.month()){Ok(d)=>d,Err(e)=>return pending(&e)};
    if due.is_empty(){return pending("本月無到期租金")}
    let mut mapped=v.clone();
    mapped.as_object_mut().unwrap().remove("ownerInstallments");
    mapped["fixedUnit"]=json!("cycle");
    mapped["fixedAmount"]=json!(due.iter().map(|x|x["amount"].as_i64().unwrap()).sum::<i64>());
    mapped["payee"]=json!(due.iter().map(|x|x["payee"].as_str().unwrap()).collect::<Vec<_>>().join("、"));
    let mut item=preview_inner(&mapped,day,bills);
    item["periodStart"]=json!(a.to_string());item["periodEnd"]=json!(b.to_string());
    item["formulaSummary"]=json!(format!("{}月到期租金：{}",a.month(),due.iter().map(|x|format!("{} {}元",x["payee"].as_str().unwrap(),x["amount"])).collect::<Vec<_>>().join("、")));
    item["ownerInstallmentsDue"]=json!(due);
    item["annualRentReference"]=v["fixedAmount"].clone();
    item["amountScope"]=json!("dueOwnersOnly");
    item
}
