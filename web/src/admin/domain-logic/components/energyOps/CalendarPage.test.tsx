import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import CalendarPage from './CalendarPage';
import { energyHttp } from '@/api/energy';

vi.mock('@/api/energy', () => ({ energyBase: () => '/energy', energyHttp: { get: vi.fn(), patch: vi.fn(), post: vi.fn() } }));
vi.mock('@/platform/selection/store', () => ({ useSelection: () => ({ organizationId: 1 }) }));
const notifySpy = vi.fn();
vi.mock('react-admin', async (orig) => ({ ...(await orig() as any), useNotify: () => notifySpy, useTranslate: () => (k: string) => k }));
vi.mock('./shared', async (orig) => ({ ...(await orig() as any), EnergyPageFrame: ({ children }: any) => children }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const ev = (i: number, extra: any = {}) => ({
  id: `event:${i}`, eventId: i, date: '2026-12-25', kind: 'manual', title: `同日事件 ${i}`, status: 'pending', dateType: 'explicit',
  basis: '手動新增', nextStep: { key: 'manual', label: '依事件內容處理', done: false }, stationId: 3, stationName: '甲案場', editable: true,
  source: { type: 'energyStation', id: 3 }, ...extra,
});
const feed = (items: any[]) => ({
  data: {
    from: '2026-11-30', to: '2027-01-03', today: '2026-12-16', items,
    stats: { total: items.length, pending: items.length, overdue: 0, done: 0, estimated: 0 },
    pendingConfirm: [{ kind: 'billPaymentDue', title: '台電用電電費單（甲案場）', reason: '單上沒有繳費期限，不推定逾期', billId: 8, source: { type: 'energyBill', id: 8 } }],
    options: { companies: [{ id: 5, name: '合成子公司' }], stations: [{ id: 3, name: '甲案場', companyId: 5 }] }, maxRangeDays: 400,
  },
});

it('同日 12 件顯示 3 筆＋9，點開看全部並可開詳情；換月保留篩選', async () => {
  const items = Array.from({ length: 12 }, (_, i) => ev(i + 1));
  items[0] = ev(1, { id: 'billForecast:3', kind: 'billForecast', status: 'estimated', dateType: 'estimated', title: '預估收到 台電躉購（甲案場）', basis: '最近 12 期首次收信日：次月約 24～25 日（中位 24.5 日取整為 25 日），歷史 18～28 日', editable: false, eventId: undefined, forecast: { sampleCount: 12, dayLow: 18, dayHigh: 28, confidence: 'normal', dayMedian: 24.5 } });
  vi.mocked(energyHttp.get).mockResolvedValue(feed(items) as any);
  render(<MemoryRouter initialEntries={['/energyCalendarConsole?date=2026-12-16&kind=billForecast,manual']}><CalendarPage /></MemoryRouter>);
  const cell = await screen.findByText('＋9');
  const day = cell.closest('[data-testid="calendar-day"]') as HTMLElement;
  expect(day.dataset.date).toBe('2026-12-25');
  expect(within(day).getAllByTestId('calendar-event')).toHaveLength(3);
  expect(energyHttp.get).toHaveBeenLastCalledWith('/energy/calendar-feed', { params: { from: '2026-11-30', to: '2027-01-03', kind: 'billForecast,manual' } });

  fireEvent.click(cell);
  const dlg = await screen.findByTestId('calendar-day-dialog');
  expect(within(dlg).getAllByTestId('calendar-event')).toHaveLength(12);
  fireEvent.click(within(dlg).getByText('［預估］預估收到 台電躉購（甲案場）'));
  const detail = await screen.findByTestId('calendar-event-dialog');
  expect(within(detail).getByTestId('calendar-detail-basis').textContent).toContain('24～25');
  expect(within(detail).getByTestId('calendar-detail-date-type').textContent).toBe('預估');
  expect(within(detail).getByText(/樣本 12 期・歷史 18～28 日/)).toBeTruthy();
  expect(within(detail).queryByTestId('calendar-event-save')).toBeNull();
  fireEvent.click(within(detail).getByText('ra.action.cancel'));

  fireEvent.click(screen.getByTestId('calendar-next'));
  await waitFor(() => expect(energyHttp.get).toHaveBeenLastCalledWith('/energy/calendar-feed', { params: { from: '2026-12-28', to: '2027-01-31', kind: 'billForecast,manual' } }));
  expect(screen.getByTestId('calendar-filter-clear')).toBeTruthy();
  fireEvent.click(screen.getByTestId('calendar-filter-clear'));
  await waitFor(() => expect(energyHttp.get).toHaveBeenLastCalledWith('/energy/calendar-feed', { params: { from: '2026-12-28', to: '2027-01-31' } }));
  expect(screen.getByTestId('calendar-pending').textContent).toContain('不推定逾期');
});

it('正式事件仍可記實際發生日；週與清單檢視', async () => {
  vi.mocked(energyHttp.get).mockResolvedValue(feed([ev(1)]) as any);
  vi.mocked(energyHttp.patch).mockResolvedValue({ data: { ok: true } } as any);
  render(<MemoryRouter initialEntries={['/energyCalendarConsole?date=2026-12-25&view=week']}><CalendarPage /></MemoryRouter>);
  await screen.findByTestId('calendar-week');
  expect(energyHttp.get).toHaveBeenLastCalledWith('/energy/calendar-feed', { params: { from: '2026-12-21', to: '2026-12-27' } });
  fireEvent.click(screen.getByText('同日事件 1'));
  const detail = await screen.findByTestId('calendar-event-dialog');
  expect(within(detail).getByTestId('calendar-detail-source').getAttribute('href')).toBe('#/energyStationConsole/3/show');
  fireEvent.change(within(detail).getByLabelText('energy.events.occurredOn'), { target: { value: '2026-12-24' } });
  fireEvent.click(within(detail).getByTestId('calendar-event-save'));
  await waitFor(() => expect(energyHttp.patch).toHaveBeenCalledWith('/energy/calendar-events/1', { occurredOn: '2026-12-24', status: 'pending' }));
  fireEvent.click(screen.getByTestId('calendar-view-list'));
  await screen.findByTestId('calendar-list');
  expect(screen.getAllByTestId('calendar-list-row')).toHaveLength(1);
  await waitFor(() => expect(energyHttp.get).toHaveBeenLastCalledWith('/energy/calendar-feed', { params: { from: '2026-12-01', to: '2027-02-28' } }));
});

it('待確認超過 50 筆可翻頁看全部；正式／推算標示', async () => {
  const pending = Array.from({ length: 60 }, (_, i) => ({ kind: 'billForecast', title: `待補設定 ${i + 1}`, reason: '沒有收信歷史', status: 'pending', source: { type: 'energyStation', id: i + 1 } }));
  const items = [ev(1, { id: 'billExpectedPlan:3:2026-12-25', kind: 'billExpected', dateType: 'planned', formal: false, editable: false, eventId: undefined, title: '預期收到電費單（甲案場）' })];
  vi.mocked(energyHttp.get).mockResolvedValue({ data: { ...feed(items).data, pendingConfirm: pending } } as any);
  render(<MemoryRouter initialEntries={['/energyCalendarConsole?date=2026-12-16']}><CalendarPage /></MemoryRouter>);
  await screen.findByTestId('calendar-pending');
  expect(screen.getAllByTestId('calendar-pending-row')).toHaveLength(50);
  expect(screen.getByTestId('calendar-pending-page').textContent).toContain('第 1／2 頁');
  fireEvent.click(screen.getByTestId('calendar-pending-next'));
  expect(screen.getAllByTestId('calendar-pending-row')).toHaveLength(10);
  expect(screen.getByText('待補設定 60')).toBeTruthy();
  expect(screen.getByTestId('calendar-pending').textContent).toContain('不受日期範圍限制');
  fireEvent.click(screen.getByText('［推算］預期收到電費單（甲案場）'));
  const detail = await screen.findByTestId('calendar-event-dialog');
  expect(within(detail).getByTestId('calendar-detail-date-type').textContent).toBe('推算');
  expect(within(detail).getByTestId('calendar-detail-formal').textContent).toBe('只顯示、不發通知');
});

// ── 母場審查 4：只有最新查詢能寫資料、錯誤與載入狀態 ──
type Deferred = { resolve: (v: any) => void; reject: (e: any) => void };
function controlledGet() {
  const calls: Array<Deferred & { params: any }> = [];
  vi.mocked(energyHttp.get).mockImplementation(((_url: string, cfg: any) => new Promise((resolve, reject) => { calls.push({ resolve, reject, params: cfg?.params }); })) as any);
  return calls;
}
const siteFeed = (site: string) => ({
  data: {
    ...feed([ev(1, { id: `event:${site}`, title: `${site} 案場事件`, stationName: `${site} 案場`, date: '2026-12-10' })]).data,
    pendingConfirm: [{ kind: 'billReceived', title: `${site} 待確認單`, reason: '沒有收信日', source: { type: 'energyBill', id: 1 } }],
  },
});
const listText = () => screen.queryAllByTestId('calendar-list-row').map((r) => r.textContent).join('|');
const pendingText = () => screen.queryByTestId('calendar-pending')?.textContent ?? '';

it('請求逆序：先回 B 後回 A，畫面維持 B 的清單與待確認', async () => {
  const calls = controlledGet();
  render(<MemoryRouter initialEntries={['/energyCalendarConsole?date=2026-12-01&view=list&stationId=3']}><CalendarPage /></MemoryRouter>);
  await waitFor(() => expect(calls).toHaveLength(1));
  expect(calls[0].params.stationId).toBe('3');
  fireEvent.click(screen.getByTestId('calendar-filter-clear')); // 改選：清掉案場 A 的篩選
  await waitFor(() => expect(calls).toHaveLength(2));
  expect(calls[1].params.stationId).toBeUndefined();
  calls[1].resolve(siteFeed('B'));
  await waitFor(() => expect(listText()).toContain('B 案場事件'));
  calls[0].resolve(siteFeed('A'));
  await new Promise((r) => setTimeout(r, 20));
  expect(listText()).toContain('B 案場事件');
  expect(listText()).not.toContain('A 案場事件');
  expect(pendingText()).toContain('B 待確認單');
  expect(pendingText()).not.toContain('A 待確認單');
});

it('過時的錯誤不顯示、不清掉最新結果', async () => {
  const calls = controlledGet();
  render(<MemoryRouter initialEntries={['/energyCalendarConsole?date=2026-12-01&view=list&stationId=3']}><CalendarPage /></MemoryRouter>);
  await waitFor(() => expect(calls).toHaveLength(1));
  fireEvent.click(screen.getByTestId('calendar-filter-clear'));
  await waitFor(() => expect(calls).toHaveLength(2));
  calls[1].resolve(siteFeed('B'));
  await waitFor(() => expect(listText()).toContain('B 案場事件'));
  calls[0].reject(new Error('A 逾時'));
  await new Promise((r) => setTimeout(r, 20));
  expect(screen.queryByTestId('calendar-error')).toBeNull();
  expect(notifySpy).not.toHaveBeenCalled(); // 過時錯誤不跳通知
  expect(listText()).toContain('B 案場事件');
  expect(pendingText()).toContain('B 待確認單');
});

it('最新查詢失敗：不沿用前一篩選的清單與待確認，顯示錯誤可重試', async () => {
  const calls = controlledGet();
  render(<MemoryRouter initialEntries={['/energyCalendarConsole?date=2026-12-01&view=list&stationId=3']}><CalendarPage /></MemoryRouter>);
  await waitFor(() => expect(calls).toHaveLength(1));
  calls[0].resolve(siteFeed('A'));
  await waitFor(() => expect(listText()).toContain('A 案場事件'));
  fireEvent.click(screen.getByTestId('calendar-filter-clear'));
  await waitFor(() => expect(calls).toHaveLength(2));
  calls[1].reject(new Error('B 失敗'));
  await screen.findByTestId('calendar-error');
  expect(listText()).not.toContain('A 案場事件');
  expect(pendingText()).toBe('');
  expect(screen.getByTestId('calendar-stat-all').textContent).toContain('0');
  fireEvent.click(screen.getByTestId('calendar-retry'));
  await waitFor(() => expect(calls).toHaveLength(3));
  calls[2].resolve(siteFeed('B'));
  await waitFor(() => expect(listText()).toContain('B 案場事件'));
  expect(screen.queryByTestId('calendar-error')).toBeNull();
});

it('載入狀態只跟最新查詢：較早的回來不關掉載入中、也不顯示舊資料', async () => {
  const calls = controlledGet();
  render(<MemoryRouter initialEntries={['/energyCalendarConsole?date=2026-12-01&view=list&stationId=3']}><CalendarPage /></MemoryRouter>);
  await waitFor(() => expect(calls).toHaveLength(1));
  fireEvent.click(screen.getByTestId('calendar-filter-clear'));
  await waitFor(() => expect(calls).toHaveLength(2));
  calls[0].resolve(siteFeed('A'));
  await new Promise((r) => setTimeout(r, 20));
  expect(screen.getByTestId('calendar-loading')).toBeTruthy();
  expect(listText()).not.toContain('A 案場事件');
  expect(pendingText()).toBe('');
  calls[1].resolve(siteFeed('B'));
  await waitFor(() => expect(screen.queryByTestId('calendar-loading')).toBeNull());
  expect(listText()).toContain('B 案場事件');
});

// ── 母場審查 2：手機月曆只列當月，統計與可見事件一致 ──
it('390px 月曆只查當月：只剩 11/30 一筆時統計 0、逐日清單空，數字對得回', async () => {
  const mm = window.matchMedia;
  window.matchMedia = ((q: string) => ({ matches: true, media: q, onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false })) as any;
  try {
    const only1130 = [ev(1, { date: '2026-11-30', title: '11/30 唯一事件' })];
    vi.mocked(energyHttp.get).mockImplementation((async (_u: string, cfg: any) => {
      const its = only1130.filter((i) => i.date >= cfg.params.from && i.date <= cfg.params.to);
      return { data: { ...feed(its).data, stats: { total: its.length, pending: its.length, overdue: 0, done: 0, estimated: 0 }, pendingConfirm: [] } };
    }) as any);
    render(<MemoryRouter initialEntries={['/energyCalendarConsole?date=2026-12-16&kind=manual']}><CalendarPage /></MemoryRouter>);
    await waitFor(() => expect(energyHttp.get).toHaveBeenLastCalledWith('/energy/calendar-feed', { params: { from: '2026-12-01', to: '2026-12-31', kind: 'manual' } }));
    await screen.findByText('這段期間沒有事件');
    expect(screen.getByTestId('calendar-stat-all').textContent).toContain('0');
    expect(screen.queryAllByTestId('calendar-agenda-day')).toHaveLength(0);
    expect(screen.queryByText('11/30 唯一事件')).toBeNull();
  } finally {
    window.matchMedia = mm;
  }
});

// ── 母場審查 3：日期性質與是否通知分開；排定與實際日分列（含唯讀） ──
it('排定 12/25、實際 12/22 分兩列，排定仍標明訂；唯讀同樣分列；真實收件只標實際、不標推算', async () => {
  const items = [
    ev(1, { title: '可編輯事件', scheduledDate: '2026-12-25', occurredOn: '2026-12-22', status: 'done', formal: true }),
    ev(2, { title: '唯讀事件', scheduledDate: '2026-12-25', occurredOn: '2026-12-22', status: 'done', formal: true, editable: false }),
    ev(3, { id: 'billReceived:9', eventId: undefined, billId: 9, kind: 'billReceived', title: '已收 台電躉購（甲案場）', dateType: 'actual', formal: false, editable: false, date: '2026-12-10', basis: '有效附件首次收信日 2026-12-10', source: { type: 'energyBill', id: 9 } }),
  ];
  vi.mocked(energyHttp.get).mockResolvedValue(feed(items) as any);
  render(<MemoryRouter initialEntries={['/energyCalendarConsole?date=2026-12-01&view=list']}><CalendarPage /></MemoryRouter>);
  await screen.findByText('可編輯事件');
  for (const [title, editable] of [['可編輯事件', true], ['唯讀事件', false]] as const) {
    fireEvent.click(screen.getByText(title));
    const d = await screen.findByTestId('calendar-event-dialog');
    expect(within(d).getByTestId('calendar-detail-date-type').textContent).toBe('明訂');
    expect(within(d).getByTestId('calendar-detail-scheduled').textContent).toContain('2026-12-25（明訂）');
    expect(within(d).getByTestId('calendar-detail-occurred').textContent).toContain('2026-12-22');
    expect(within(d).getByTestId('calendar-detail-formal').textContent).toBe('正式提醒（照提醒規則通知）');
    expect(!!within(d).queryByTestId('calendar-event-save')).toBe(editable);
    fireEvent.click(within(d).getByText('ra.action.cancel'));
    await waitFor(() => expect(screen.queryByTestId('calendar-event-dialog')).toBeNull());
  }
  fireEvent.click(screen.getByText('已收 台電躉購（甲案場）'));
  const d = await screen.findByTestId('calendar-event-dialog');
  expect(within(d).getByTestId('calendar-detail-date-type').textContent).toBe('實際');
  expect(within(d).getByTestId('calendar-detail-date').textContent).toContain('實際日期');
  expect(within(d).getByTestId('calendar-detail-formal').textContent).toBe('只顯示、不發通知');
  expect(d.textContent).not.toContain('推算');
});
