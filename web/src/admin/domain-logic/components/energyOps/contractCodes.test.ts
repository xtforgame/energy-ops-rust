import { describe, expect, it } from 'vitest';
import { BILL_CODE_NAMES, RENT_CALC_CODE_NAMES, RENT_PAY_CODE_NAMES } from './contractCodes';
import { CODE_LABEL } from './rentRule/groups';

/** 卡 20261216-0757（MPW76 審查建議 3）：R-D 是「度數×躉購費率」（躉購＝台電收購再生能源電能），不是「差購」。 */
describe('合約代號名稱', () => {
  it('R-D 名稱是「度數×躉購費率」，與租金規則頁的代號標籤一致', () => {
    expect(RENT_CALC_CODE_NAMES['R-D']).toBe('度數×躉購費率');
    expect(RENT_CALC_CODE_NAMES['R-D']).toBe(CODE_LABEL['R-D']);
    expect(Object.values(RENT_CALC_CODE_NAMES).join('')).not.toContain('差購');
  });
  it('三組代號齊全（E-A～E-D、R-0～R-D、RP-1～RP-4）', () => {
    expect(Object.keys(BILL_CODE_NAMES)).toEqual(['E-A', 'E-B', 'E-C', 'E-D']);
    expect(Object.keys(RENT_CALC_CODE_NAMES)).toEqual(['R-0', 'R-A', 'R-B', 'R-C', 'R-D']);
    expect(Object.keys(RENT_PAY_CODE_NAMES)).toEqual(['RP-1', 'RP-2', 'RP-3', 'RP-4']);
  });
});
