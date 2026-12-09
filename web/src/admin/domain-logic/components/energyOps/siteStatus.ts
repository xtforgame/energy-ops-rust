import type { Lane, SiteAction, SiteReadiness } from './SiteLanes';
import { OWNER_LABEL, turnText } from './SiteLanes';

/**
 * 卡 20261209-1202：列表的「極短狀態」。後端兩條線（station-readiness）已經判定好，這裡只把它轉成
 * 2～7 個字的短字，完整一句放在 `full`（提示與案場內頁用）。
 *
 * 原則：短字只說「現在是什麼狀況」，不說成還沒發生的事。
 * - 固定型規則確認後是「可排期」（週期結束才會產生租金待核對），不寫成「已排期」。
 * - 比例型規則確認後是「等帳單」（要本期電費單才能試算）。
 * - 電費能不能送審看收單（collect）；付款交接缺的欄位寫在完整說明，不擠進短字。
 */
export type Tone = 'ok' | 'wait' | 'todo' | 'muted';
export interface ShortStatus { text: string; full: string; tone: Tone }

const done = (s: string) => s.replace(/。$/, '');

export function rentShort(lane: Lane, ctx?: Record<string, any>): ShortStatus {
  // 狀態說明已經以旗標名稱開頭時（例如「受款人待核實：…」）只補細節，不重複同一句。
  const full = [lane.text, ...lane.flags.map((f) => (lane.text.startsWith(f.label) ? f.detail ?? '' : f.detail ? `${f.label}：${f.detail}` : f.label))].filter(Boolean).join(' ');
  const task = lane.next.task;
  switch (lane.state) {
    case 'notApplicable': return { text: '不付租金', full, tone: 'muted' };
    case 'off': return { text: '已停用', full, tone: 'muted' };
    case 'ready': return { text: '可排期', full, tone: 'ok' };
    case 'waitBill': return { text: '等帳單', full, tone: 'wait' };
    case 'waitOthers':
      if (task === 'allocation') return { text: '等分配比例', full, tone: 'wait' };
      if (lane.flags.some((f) => f.key === 'payeeUnverified')) return { text: '等資產管理核實', full, tone: 'wait' };
      return { text: `等${OWNER_LABEL[lane.next.owner]}`, full, tone: 'wait' };
    case 'todo':
      if (task === 'rentRule') return ctx?.ruleStatus === 'pending' || ctx?.ruleId ? { text: '規則草稿', full, tone: 'todo' } : { text: '缺規則', full, tone: 'todo' };
      if (task === 'landowner') return { text: '缺地主', full, tone: 'todo' };
      if (task === 'contract') return lane.text.includes('到期') ? { text: '合約到期', full, tone: 'todo' } : { text: '缺合約', full, tone: 'todo' };
      return { text: done(lane.label), full, tone: 'todo' };
    default: return { text: done(lane.label), full, tone: 'muted' };
  }
}

export function billShort(lane: Lane): ShortStatus {
  const parts = [lane.collect?.text ?? lane.text];
  if (lane.handoff && lane.handoff.state !== 'ready') parts.push(`付款交接${lane.handoff.label}：${lane.handoff.text}`);
  const full = parts.join(' ');
  if (lane.state === 'off') return { text: '已停用', full, tone: 'muted' };
  if (lane.collect?.state === 'waitBill' || lane.state === 'waitBill') return { text: '等帳單', full, tone: 'wait' };
  return { text: '可送審', full, tone: 'ok' };
}

/** 列上唯一的「下一步」：目前角色能做的第一個動作；沒有就回 null（列上畫「—」並說明輪到誰）。 */
export function nextStep(item: SiteReadiness, actions: SiteAction[]): { action: SiteAction | null; label: string; who: string } {
  const a = actions[0] ?? null;
  const label = !a ? '—' : a.task === 'rentRule' ? (rentShort(item.rent, item.context).text === '規則草稿' ? '續作租金' : '設定租金') : a.label.replace(/^已取得比例：/, '');
  return { action: a, label, who: `輪到：${turnText(item)}` };
}
