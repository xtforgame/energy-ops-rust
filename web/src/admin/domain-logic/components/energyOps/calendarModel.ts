/**
 * 行事曆的純邏輯（卡 MPW84）：日期格、檢視範圍、前後期、同日多筆＋N、篩選與網址參數。
 *
 * 全部用 **UTC** 建日期、用 `YYYY-MM-DD` 字串比對——本地時區的 `new Date(y, m, d).toISOString()`
 * 在 UTC+8 會整格往前偏一天（見舊版 CalendarPage 的註解）。
 */

export type CalendarView = 'month' | 'week' | 'list';

export interface NextStep { key: string; label: string; done: boolean }

export interface FeedItem {
  id: string;
  eventId?: number;
  billId?: number;
  date: string;
  kind: string;
  title: string;
  status: string;
  /** 日期本身的性質：estimated 預估、trial 試算、planned 依設定推算、explicit 明訂（排定）、actual 實際。是否通知另看 formal。 */
  dateType: 'estimated' | 'trial' | 'planned' | 'explicit' | 'actual' | string;
  /** 正式事件的排定日（＝date）；實際發生日另列 occurredOn，不改排定日的性質。 */
  scheduledDate?: string | null;
  basis?: string;
  nextStep?: NextStep;
  stationId?: number | null;
  stationName?: string | null;
  companyId?: number | null;
  companyName?: string | null;
  landownerName?: string | null;
  occurredOn?: string | null;
  editable?: boolean;
  period?: string;
  source?: SourceRef;
  forecast?: { sampleCount: number; dayLow: number; dayHigh: number; confidence: string; dayMedian: number };
  /** true＝事件表裡的正式事件（照提醒規則發通知）；false＝只顯示、不寫表、不發通知（日期性質另看 dateType，不一定是推算）。 */
  formal?: boolean;
}

export interface PendingItem {
  kind: string; title: string; reason: string; nextStep?: NextStep;
  stationId?: number | null; stationName?: string | null; billId?: number; source?: SourceRef;
}

export interface Feed {
  from: string; to: string; today: string;
  items: FeedItem[];
  stats: { total: number; pending: number; overdue: number; done: number; estimated: number };
  pendingConfirm: PendingItem[];
  options: { companies: Array<{ id: number; name: string }>; stations: Array<{ id: number; name: string; companyId: number | null }> };
  maxRangeDays: number;
}

export interface Filters { companyId: string[]; stationId: string[]; kind: string[]; status: string[] }
export const EMPTY_FILTERS: Filters = { companyId: [], stationId: [], kind: [], status: [] };
const FILTER_KEYS: Array<keyof Filters> = ['companyId', 'stationId', 'kind', 'status'];

/** 每格最多直接顯示幾筆，其餘收成「＋N」。 */
export const MAX_PER_CELL = 3;
/** 後端一次最多查幾天（與 `MAX_RANGE_DAYS` 一致）；清單更長的範圍分段載入。 */
export const MAX_RANGE_DAYS = 400;

export const KIND_LABELS: Record<string, string> = {
  billForecast: '預估收單',
  billExpected: '25 日未收檢查',
  billReceived: '已收電費單',
  billPaymentDue: '繳費期限',
  billReceiptExpected: '天能預計收款',
  rentPaymentDue: '租金付款（已存）',
  rentPaymentPlanned: '租金付款日',
  rentVoucherDue: '憑證後補',
  rentCalculationReady: '租金待核對',
  contractExpiry: '合約到期',
  contractRenewal: '合約續約提醒',
  installmentDue: '保證金期數到期',
  manual: '手動事件',
};
export const kindLabel = (k: string) => KIND_LABELS[k] ?? k;

export const STATUS_LABELS: Record<string, string> = {
  pending: '待處理', overdue: '已逾期', missed: '已逾期', done: '已完成', cancelled: '已取消', estimated: '預估／試算',
};
export const statusLabel = (s: string) => STATUS_LABELS[s] ?? s;

export const DATE_TYPE_LABELS: Record<string, string> = { estimated: '預估', trial: '試算', planned: '推算', explicit: '明訂', actual: '實際' };
export const dateTypeLabel = (t: string) => DATE_TYPE_LABELS[t] ?? t;
/** 格內標題前綴：只有非確定的日期（預估、試算、推算）才加［］。 */
export const datePrefix = (t: string) => (t === 'estimated' || t === 'trial' || t === 'planned' ? `［${dateTypeLabel(t)}］` : '');
/** 是否通知：跟日期性質分開講。 */
export const notifyLabel = (it: { formal?: boolean }) => (it.formal ? '正式提醒（照提醒規則通知）' : '只顯示、不發通知');

const pad = (n: number) => String(n).padStart(2, '0');
export const toYmd = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
export const parseYmd = (s: string) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1));
};
export const addDays = (s: string, n: number) => {
  const d = parseYmd(s);
  d.setUTCDate(d.getUTCDate() + n);
  return toYmd(d);
};
export const isYmd = (s: string | null | undefined): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && toYmd(parseYmd(s)) === s;

/** 台灣日期的今天（UTC+8），不吃瀏覽器時區。 */
export const taiwanToday = (now: Date = new Date()) => toYmd(new Date(now.getTime() + 8 * 3600 * 1000));

export const monthStart = (s: string) => `${s.slice(0, 7)}-01`;
export const monthEnd = (s: string) => {
  const d = parseYmd(monthStart(s));
  return toYmd(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)));
};
/** 週一起始。 */
export const weekStart = (s: string) => {
  const d = parseYmd(s);
  return addDays(s, -((d.getUTCDay() + 6) % 7));
};
export const addMonths = (s: string, n: number) => {
  const d = parseYmd(s);
  const y = d.getUTCFullYear(); const m = d.getUTCMonth() + n;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return toYmd(new Date(Date.UTC(y, m, Math.min(d.getUTCDate(), last))));
};

/** 月曆格：從該月第一天所在週的週一，到最後一天所在週的週日（含前後月的日子）。 */
export function monthGrid(anchor: string): Array<{ date: string; inMonth: boolean }> {
  const start = weekStart(monthStart(anchor));
  const end = addDays(weekStart(monthEnd(anchor)), 6);
  const cells: Array<{ date: string; inMonth: boolean }> = [];
  for (let d = start; d <= end; d = addDays(d, 1)) cells.push({ date: d, inMonth: d.slice(0, 7) === anchor.slice(0, 7) });
  return cells;
}

export const weekDays = (anchor: string) => Array.from({ length: 7 }, (_, i) => addDays(weekStart(anchor), i));

/** 清單一段：從錨點那個月起三個月。 */
export const LIST_MONTHS = 3;

/**
 * 這個檢視要查哪一段日期（桌機月曆含前後月補格，週可跨月）。
 * 手機（narrow）月曆只列當月的日子，就只查當月 1 日～月底——統計與逐日清單是同一段日期，數字對得回可見事件。
 */
export function rangeFor(view: CalendarView, anchor: string, narrow = false): { from: string; to: string } {
  if (view === 'week') { const s = weekStart(anchor); return { from: s, to: addDays(s, 6) }; }
  if (view === 'month' && narrow) return { from: monthStart(anchor), to: monthEnd(anchor) };
  if (view === 'month') { const g = monthGrid(anchor); return { from: g[0].date, to: g[g.length - 1].date }; }
  const from = monthStart(anchor);
  return { from, to: monthEnd(addMonths(from, LIST_MONTHS - 1)) };
}

/** 上一期／下一期。 */
export function shiftAnchor(view: CalendarView, anchor: string, dir: -1 | 1): string {
  if (view === 'week') return addDays(anchor, 7 * dir);
  if (view === 'month') return monthStart(addMonths(monthStart(anchor), dir));
  return monthStart(addMonths(monthStart(anchor), LIST_MONTHS * dir));
}

export function periodTitle(view: CalendarView, anchor: string): string {
  const [y, m] = anchor.split('-').map(Number);
  if (view === 'month') return `${y} 年 ${m} 月`;
  if (view === 'week') {
    const s = weekStart(anchor); const e = addDays(s, 6);
    return `${s.replace(/-/g, '/')} – ${e.slice(0, 4) === s.slice(0, 4) ? e.slice(5).replace('-', '/') : e.replace(/-/g, '/')}`;
  }
  const r = rangeFor('list', anchor);
  return `${r.from.slice(0, 7).replace('-', '/')} – ${r.to.slice(0, 7).replace('-', '/')}`;
}

/** 超過 400 天的範圍切段（清單「再載入」用）。 */
export function chunkRange(from: string, to: string, maxDays = MAX_RANGE_DAYS): Array<{ from: string; to: string }> {
  const out: Array<{ from: string; to: string }> = [];
  let s = from;
  while (s <= to) {
    const e = addDays(s, maxDays) < to ? addDays(s, maxDays) : to;
    out.push({ from: s, to: e });
    s = addDays(e, 1);
  }
  return out;
}

const KIND_ORDER = ['billPaymentDue', 'rentPaymentDue', 'rentPaymentPlanned', 'billExpected', 'billReceived', 'billReceiptExpected', 'billForecast'];
const rank = (it: FeedItem) => {
  const s = it.status === 'overdue' || it.status === 'missed' ? 0 : it.status === 'pending' ? 1 : it.status === 'estimated' ? 2 : 3;
  const k = KIND_ORDER.indexOf(it.kind);
  return s * 100 + (k < 0 ? 50 : k);
};

/** 依日期分組；同日依「逾期 → 待處理 → 預估 → 完成」排序。 */
export function groupByDate(items: FeedItem[]): Record<string, FeedItem[]> {
  const m: Record<string, FeedItem[]> = {};
  items.forEach((it) => { (m[it.date] = m[it.date] || []).push(it); });
  Object.values(m).forEach((arr) => arr.sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id, undefined, { numeric: true })));
  return m;
}

/** 一格要顯示哪幾筆、還藏了幾筆（剛好 max+1 筆時直接全顯示，不出「＋1」）。 */
export function cellSlice<T>(items: T[], max = MAX_PER_CELL): { shown: T[]; more: number } {
  if (items.length <= max + 1) return { shown: items, more: 0 };
  return { shown: items.slice(0, max), more: items.length - max };
}

export function filtersFromParams(p: URLSearchParams): Filters {
  const f: Filters = { companyId: [], stationId: [], kind: [], status: [] };
  FILTER_KEYS.forEach((k) => { const v = p.get(k); f[k] = v ? v.split(',').filter(Boolean) : []; });
  return f;
}

/** 把檢視、錨點與篩選寫回網址參數（換月／換週篩選仍保留）。 */
export function toParams(view: CalendarView, anchor: string, f: Filters): Record<string, string> {
  const out: Record<string, string> = { view, date: anchor };
  FILTER_KEYS.forEach((k) => { if (f[k].length) out[k] = f[k].join(','); });
  return out;
}

export const hasFilters = (f: Filters) => FILTER_KEYS.some((k) => f[k].length > 0);

/** 給後端的查詢參數。 */
export function feedQuery(range: { from: string; to: string }, f: Filters): Record<string, string> {
  const q: Record<string, string> = { from: range.from, to: range.to };
  FILTER_KEYS.forEach((k) => { if (f[k].length) q[k] = f[k].join(','); });
  return q;
}

/** 由舊網址（`?month=YYYY-MM&view=list`，通知頁跳過來）或新網址取初始檢視與錨點。 */
export function initialState(p: URLSearchParams, today: string): { view: CalendarView; anchor: string } {
  const v = p.get('view');
  const view: CalendarView = v === 'week' || v === 'list' ? v : 'month';
  const date = p.get('date');
  const month = p.get('month');
  const anchor = isYmd(date) ? date : (month && /^\d{4}-\d{2}$/.test(month) ? `${month}-01` : today);
  return { view, anchor };
}

/** 來源（後端只回資源與 id；要跳去哪由前端決定）。 */
export type SourceRef = { type: string; id: number; landownerId?: number | null } | null;

/** 事件的來源入口：落在最相關的頁面（合約→受款對象合約頁籤並標示該合約；案場電費／租金→對應頁籤）。 */
export function sourceHref(it: { source?: SourceRef }): string | null {
  const s = it.source;
  if (!s) return null;
  switch (s.type) {
    case 'energyBill': return `#/energyBillConsole/${s.id}/show`;
    case 'energyStation': return `#/energyStationConsole/${s.id}/show`;
    case 'energyStationBill': return `#/energyStationConsole/${s.id}/show?tab=bill`;
    case 'energyStationRent': return `#/energyStationConsole/${s.id}/show?tab=rent`;
    case 'energyLandowner': return `#/energyLandowners/${s.id}`;
    case 'energyContract': return s.landownerId ? `#/energyLandowners/${s.landownerId}?tab=contracts&contract=${s.id}` : '#/energyContractConsole';
    default: return null;
  }
}

const SOURCE_LABELS: Record<string, string> = {
  energyBill: '開啟原單',
  energyStation: '開啟案場處理',
  energyStationBill: '開啟案場電費',
  energyStationRent: '開啟租金申請',
  energyLandowner: '開啟受款對象',
  energyContract: '開啟合約',
};
export const sourceLabel = (it: { source?: SourceRef }) => (it.source ? SOURCE_LABELS[it.source.type] ?? '' : '');
