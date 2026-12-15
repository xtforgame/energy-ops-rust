import { describe, expect, it } from 'vitest';
import { meterError, normalizeMeter, METER_INVALID } from './meterEntry';

describe('meterEntry（方案 A：與後端 normalize_customer_number 同義）', () => {
  it('去符號轉大寫，no-meter-01 與 NO-METER-01 同一鍵', () => {
    expect(normalizeMeter('no-meter-01')).toBe('NOMETER01');
    expect(normalizeMeter('NO-METER-01')).toBe('NOMETER01');
    expect(normalizeMeter('20-72-7017-93-7')).toBe('20727017937');
  });
  it('空、空白、純符號、純中文、全形英數都不算有效', () => {
    for (const v of [undefined, null, '', '   ', '-- /', '無電號', 'ＮＯ１']) expect(meterError(v)).toBe(METER_INVALID);
  });
  it('有英數就有效', () => {
    for (const v of ['NO-METER-01', 'k12 345', '20-72-7017-93-7']) expect(meterError(v)).toBeNull();
  });
});
