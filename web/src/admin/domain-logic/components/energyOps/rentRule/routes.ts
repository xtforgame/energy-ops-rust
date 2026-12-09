/**
 * 卡 20261209-1202：租金規則兩個真正頁面的網址，以及「回到來源列表的原位置」。
 * - 案場管理頁：#/energyStationConsole/:id/rent-rule（從案場內頁進）
 * - 交辦任務頁：#/energyStationConsole/:id/rent-rule/task?stage=1..3（從列表、建檔工作的「設定租金」進）
 * `from` 帶來源頁（含篩選參數），存完或取消都回那裡；沒有就回案場內頁。
 */
export const RENT_STAGES = 3;

const withFrom = (path: string, from?: string | null, extra: Record<string, string> = {}) => {
  const q = new URLSearchParams(extra);
  if (from) q.set('from', from);
  const s = q.toString();
  return s ? `${path}?${s}` : path;
};

export const rentRuleManageRoute = (stationId: number | string, from?: string | null) =>
  withFrom(`/energyStationConsole/${stationId}/rent-rule`, from);

export const rentRuleTaskRoute = (stationId: number | string, from?: string | null, stage?: number | 'review') =>
  withFrom(`/energyStationConsole/${stationId}/rent-rule/task`, from, stage ? { stage: String(stage) } : {});

/** 只接受站內 hash 路由（/ 開頭、不是 //），避免把 from 當成外部網址。 */
export function safeFrom(from: string | null | undefined, fallback: string): string {
  return from && from.startsWith('/') && !from.startsWith('//') ? from : fallback;
}

const KEY = 'eo.listScroll';
/** 離開列表前記下捲動位置（以列表網址為鍵，篩選不同就是不同位置）。 */
export function rememberListScroll(listUrl: string) {
  try { sessionStorage.setItem(KEY, JSON.stringify({ url: listUrl, y: window.scrollY })); } catch { /* 無痕模式等：不記也能用 */ }
}
/** 回到同一個列表網址時捲回原位，用過就清掉。 */
export function restoreListScroll(listUrl: string) {
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) ?? 'null');
    if (v?.url !== listUrl) return;
    sessionStorage.removeItem(KEY);
    requestAnimationFrame(() => window.scrollTo(0, v.y));
  } catch { /* ignore */ }
}
