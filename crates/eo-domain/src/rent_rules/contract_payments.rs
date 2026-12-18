use super::*;
use rust_decimal::{Decimal, RoundingStrategy::MidpointAwayFromZero};

pub(super) fn fixed(v:&Value,day:&str)->Result<Value,String>{
    let (a,b)=cycle(v,day)?;
    if v["sourceConflicts"].as_array().is_some_and(|rows|!rows.is_empty()){
        return Err("分期原件有衝突，請先核對".into())
    }
    if date(&v["validFrom"]).is_ok_and(|d|a<d)||date(&v["validTo"]).is_ok_and(|d|b>d){
        return Err("不足整期須另核實際在租日數".into())
    }
    let annual=number(&v["fixedAmount"]).ok_or("缺年租")?;
    if v["fixedUnit"]!="year"||v["taxMode"]!="included"||a.day()!=1||a.year()!=b.year(){
        return Err("年額、稅基或期間不符".into())
    }
    let mut rows=vec![];
    let (due,summary)=match v["periodAllocationMethod"].as_str(){
        Some("calendarHalfDays") if v["cycleMonths"]==6 && matches!(a.month(),1|7)=>{
            let days=(b-a).num_days()+1;
            let year=if a.leap_year(){366}else{365};
            if days!=if a.month()==1 {year-184}else{184}{return Err("不足半年，須按實際日數除365另核".into())}
            let due=(annual*Decimal::from(days)/Decimal::from(year)).round_dp_with_strategy(0,MidpointAwayFromZero);
            (due,format!("含稅年租 {annual} × {days} / {year} 天，取整至元"))
        }
        Some("ownerQuarterBalance") if v["cycleMonths"]==3 && matches!(a.month(),1|4|7|10) && b.month()==a.month()+2 && b.succ_opt().is_some_and(|d|d.day()==1)=>{
            let mut total=Decimal::ZERO;
            let mut due=Decimal::ZERO;
            let mut names=std::collections::BTreeSet::new();
            for owner in v["quarterOwners"].as_array().ok_or("缺分戶資料")?{
                let name=owner["name"].as_str().ok_or("缺收款人")?;
                let rent=number(&owner["annual"]).ok_or("缺分戶年額")?;
                let regular=number(&owner["regular"]).ok_or("缺分戶季額")?;
                let last=rent-regular*Decimal::from(3);
                if name.is_empty()||!names.insert(name)||last<Decimal::ZERO||!rent.fract().is_zero()||!regular.fract().is_zero(){
                    return Err("請核對分戶姓名及金額".into())
                }
                let value=if a.month()==10{last}else{regular};
                total+=rent;due+=value;
                rows.push(json!({"payee":name,"amount":i64::try_from(value).map_err(|_|"分戶金額不正確")?}));
            }
            if total!=annual||names.is_empty()||names!=v["payee"].as_str().unwrap_or("").split('、').collect(){
                return Err("地主或分戶年額未與租約核平".into())
            }
            (due,format!("第{}季請款，第四季按各戶全年租金減前三季；扣繳另列",a.month()/3+1))
        }
        _=>return Err("分期條件或期間不符".into())
    };
    let mut mapped=v.clone();
    mapped.as_object_mut().unwrap().remove("periodAllocationMethod");
    mapped["fixedUnit"]=json!("cycle");mapped["fixedAmount"]=amount(Some(due));
    let mut result=preview_inner(&mapped,day,&[]);
    result["knownInputs"]=v.clone();result["formulaSummary"]=json!(summary);
    result["periodStart"]=json!(a);result["periodEnd"]=json!(b);
    result["annualRentReference"]=amount(Some(annual));
    if !rows.is_empty(){
        let detail = rows.iter().map(|r|format!("{} {}元",r["payee"].as_str().unwrap_or(""),r["amount"])).collect::<Vec<_>>().join("、");
        result["formulaSummary"]=json!(format!("{}，{}",summary,detail));
        result["ownerInstallmentsDue"]=json!(rows);
    }
    Ok(result)
}

pub(super) fn rate_sources(v:&Value,bills:&[Value])->Vec<Value>{
    bills.iter().map(|b|{
        let mut row=b.clone();
        let rate=if b["docType"]=="retailerSale"{"transfer"}else{"taipower"};
        let kwh=if rate=="taipower"&&b.get("purchaseKwh").is_some(){&b["purchaseKwh"]}else{&b["kwh"]};
        row["kwh"]=kwh.clone();
        row["purchaseEnergyFee"]=amount(number(kwh).zip(number(&v["saleRates"][rate])).and_then(|(k,r)|k.checked_mul(r)));
        row
    }).collect()
}
