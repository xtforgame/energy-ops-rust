import { describe, expect, it } from 'vitest';
import {
  addMonths, cellSlice, chunkRange, datePrefix, feedQuery, notifyLabel, filtersFromParams, groupByDate, initialState, monthGrid, periodTitle,
  rangeFor, shiftAnchor, sourceHref, taiwanToday, toParams, weekDays, type FeedItem,
} from './calendarModel';

const item = (id: string, date: string, status = 'pending', kind = 'manual'): FeedItem => ({ id, date, status, kind, title: id, dateType: 'explicit' });

describe('calendarModel（卡 MPW84）', () => {
  it('月曆格從週一起、含前後月補格；二月與閏年不寫死 31', () => {
    const g = monthGrid('2026-02-10');
    expect(g[0]).toEqual({ date: '2026-01-26', inMonth: false });
    expect(g[g.length - 1].date).toBe('2026-03-01');
    expect(g.length % 7).toBe(0);
    expect(monthGrid('2028-02-01').filter((c) => c.inMonth)).toHaveLength(29);
  });

  it('週檢視可跨月跨年；前後期依檢視位移', () => {
    expect(weekDays('2026-12-31')).toEqual(['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03']);
    expect(rangeFor('week', '2027-01-02')).toEqual({ from: '2026-12-28', to: '2027-01-03' });
    expect(shiftAnchor('week', '2026-12-31', 1)).toBe('2027-01-07');
    expect(shiftAnchor('month', '2026-01-31', 1)).toBe('2026-02-01');
    expect(shiftAnchor('list', '2026-12-05', -1)).toBe('2026-09-01');
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(periodTitle('month', '2026-12-16')).toBe('2026 年 12 月');
    expect(periodTitle('week', '2026-12-31')).toBe('2026/12/28 – 2027/01/03');
  });

  it('清單一段三個月；超過 400 天切段', () => {
    expect(rangeFor('list', '2026-12-16')).toEqual({ from: '2026-12-01', to: '2027-02-28' });
    const parts = chunkRange('2026-01-01', '2027-12-31');
    expect(parts.length).toBe(2);
    expect(parts[0]).toEqual({ from: '2026-01-01', to: '2027-02-05' });
    expect(parts[1].from).toBe('2027-02-06');
  });

  it('同日 12 件：顯示 3 筆＋9；剛好 4 筆全顯示；逾期排前面', () => {
    const many = Array.from({ length: 12 }, (_, i) => item(`e${String(i).padStart(2, '0')}`, '2026-12-25'));
    expect(cellSlice(many)).toEqual({ shown: many.slice(0, 3), more: 9 });
    expect(cellSlice(many.slice(0, 4)).more).toBe(0);
    const g = groupByDate([item('a', '2026-12-25', 'done'), item('b', '2026-12-25', 'overdue'), item('c', '2026-12-25', 'estimated', 'billForecast')]);
    expect(g['2026-12-25'].map((x) => x.id)).toEqual(['b', 'c', 'a']);
  });

  it('篩選寫進網址並帶給後端；舊網址 month/view 仍可用', () => {
    const f = filtersFromParams(new URLSearchParams('kind=billForecast,billExpected&stationId=7'));
    expect(f).toEqual({ companyId: [], stationId: ['7'], kind: ['billForecast', 'billExpected'], status: [] });
    expect(toParams('week', '2026-12-16', f)).toEqual({ view: 'week', date: '2026-12-16', stationId: '7', kind: 'billForecast,billExpected' });
    expect(feedQuery({ from: '2026-12-01', to: '2026-12-31' }, f)).toEqual({ from: '2026-12-01', to: '2026-12-31', stationId: '7', kind: 'billForecast,billExpected' });
    expect(initialState(new URLSearchParams('month=2026-09&view=list'), '2026-12-16')).toEqual({ view: 'list', anchor: '2026-09-01' });
    expect(initialState(new URLSearchParams('date=2026-02-30'), '2026-12-16')).toEqual({ view: 'month', anchor: '2026-12-16' });
  });

  it('來源入口由前端決定路由；台灣日期', () => {
    expect(sourceHref({ source: { type: 'energyBill', id: 5 } })).toBe('#/energyBillConsole/5/show');
    expect(sourceHref({ source: { type: 'energyStationRent', id: 9 } })).toBe('#/energyStationConsole/9/show?tab=rent');
    expect(sourceHref({ source: null })).toBeNull();
    // 追加交辦：合約落在受款對象合約頁籤並標示該合約；案場電費頁籤；受款對象；未知型別不造連結。
    expect(sourceHref({ source: { type: 'energyContract', id: 12, landownerId: 4 } })).toBe('#/energyLandowners/4?tab=contracts&contract=12');
    expect(sourceHref({ source: { type: 'energyContract', id: 12, landownerId: null } })).toBe('#/energyContractConsole');
    expect(sourceHref({ source: { type: 'energyStationBill', id: 3 } })).toBe('#/energyStationConsole/3/show?tab=bill');
    expect(sourceHref({ source: { type: 'energyLandowner', id: 4 } })).toBe('#/energyLandowners/4');
    expect(sourceHref({ source: { type: 'whatever', id: 1 } })).toBeNull();
    expect(taiwanToday(new Date('2026-12-31T18:30:00Z'))).toBe('2027-01-01');
  });
});

it('手機月曆只查當月；桌機含前後月補格；日期性質前綴與通知標示分開', () => {
  expect(rangeFor('month', '2026-12-16', true)).toEqual({ from: '2026-12-01', to: '2026-12-31' });
  expect(rangeFor('month', '2026-12-16')).toEqual({ from: '2026-11-30', to: '2027-01-03' });
  expect(rangeFor('week', '2026-12-31', true)).toEqual({ from: '2026-12-28', to: '2027-01-03' });
  expect([datePrefix('estimated'), datePrefix('trial'), datePrefix('planned'), datePrefix('actual'), datePrefix('explicit')]).toEqual(['［預估］', '［試算］', '［推算］', '', '']);
  expect(notifyLabel({ formal: true })).toBe('正式提醒（照提醒規則通知）');
  expect(notifyLabel({ formal: false })).toBe('只顯示、不發通知');
});
