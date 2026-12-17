import { describe, expect, it } from 'vitest';
import { confirmBlockers } from '../StationRentRules';
import { TYPES_BY_CODE, visibleFields, GROUPS, buildPayload, invalidIn, missingIn, totalMissing, type Answers, type Ctx } from './groups';

const ctx: Ctx = { allowedTypes: ['percentage', 'percentageFloor'], payeeEditable: false };
const g = (id: string) => GROUPS.find((x) => x.id === id)!;
const pctFull: Answers = {
  payee: '南區資產管理', calculationType: 'percentage', percent: '8', basis: 'untaxed', transfer: false, rounding: 'total', taxPercent: '5',
  cycleMonths: '3', cycleAnchor: '2026-01-01', validFrom: '2026-01-01', ruleSource: '租約第 4 條',
};

describe('群組待填數＝現有確認條件', () => {
  it('全填時三組都是 0，與 confirmBlockers 一致', () => {
    expect(totalMissing(pctFull, ctx)).toBe(0);
    expect(confirmBlockers({ ...pctFull, status: 'confirmed' } as any, true, false)).toEqual([]);
  });
  it('0 與 false 是合法值，不算缺', () => {
    const a = { ...pctFull, taxPercent: 0, transfer: false };
    expect(missingIn(g('calc'), a, ctx)).toEqual([]);
    expect(invalidIn(g('calc'), a, ctx)).toEqual([]);
    expect(missingIn(g('calc'), { ...a, taxPercent: '0' }, ctx)).toEqual([]);
  });
  it('補好消退、清空再出現', () => {
    const a = { ...pctFull, percent: '' };
    expect(missingIn(g('calc'), a, ctx).map((f) => f.key)).toEqual(['percent']);
    expect(missingIn(g('calc'), { ...a, percent: '8' }, ctx)).toEqual([]);
    expect(missingIn(g('calc'), { ...a, percent: '   ' }, ctx).map((f) => f.key)).toEqual(['percent']);
  });
  it('選填空白不算缺（付款條件、憑證、迄日）', () => {
    expect(missingIn(g('pay'), { ...pctFull, paymentDeadline: '', invoiceTiming: '' }, ctx)).toEqual([]);
    expect(missingIn(g('basis'), { ...pctFull, validTo: '' }, ctx)).toEqual([]);
  });
  it('依類型重算：比例→固定，比例三欄不再算，改算金額與單位', () => {
    const fixed = { ...pctFull, calculationType: 'fixed', percent: '', basis: '', transfer: null };
    const c = { ...ctx, allowedTypes: ['fixed', 'areaRate'] };
    expect(missingIn(g('calc'), fixed, c).map((f) => f.key)).toEqual(['fixedAmount', 'fixedUnit']);
    expect(confirmBlockers({ ...fixed, status: 'confirmed' } as any, false, false)).toEqual(['固定租金金額（元）', '固定租金時間單位']);
  });
  it('每個類型的必填數都與 confirmBlockers 相同', () => {
    for (const t of ['fixed', 'areaRate', 'percentage', 'percentageFloor', 'annualReference']) {
      const a = { calculationType: t };
      const c = { allowedTypes: ['x', 'y'], payeeEditable: true };
      const ours = totalMissing(a, c); // 類型已選，不算缺
      const theirs = confirmBlockers({ ...a, status: 'confirmed' } as any, ['percentage', 'percentageFloor', 'annualReference'].includes(t), false).length;
      expect([t, ours]).toEqual([t, theirs]);
    }
  });
  it('受款人不必填時（已帶入）不出現在群組', () => {
    expect(g('calc').fields.find((f) => f.key === 'payee')!.shown!({}, ctx)).toBe(false);
    expect(missingIn(g('calc'), { ...pctFull, payee: '' }, { ...ctx, payeeEditable: true }).map((f) => f.key)).toEqual(['payee']);
  });
  it('格式：比例超過 100、週期 13、起算日 30 日都會被指出', () => {
    expect(invalidIn(g('calc'), { ...pctFull, percent: '120' }, ctx)[0].field.key).toBe('percent');
    expect(invalidIn(g('pay'), { ...pctFull, cycleMonths: '13' }, ctx)[0].field.key).toBe('cycleMonths');
    expect(invalidIn(g('pay'), { ...pctFull, cycleAnchor: '2026-01-30' }, ctx)[0].field.key).toBe('cycleAnchor');
    // 鍵盤打錯年份（瀏覽器日期欄年可到 6 位數）：前端就擋，不等後端 422
    expect(invalidIn(g('pay'), { ...pctFull, cycleAnchor: '10120-02-06' }, ctx)[0].message).toContain('年要 4 位數');
    expect(invalidIn(g('basis'), { ...pctFull, validTo: '20260-01-01' }, ctx)[0].field.key).toBe('validTo');
  });
});

describe('buildPayload', () => {
  it('只送目前類型的答案：切回比例後，暫存裡的固定金額不送；原規則的來源欄位保留', () => {
    const original = { id: 7, sourceValues: { AW: 1000 }, notes: ['n'], fixedAmount: '999', leaseEvidence: { status: 'missing', attachmentIds: [] } };
    const a = { ...pctFull, fixedAmount: '35000', fixedUnit: 'month' };
    const body = buildPayload(original, a, ctx, 'confirmed');
    expect(body.percent).toBe('8');
    expect(body.fixedAmount).toBe('999'); // 原值不動，這次打的 35000 不送
    expect(body.fixedUnit).toBeUndefined();
    expect(body.sourceValues).toEqual({ AW: 1000 });
    expect(body.status).toBe('confirmed');
    expect(body.cycleMonths).toBe(3);
    expect(body.transfer).toBe(false);
  });
  it('稅率 0 照實送出，不被當成空值', () => {
    expect(buildPayload(null, { ...pctFull, taxPercent: '0' }, ctx, 'pending').taxPercent).toBe('0');
  });
});

it('R-D exposes the tariff and retains it in the saved rule',()=>{
 const a={...pctFull,calculationType:'generationTariff',feedInTariff:'5',basis:''};const c={...ctx,allowedTypes:TYPES_BY_CODE['R-D']};
 expect(c.allowedTypes).toEqual(['generationTariff']);
 expect(visibleFields(g('calc'),a,c).some(f=>f.key==='feedInTariff')).toBe(true);
 expect(visibleFields(g('calc'),a,c).some(f=>f.key==='basis')).toBe(false);
 expect(buildPayload(null,a,c,'pending').feedInTariff).toBe('5');
});

it('逐月計租保留來源及代表電號', () => {
  const body = buildPayload(null, { ...pctFull, scopeMode:'monthlyThenTax', scopeKey:'S', scopeMeters:'03-43-2888-92-2、03-43-2888-96-6', scopeSource:'條款', scopeRepresentative:'03-43-2888-92-2' }, ctx, 'confirmed');
  expect(body.paymentGroup).toEqual({calculation:'monthlyThenTax',key:'S',source:'條款',meters:['03432888922','03432888966'],representativeMeter:'03432888922'});
});
