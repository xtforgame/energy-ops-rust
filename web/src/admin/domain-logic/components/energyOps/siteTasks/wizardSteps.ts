import type { SiteReadiness, TaskKey } from '../SiteLanes';

/**
 * 卡 20261216-0630：案場 5 步直線建檔 Wizard 的步驟定義與完成度判定。
 * 判定一律用後端 `station-readiness` 回來的同一份資料（不另打 API、不改後端）；
 * 「略過」只是這一次 Wizard 的選擇（例如業主自建／無地主），不寫進資料庫。
 */
export const WIZARD_STEPS = [
  { key: 'site', label: '案場與電號', short: '案場' },
  { key: 'landowner', label: '地主與分配', short: '地主' },
  { key: 'contract', label: '合約與類型範本', short: '合約' },
  { key: 'rentRule', label: '租金規則', short: '租金' },
  { key: 'easyflow', label: 'EasyFlow 與總覽', short: 'EasyFlow' },
] as const;

export type WizardStepKey = typeof WIZARD_STEPS[number]['key'];
export const STEP_COUNT = WIZARD_STEPS.length;

/** 任務鍵 → 第幾步（1 起算）。`billCode`／`pendingMatch` 不屬於 5 步（回 null）。 */
export function stepForTask(task: TaskKey): number | null {
  switch (task) {
    case 'landowner': case 'allocation': return 2;
    case 'contract': return 3;
    case 'rentRule': return 4;
    case 'easyflow': return 5;
    default: return null;
  }
}

/** 租金線不適用（業主自建案或合約 R-0）：地主、合約、租金規則三步都不是必要的。 */
export function rentNotApplicable(item: SiteReadiness | null | undefined): boolean {
  return item?.rent?.state === 'notApplicable';
}

export function isR0(item: SiteReadiness | null | undefined): boolean {
  return item?.context?.contract?.rentCalcCode === 'R-0';
}

/**
 * 每一步完成沒有（index 0～4）。
 * ① 有案場；② 有地主分配；③ 有生效（或即將生效）合約；④ 規則已確認、或合約 R-0／租金不適用；⑤ EasyFlow 交接齊。
 */
export function stepsDone(item: SiteReadiness | null | undefined): boolean[] {
  if (!item) return [false, false, false, false, false];
  const ctx = item.context ?? {};
  const na = rentNotApplicable(item);
  // 後端的首次建檔進度（`onboarding`）說還缺地主／合約時，以它為準。
  const ob = item.onboarding?.task;
  const hasOwners = (ctx.allocationOwnerIds ?? []).length > 0 && ob !== 'landowner';
  const hasContract = !!ctx.contract && ob !== 'contract' && ob !== 'landowner';
  const ruleOk = ctx.ruleStatus === 'confirmed' || isR0(item) || na
    || item.rent.state === 'ready' || item.rent.state === 'waitBill';
  const efOk = (item.bill?.handoff?.missing ?? []).length === 0;
  return [true, hasOwners || (na && !hasContract), hasContract || na, ruleOk, efOk];
}

/** 列表上的「建檔 N/5」。 */
export function progressCount(item: SiteReadiness | null | undefined): number {
  return stepsDone(item).filter(Boolean).length;
}

/** 從第 `from` 步（含）往後找第一個還沒完成、也沒被略過的步驟；都完成回 null。 */
export function nextOpenStep(item: SiteReadiness | null | undefined, skipped: ReadonlySet<number>, from: number): number | null {
  const done = stepsDone(item);
  for (let s = Math.max(1, from); s <= STEP_COUNT; s += 1) {
    if (!done[s - 1] && !skipped.has(s)) return s;
  }
  return null;
}

/** 這一列「下一步」要進第幾步（沒有就回 null）。 */
export function resumeStep(item: SiteReadiness): number | null {
  return nextOpenStep(item, new Set(), 2);
}
