/**
 * 新增案場的電號規則（12/16 方案 A）：**一律必填、不可重複**。
 *
 * 無正式台電電號的特殊案場，也要由使用者自訂一個不重複的英數代號（例 `NO-METER-01`）；
 * 不再有「來源文件沒有電號」的例外開關。判重複用後端同一套正規化：
 * 只留 ASCII 英數、轉大寫（`no-meter-01` 與 `NO-METER-01` 是同一個）。
 */
export const METER_HELPER = '請填不重複英數電號（可含連字號）；無正式電號之特殊案場請自訂唯一英數代號（例：NO-METER-01）。';
export const METER_INVALID = '請輸入含英數字元的有效電號或唯一代號（例如 NO-METER-01）';
export const METER_DUPLICATE = '這個電號（或自訂代號）已登記於現有案場，請搜尋原案場，或改用其他不重複的代號。';

/** 與後端 `normalize_customer_number` 同義：去掉非 ASCII 英數，轉大寫；空就回空字串。 */
export const normalizeMeter = (raw: string | null | undefined): string => (raw ?? '').replace(/[^a-z0-9]/gi, '').toUpperCase();

/** 送出前檢查：空白、純符號、純中文都不算有效電號。 */
export const meterError = (raw: string | null | undefined): string | null => (normalizeMeter(raw) ? null : METER_INVALID);
