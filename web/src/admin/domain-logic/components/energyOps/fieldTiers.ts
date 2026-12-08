/**
 * 欄位分級準則（2026-12-08 前端欄位分級卡）：
 *  ① 工作結果放首屏；② 待補集中、可定位；③ 已帶入用文字＋來源，整組「修改本次」才出現輸入框；
 *  ④ 長期設定（案場預設）另走入口；⑤ 唯讀用摘要，不出現禁用輸入框。
 * 這支只放純函式：來源分類、值狀態文字、只送差異。畫面在 FieldTierViews.tsx。
 */

/** 值從哪裡來。決定旁邊的來源標籤，也決定「改哪裡」：本次修改改草稿，案場預設改案場設定。 */
export type SourceKind = 'bill' | 'station' | 'stationDefault' | 'rule' | 'system' | 'draft' | 'pinned';

export const sourceLabels: Record<SourceKind, string> = {
  bill: '原單',
  station: '案場主檔',
  stationDefault: '案場預設',
  rule: '系統規則',
  system: '系統預設',
  draft: '本次修改',
  /** 草稿裡存了與預設相同的值：目前一樣，但已固定在本期，之後不跟隨預設變動；清空即恢復跟隨。 */
  pinned: '同預設值（本期已存）',
};

/** 電費 EF 申請：後端每欄回一段 source 文字（easyflow.rs build_application），依前綴分類。 */
export function classifyBillSource(source: string | null | undefined): SourceKind {
  const s = (source ?? '').trim();
  if (s.includes('本期草稿已存同值')) return 'pinned';
  if (s.includes('承辦人填寫')) return 'draft';
  if (s.includes('easyflowDefaults')) return 'stationDefault';
  if (/^今天|工作日|^申請日期 \+/.test(s)) return 'system';
  if (/^(abs\()?bill\./.test(s) || /^原單/.test(s)) return 'bill';
  if (/^station\./.test(s)) return 'station';
  return 'rule';
}

/** 租金申請：後端 fieldSources（rent_cases.rs apply）。舊後端沒有這欄時回 undefined，畫面就不標來源。 */
export function classifyRentSource(source: string | null | undefined): SourceKind | undefined {
  if (source?.endsWith('Saved')) return 'pinned';
  switch (source) {
    case 'draft': return 'draft';
    case 'stationDefault': return 'stationDefault';
    case 'system': return 'rule';
    case 'confirmedActor': return 'rule';
    case 'today': return 'system';
    default: return undefined;
  }
}

/**
 * 值的狀態。「缺值」不等於 0：
 *  missing＝交接必填但沒有；notProvided＝非必填且沒有；notApplicable＝這筆不適用；
 *  zero＝有值且為 0（已確認為零）；uncertain＝有值但來源有疑義；filled＝一般有值。
 */
export type ValueState = 'filled' | 'missing' | 'notProvided' | 'notApplicable' | 'zero' | 'uncertain';

const blank = (v: unknown) => v == null || (typeof v === 'string' && v.trim() === '');

export function valueState(value: string | null | undefined, opts: { required?: boolean; notApplicable?: boolean; uncertain?: boolean; numeric?: boolean } = {}): ValueState {
  if (opts.notApplicable) return 'notApplicable';
  if (blank(value)) return opts.required ? 'missing' : 'notProvided';
  if (opts.uncertain) return 'uncertain';
  if (opts.numeric && Number(String(value).replace(/,/g, '')) === 0) return 'zero';
  return 'filled';
}

export const stateLabels: Record<Exclude<ValueState, 'filled'>, string> = {
  missing: '待補',
  notProvided: '未提供',
  notApplicable: '不適用',
  zero: '已確認為 0',
  uncertain: '待確認',
};

/** 畫面上要顯示的文字：有值顯示值，沒值顯示狀態文字（不顯示空白，也不顯示 0）。 */
export function displayText(value: string | null | undefined, state: ValueState): string {
  if (state === 'missing' || state === 'notProvided' || state === 'notApplicable') return stateLabels[state];
  return String(value ?? '');
}

/** 金額顯示：千分位，保留原小數；不是數字就原樣回傳。 */
export function money(value: string | number | null | undefined): string {
  if (value == null || value === '') return '';
  const s = String(value).replace(/,/g, '');
  if (!/^-?\d+(\.\d+)?$/.test(s)) return String(value);
  const [i, d] = s.split('.');
  const sign = i.startsWith('-') ? '-' : '';
  const int = (sign ? i.slice(1) : i).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${sign}${int}${d ? '.' + d : ''}`;
}

/**
 * 只送有改的欄：原值與現值（去頭尾空白）不同才列入。清空回傳空字串，由呼叫端決定要送 '' 或 null。
 * 這樣存草稿不會把案場預設、系統規則帶入的值「凍結」成本次修改。
 */
export function changedValues(original: Record<string, string | null | undefined>, current: Record<string, string | null | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of Object.keys(current)) {
    const before = (original[key] ?? '').trim();
    const after = (current[key] ?? '').trim();
    if (before !== after) out[key] = after;
  }
  return out;
}
