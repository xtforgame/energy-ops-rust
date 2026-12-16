import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import CalendarPage from './CalendarPage';
import { energyHttp } from '@/api/energy';

vi.mock('@/api/energy', () => ({ energyBase: () => '/energy', energyHttp: { get: vi.fn(), patch: vi.fn(), post: vi.fn() } }));
vi.mock('@/platform/selection/store', () => ({ useSelection: () => ({ organizationId: 1 }) }));
vi.mock('react-admin', async (orig) => ({ ...(await orig() as any), useNotify: () => vi.fn(), useTranslate: () => (k: string) => k }));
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
