import { describe, expect, it } from 'vitest';
import { changedValues, classifyBillSource, classifyRentSource, displayText, money, valueState } from './fieldTiers';

describe('欄位來源分類', () => {
  it('依後端 source 文字分出原單、案場主檔、案場預設、系統規則、系統預設、本次修改', () => {
    expect(classifyBillSource('bill.detailFields.payableTotal')).toBe('bill');
    expect(classifyBillSource('abs(bill.detailFields.payableTotal)，舊資料無此欄才取 bill.totalAmount')).toBe('bill');
    expect(classifyBillSource('原單發票買受人名稱（缺值不沿用台電對象）')).toBe('bill');
    expect(classifyBillSource('station.spvPayee.name')).toBe('station');
    expect(classifyBillSource('station.data.easyflowDefaults.companyCode（未設定則待確認）')).toBe('stationDefault');
    expect(classifyBillSource('station.data.easyflowDefaults.companyName')).toBe('stationDefault');
    expect(classifyBillSource('2026-11-25 客戶 EF 填寫規則；原單付款說明、代繳帳號、發票或已確認付款條碼及費用明細')).toBe('rule');
    expect(classifyBillSource('客戶電費單超強表格／電費單付款 F21：已知購電金額為 0，匯款／無，後補；保留原單發票與明確付款依據')).toBe('rule');
    expect(classifyBillSource('今天（系統預設，台北時區）')).toBe('system');
    expect(classifyBillSource('依已提供台電開票作業範例：申請日起七個工作日預估（排除週末；特殊休假可修正）')).toBe('system');
    expect(classifyBillSource('承辦人填寫（申請草稿）')).toBe('draft');
    expect(classifyBillSource(undefined)).toBe('rule');
    expect(classifyBillSource('station.data.easyflowDefaults.companyCode（未設定則待確認）（本期草稿已存同值）')).toBe('pinned');
  });
  it('租金 fieldSources 對應；舊後端沒有來源時不猜', () => {
    expect(classifyRentSource('draft')).toBe('draft');
    expect(classifyRentSource('stationDefault')).toBe('stationDefault');
    expect(classifyRentSource('confirmedActor')).toBe('rule');
    expect(classifyRentSource('today')).toBe('system');
    expect(classifyRentSource(undefined)).toBeUndefined();
    expect(classifyRentSource('stationDefaultSaved')).toBe('pinned');
    expect(classifyRentSource('confirmedActorSaved')).toBe('pinned');
  });
});

describe('值狀態', () => {
  it('缺值不等於 0；待補、未提供、不適用、0、待確認各有文字', () => {
    expect(valueState(null, { required: true })).toBe('missing');
    expect(valueState('  ', { required: false })).toBe('notProvided');
    expect(valueState('3221', { notApplicable: true })).toBe('notApplicable');
    expect(valueState('0', { numeric: true })).toBe('zero');
    expect(valueState('0.00', { numeric: true })).toBe('zero');
    expect(valueState('1549', { numeric: true })).toBe('filled');
    expect(valueState('匯款', { uncertain: true })).toBe('uncertain');
    expect(displayText(null, 'missing')).toBe('待補');
    expect(displayText(null, 'notProvided')).toBe('未提供');
    expect(displayText('0', 'zero')).toBe('0');
    expect(displayText(null, 'notApplicable')).toBe('不適用');
  });
  it('金額千分位保留小數與負號', () => {
    expect(money('25200')).toBe('25,200');
    expect(money('-1549.5')).toBe('-1,549.5');
    expect(money(null)).toBe('');
    expect(money('待確認')).toBe('待確認');
  });
});

describe('只送差異', () => {
  it('沒改的欄不送；清空送空字串；只差空白不算改', () => {
    const original = { companyCode: '002', paymentMethod: '匯款', summary: null, applicant: 'JVSS02' };
    expect(changedValues(original, { ...original })).toEqual({});
    expect(changedValues(original, { ...original, companyCode: '003' })).toEqual({ companyCode: '003' });
    expect(changedValues(original, { ...original, paymentMethod: '' })).toEqual({ paymentMethod: '' });
    expect(changedValues(original, { ...original, applicant: ' JVSS02 ' })).toEqual({});
    expect(changedValues(original, { ...original, summary: '手動摘要' })).toEqual({ summary: '手動摘要' });
  });
});
