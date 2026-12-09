import { describe, expect, it } from 'vitest';
import type { Lane, SiteReadiness } from './SiteLanes';
import { billShort, nextStep, rentShort } from './siteStatus';

/** 照後端 crates/eo-domain/src/site_readiness.rs rent_lane／bill_lane 的每個分支各造一條線。 */
const lane = (state: Lane['state'], text: string, task: Lane['next']['task'] = null, owner: Lane['next']['owner'] = 'builder', flags: Lane['flags'] = []): Lane => ({
  state, label: { ready: '可跑', waitBill: '等單', todo: '要補', waitOthers: '等別人', notApplicable: '不適用', off: '已停用' }[state],
  text, next: { owner, task, taskLabel: null }, flags, missing: [], actions: task ? [{ owner: 'builder', task, label: 'x' }] : [],
});
const payee = { key: 'payeeUnverified', label: '受款人待核實', detail: '合約出租方：甲；分配表土地所有權人：乙。' };

describe('rentShort：後端每個租金分支都對到一個不誤導的短字', () => {
  const cases: Array<[string, Lane, Record<string, any> | undefined, string]> = [
    ['業主自建／R-0', lane('notApplicable', '不需付租金（業主自建案或合約 R-0）；不影響電費流程。', null, 'system'), undefined, '不付租金'],
    ['停用', lane('off', '案場停用：租金不排期（電費單仍可配對）。'), undefined, '已停用'],
    ['固定型已確認：只是可以排期', lane('ready', '固定租金：週期結束自動產生「租金待核對」，不必等電費單。', null, 'rentReview'), { ruleId: 1, ruleStatus: 'confirmed' }, '可排期'],
    ['比例型已確認：要等單', lane('waitBill', '比例租金：不會自動排期；本期電費單到齊後…', null, 'collector'), { ruleId: 2, ruleStatus: 'confirmed' }, '等帳單'],
    ['規則待確認', lane('todo', '租金規則待確認：補齊必要欄位後確認，確認前不會排期。', 'rentRule'), { ruleId: 3, ruleStatus: 'pending' }, '規則草稿'],
    ['沒有規則', lane('todo', '建立案場租金規則（合約 R-B）。', 'rentRule'), {}, '缺規則'],
    ['未來合約可先建規則', lane('todo', '合約 2027-01-01 起生效；可先建立租金規則（合約 R-A），生效後才排期。', 'rentRule'), {}, '缺規則'],
    ['合約到期', lane('todo', '合約 2026-10-31 到期，沒有接續合約。', 'contract'), {}, '合約到期'],
    ['沒有合約', lane('todo', '沒有合約。', 'contract'), {}, '缺合約'],
    ['沒有地主與合約', lane('todo', '還沒有地主與合約。', 'landowner'), {}, '缺地主'],
    ['多地主缺比例', lane('waitOthers', '2 位地主的分配比例待提供。', 'allocation', 'asset'), {}, '等分配比例'],
    ['受款人待核實', lane('waitOthers', '受款人待核實：合約出租方與土地所有權人不是同一批人。', null, 'asset', [payee]), {}, '等資產管理核實'],
  ];
  it.each(cases)('%s → 短字', (_n, l, ctx, want) => {
    const s = rentShort(l, ctx);
    expect(s.text).toBe(want);
    expect(s.text.length).toBeLessThanOrEqual(7);
    expect(s.full).toContain(l.text);
  });
  it('固定型可排期不會被寫成「已排期」', () => {
    expect(rentShort(lane('ready', '固定租金：週期結束自動產生「租金待核對」', null, 'rentReview')).text).not.toContain('已');
  });
  it('旗標細節（受款雙方）只進完整說明，不進短字', () => {
    const s = rentShort(lane('waitOthers', '受款人待核實：…', null, 'asset', [payee]));
    expect(s.full).toContain('合約出租方：甲');
    expect(s.text).not.toContain('甲');
    expect(s.full.split('受款人待核實').length - 1).toBe(1);
  });
});

describe('billShort', () => {
  const bill = (collect: 'ready' | 'waitBill', missing: number): Lane => ({
    ...lane(collect === 'waitBill' ? 'waitBill' : missing ? 'todo' : 'ready', 'x'),
    collect: { state: collect, label: '', text: collect === 'waitBill' ? '尚無電號：第一張電費單到件時…' : '電號表 1 筆：可送審。' },
    handoff: missing ? { state: 'todo', label: `缺 ${missing} 項`, text: '案場預設缺：EasyFlow 公司代碼。', missing: [] } : { state: 'ready', label: '資料齊', text: '', missing: [] },
  });
  it('有電號＝「已設電號」（中性，不是綠色「可送審」）；交接缺項與配對說明寫在完整說明', () => {
    const s = billShort(bill('ready', 5), { meterCount: 1 });
    expect(s.text).toBe('已設電號');
    expect(s.tone).toBe('muted');
    expect(s.full).toContain('已設電號 1 筆：收到電費單後依電號配對');
    expect(s.full).toContain('付款交接缺 5 項');
  });
  it('沒電號＝未設電號', () => expect(billShort(bill('waitBill', 5)).text).toBe('未設電號'));
  it('交接齊時說明不提交接', () => expect(billShort(bill('ready', 0)).full).not.toContain('付款交接'));
  it('停用＝已停用；判斷不了＝「—」，不預設成功', () => {
    expect(billShort({ ...bill('ready', 0), state: 'off' }).text).toBe('已停用');
    const unknown = billShort({ ...lane('todo', 'x'), collect: undefined, handoff: undefined } as any);
    expect(unknown.text).toBe('—');
    expect(unknown.tone).not.toBe('ok');
  });
  it('任何情況都不再出現「可送審」短字', () => {
    for (const l of [bill('ready', 0), bill('ready', 5), bill('waitBill', 0)]) expect(billShort(l).text).not.toBe('可送審');
  });
});

describe('nextStep：最多一個', () => {
  const item = (rent: Lane, ctx: Record<string, any> = {}): SiteReadiness => ({ stationId: 1, name: 'A', projectCode: null, enabled: true, bill: lane('ready', 'x', null, 'collector'), rent, onboarding: null, context: ctx });
  it('建立租金規則 → 設定租金；草稿 → 續作租金', () => {
    const a = { owner: 'builder' as const, task: 'rentRule' as const, label: '建立租金規則', lane: 'rent' as const };
    expect(nextStep(item(lane('todo', '建立…', 'rentRule')), [a]).label).toBe('設定租金');
    expect(nextStep(item(lane('todo', '待確認', 'rentRule'), { ruleId: 9, ruleStatus: 'pending' }), [a]).label).toBe('續作租金');
  });
  it('沒有可做的 → 「—」並說輪到誰', () => {
    const s = nextStep(item(lane('waitOthers', '受款人待核實', null, 'asset', [payee])), []);
    expect(s.label).toBe('—');
    expect(s.who).toContain('資產管理');
  });
});
