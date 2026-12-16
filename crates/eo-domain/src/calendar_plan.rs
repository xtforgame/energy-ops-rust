//! 行事曆的純邏輯（卡 MPW84）：預估收單日、收件後下一步。不碰 IO。
//!
//! 預估收單只拿「有效附件的首次收信日」當樣本（上傳日不算），只在行事曆顯示：
//! 不寫事件表、不發通知、不轉逾期。B03 的 25 日檢查照舊是另一個獨立事件。

use chrono::{Datelike, Months, NaiveDate};
use serde_json::{json, Value};

/// 最多取最近幾期當樣本。
pub const MAX_SAMPLES: usize = 12;
/// 至少幾期才用中位數推估；少於這個數走「上期同日順延」低信心。
pub const MIN_STABLE_SAMPLES: usize = 3;
/// 到件相對期末最多晚幾個月仍算可對期（再晚多半是補寄、對錯期）。
pub const MAX_OFFSET_MONTHS: i32 = 3;

/// 一期樣本：計費期末與該期有效附件的首次收信日。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Sample {
    pub period_end: NaiveDate,
    pub received: NaiveDate,
}

/// 推估結果。
#[derive(Debug, Clone, PartialEq)]
pub enum Outcome {
    /// 有預估日。
    Forecast(Forecast),
    /// 樣本夠，但到件月份分布不穩（不到 2/3 落在同一個月差）——不出預估。
    Unstable { sample_count: usize },
    /// 沒有可對期的歷史。
    NoHistory,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Forecast {
    pub date: NaiveDate,
    /// `normal`（3 期以上中位數）或 `low`（1～2 期同日順延）。
    pub confidence: &'static str,
    pub sample_count: usize,
    /// 到件相對期末的月份差（1＝次月）。
    pub month_offset: i32,
    /// 日號中位數（可能是 .5）。
    pub day_median: f64,
    pub day_low: u32,
    pub day_high: u32,
    /// 給人看的依據。
    pub basis: String,
}

impl Forecast {
    pub fn to_json(&self) -> Value {
        json!({
            "date": self.date.to_string(), "confidence": self.confidence, "sampleCount": self.sample_count,
            "monthOffset": self.month_offset, "dayMedian": self.day_median, "dayLow": self.day_low, "dayHigh": self.day_high,
            "basis": self.basis,
        })
    }
}

fn month_index(d: NaiveDate) -> i32 {
    d.year() * 12 + d.month0() as i32
}

fn last_day(year: i32, month: u32) -> u32 {
    let first = NaiveDate::from_ymd_opt(year, month, 1).unwrap();
    first.checked_add_months(Months::new(1)).unwrap().pred_opt().unwrap().day()
}

/// 某年月的第 `day` 日，超過月底就截到月底。
pub fn clamp_day(year: i32, month: u32, day: u32) -> NaiveDate {
    NaiveDate::from_ymd_opt(year, month, day.min(last_day(year, month)).max(1)).unwrap()
}

/// 期末往後推 `months` 個月；原本是月底就保持月底（2/28 → 3/31）。
pub fn add_period(end: NaiveDate, months: u32) -> Option<NaiveDate> {
    let shifted = end.checked_add_months(Months::new(months))?;
    if end.succ_opt()?.month() != end.month() {
        let (y, m) = (shifted.year(), shifted.month());
        return Some(clamp_day(y, m, 31));
    }
    Some(shifted)
}

/// 從月索引（year*12+month0）與日號組日期（月底截短）。
fn from_month_index(idx: i32, day: u32) -> NaiveDate {
    clamp_day(idx.div_euclid(12), idx.rem_euclid(12) as u32 + 1, day)
}

/// 整理樣本：同一期只留最早收信日、去掉收信早於期末或晚超過 3 個月的，依期末排序取最近 12 期。
pub fn usable_samples(samples: &[Sample]) -> Vec<Sample> {
    let mut by_period: std::collections::BTreeMap<NaiveDate, NaiveDate> = std::collections::BTreeMap::new();
    for s in samples {
        let off = month_index(s.received) - month_index(s.period_end);
        if s.received < s.period_end || off > MAX_OFFSET_MONTHS {
            continue;
        }
        by_period.entry(s.period_end).and_modify(|d| *d = (*d).min(s.received)).or_insert(s.received);
    }
    let all: Vec<Sample> = by_period.into_iter().map(|(period_end, received)| Sample { period_end, received }).collect();
    let skip = all.len().saturating_sub(MAX_SAMPLES);
    all[skip..].to_vec()
}

/// 推估 `target_period_end` 那一期的到件日。
pub fn forecast(samples: &[Sample], target_period_end: NaiveDate) -> Outcome {
    let s = usable_samples(samples);
    let n = s.len();
    if n == 0 {
        return Outcome::NoHistory;
    }
    if n < MIN_STABLE_SAMPLES {
        // 1～2 期：上期同日順延（期數差 × 週期），月底截短；低信心。
        let last = s[n - 1];
        let months = month_index(target_period_end) - month_index(last.period_end);
        if months <= 0 {
            return Outcome::NoHistory;
        }
        let idx = month_index(last.received) + months;
        let date = from_month_index(idx, last.received.day());
        let off = month_index(last.received) - month_index(last.period_end);
        let d = last.received.day();
        return Outcome::Forecast(Forecast {
            date,
            confidence: "low",
            sample_count: n,
            month_offset: off,
            day_median: d as f64,
            day_low: s.iter().map(|x| x.received.day()).min().unwrap(),
            day_high: s.iter().map(|x| x.received.day()).max().unwrap(),
            basis: format!("只有 {n} 期歷史，依上期 {} 到件同日順延，低信心", last.received),
        });
    }
    // 月份差眾數，至少 2/3 樣本一致才算穩定。
    let mut counts: std::collections::BTreeMap<i32, usize> = std::collections::BTreeMap::new();
    for x in &s {
        *counts.entry(month_index(x.received) - month_index(x.period_end)).or_default() += 1;
    }
    let (&offset, &hits) = counts.iter().max_by_key(|(k, v)| (**v, -**k)).unwrap();
    if hits * 3 < n * 2 {
        return Outcome::Unstable { sample_count: n };
    }
    let mut days: Vec<u32> = s
        .iter()
        .filter(|x| month_index(x.received) - month_index(x.period_end) == offset)
        .map(|x| x.received.day())
        .collect();
    days.sort_unstable();
    let m = days.len();
    let median = if m % 2 == 1 { days[m / 2] as f64 } else { (days[m / 2 - 1] + days[m / 2]) as f64 / 2.0 };
    let rounded = median.round() as u32; // 24.5 → 25（.5 進位）
    let date = from_month_index(month_index(target_period_end) + offset, rounded);
    let (lo, hi) = (days[0], days[m - 1]);
    let month_word = match offset {
        0 => "當月".to_string(),
        1 => "次月".to_string(),
        k => format!("期末後第 {k} 個月"),
    };
    let approx = if median.fract() != 0.0 {
        format!("約 {}～{} 日（中位 {median} 日取整為 {rounded} 日）", median.floor(), median.ceil())
    } else {
        format!("約 {rounded} 日")
    };
    Outcome::Forecast(Forecast {
        date,
        confidence: "normal",
        sample_count: n,
        month_offset: offset,
        day_median: median,
        day_low: lo,
        day_high: hi,
        basis: format!("最近 {n} 期首次收信日：{month_word}{approx}，歷史 {lo}～{hi} 日"),
    })
}

/// 收件後走到哪一步的輸入（全部是既有欄位的事實，不推定）。
#[derive(Debug, Clone, Default)]
pub struct BillStage<'a> {
    pub review_status: &'a str,
    pub approval_state: &'a str,
    /// 有效單別（`renewableSurplus`、`retailerSale` 等）。
    pub doc_type: &'a str,
    /// 已登錄的發票（附件）登錄日。
    pub invoice_on: Option<NaiveDate>,
    /// 最近一筆 EF 交接任務狀態。
    pub ef_state: Option<&'a str>,
    /// 單上明確寫自動扣款（有證據才算）。
    pub auto_debit: bool,
    /// 單上有付款條碼／明確匯款資訊。
    pub transfer: bool,
}

/// 這個單別是「我們開票向對方收錢」的嗎。
pub fn is_invoice_doc(doc_type: &str) -> bool {
    matches!(doc_type, "renewableSurplus" | "retailerSale" | "electricityBill")
}

/// 這個單別是「我們付錢」的嗎。
pub fn is_payment_doc(doc_type: &str) -> bool {
    matches!(doc_type, "renewableNoSurplus" | "consumptionDevice" | "consumptionDeviceRental" | "consumptionBill")
}

/// 收件後下一步：`{key, label, done}`。已完成的 `done=true`，畫面不再催。
pub fn next_step(s: &BillStage) -> Value {
    let step = |key: &str, label: String, done: bool| json!({ "key": key, "label": label, "done": done });
    match s.review_status {
        "pendingMatch" => return step("match", "指認案場（陌生電號）".into(), false),
        "pendingContract" => return step("contract", "補生效合約後才能往下".into(), false),
        _ => {}
    }
    if s.review_status != "reviewed" {
        return step("review", "校對電費單欄位".into(), false);
    }
    if s.approval_state != "approved" {
        return step("approve", "平台資料審核".into(), false);
    }
    let ef_done = matches!(s.ef_state, Some("submitted" | "closed"));
    if is_invoice_doc(s.doc_type) {
        if let Some(d) = s.invoice_on {
            return step("invoiced", format!("已開票（發票登錄 {d}）"), true);
        }
        if ef_done {
            return step("invoiceFile", "EF 開票申請已送出，待登錄發票".into(), false);
        }
        return step("invoice", "符合開票條件：建立 EF 開票申請".into(), false);
    }
    if is_payment_doc(s.doc_type) {
        if ef_done {
            return step("paid", "EF 付款申請已送出".into(), true);
        }
        let how = if s.auto_debit { "核對自動扣款" } else if s.transfer { "匯款（付款條碼）" } else { "匯款或核對自扣" };
        return step("pay", format!("付款申請：{how}"), false);
    }
    step("classify", "校對單別（付款或開票未定）".into(), false)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(s: &str) -> NaiveDate {
        NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap()
    }

    /// Q-50 範例：最近十二期次月日號 25、23、23、26、23、28、26、25、24、27、18、21。
    fn q50() -> Vec<Sample> {
        let days = [25, 23, 23, 26, 23, 28, 26, 25, 24, 27, 18, 21];
        // 2025-11 ～ 2026-10 月結，次月到件。
        (0..12)
            .map(|i| {
                let end = add_period(d("2025-11-30"), i).unwrap();
                let recv_month = end.checked_add_months(Months::new(1)).unwrap();
                Sample { period_end: end, received: clamp_day(recv_month.year(), recv_month.month(), days[i as usize]) }
            })
            .collect()
    }

    #[test]
    fn calendar_plan_q50_median_rounds_up_to_25_with_range_18_28() {
        let Outcome::Forecast(f) = forecast(&q50(), d("2026-11-30")) else { panic!("要有預估") };
        assert_eq!(f.date, d("2026-12-25"));
        assert_eq!(f.confidence, "normal");
        assert_eq!(f.sample_count, 12);
        assert_eq!(f.month_offset, 1);
        assert_eq!(f.day_median, 24.5);
        assert_eq!((f.day_low, f.day_high), (18, 28));
        assert!(f.basis.contains("次月約 24～25 日"), "{}", f.basis);
        assert!(f.basis.contains("取整為 25 日"), "{}", f.basis);
        assert!(f.basis.contains("18～28"), "{}", f.basis);
    }
}
