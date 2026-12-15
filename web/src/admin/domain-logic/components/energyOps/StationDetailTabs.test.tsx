import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { energyHttp } from '@/api/energy';
import StationDetailPage from './StationDetailPage';

/** 卡 20261216-0630：案場詳情改成英雄卡＋雙線卡＋5 個頁籤（CSS 切換、內容保持掛載、既有 testid 全在）。 */
vi.mock('@/api/energy', () => ({ energyBase: () => '/api/test', energyHttp: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn() } }));
vi.mock('@/platform/selection/store', () => ({ useSelection: () => ({ organizationId: 2 }) }));
vi.mock('react-router-dom', async (orig) => ({ ...(await orig<any>()), useNavigate: () => vi.fn(), useParams: () => ({ id: '901' }), useLocation: () => ({ pathname: '/energyStationConsole/901/show', search: '' }) }));
vi.mock('react-admin', async (orig) => ({ ...(await orig<any>()), usePermissions: () => ({ permissions: ['*'] }), useNotify: () => vi.fn(), useTranslate: () => (k: string) => k }));
vi.mock('./shared', async () => {
  const real = await vi.importActual<any>('./shared');
  return { ...real, EnergyPageFrame: ({ children }: any) => children };
});
// 子區塊各自有測試；這裡只驗頁面骨架，換成帶 testid 的替身。
vi.mock('./StationRentRules', () => ({ default: () => <div data-testid="stub-rent-rules" /> }));
vi.mock('./RentCycle', () => ({ default: () => <div data-testid="stub-rent-cycle" /> }));
vi.mock('./RentApplication', () => ({ default: () => <div data-testid="stub-rent-application" /> }));
vi.mock('./RentPaymentPreview', () => ({ default: () => <div data-testid="stub-rent-preview" /> }));
vi.mock('./EasyFlowDefaultsSection', () => ({ default: () => <div data-testid="stub-ef-defaults" /> }));
beforeEach(() => vi.resetAllMocks());
afterEach(cleanup);

const lane = (over: any = {}) => ({ state: 'todo', label: '要補', text: '建立案場租金規則（合約 R-B）。', next: { owner: 'builder', task: 'rentRule', taskLabel: null }, flags: [], missing: [], actions: [{ owner: 'builder', task: 'rentRule', label: '建立租金規則' }], ...over });

it('英雄卡、雙線卡、5 個頁籤；切頁只換顯示，其他頁內容仍在 DOM', async () => {
  vi.mocked(energyHttp.get).mockImplementation(async (url: string) => {
    if (url.endsWith('/overview')) {
      return { data: { id: 901, name: '示範漁電案場 A', status: 'operating', customerNumber: 'DEMO-A-0001', recentBills: [], upcomingEvents: [{ id: 1, eventDate: '2027-01-25', title: '示範事件', status: 'pending' }], contracts: [{ id: 3, contractNo: 'DEMO-TEST-001', validFrom: '2026-12-01', active: true, rentCalcCode: 'R-B' }], workflowAxis: [], strategyAxis: [] } } as any;
    }
    if (url.endsWith('/station-readiness')) {
      return { data: { asOf: '2026-12-16', canManage: true, canAct: true, summary: { stations: 1, bill: {}, rent: {} }, items: [{
        stationId: 901, name: '示範漁電案場 A', projectCode: null, enabled: true, onboarding: null,
        bill: lane({ state: 'ready', label: '可以', text: '可收單送審。', actions: [], handoff: { state: 'todo', label: '缺 1 項', text: '', missing: [{ key: 'companyCode', label: 'EasyFlow 公司代碼' }] } }),
        rent: lane(), context: { allocationOwnerIds: [7], owners: [{ id: 7, name: '示範地主（測試）' }], contract: { id: 3, contractNo: 'DEMO-TEST-001', rentCalcCode: 'R-B' } },
      }] } } as any;
    }
    return { data: [] } as any;
  });
  render(<StationDetailPage />);
  expect((await screen.findByTestId('station-name')).textContent).toBe('示範漁電案場 A');
  await waitFor(() => expect(screen.getByTestId('station-progress').textContent).toContain('3/5'));
  expect(screen.getByTestId('station-basic-summary').textContent).toContain('DEMO-A-0001');
  expect(screen.getByTestId('station-lane-bill').textContent).toContain('EasyFlow 公司代碼');
  expect(screen.getByTestId('station-lane-rent')).toBeTruthy();
  expect(screen.getByTestId('station-continue').textContent).toBe('繼續補齊（第 4 步）');
  const tabs = ['overview', 'bill', 'owners', 'rent', 'events'];
  expect(tabs.map((t) => screen.getByTestId(`station-tab-${t}`).textContent)).toEqual(['總覽與待辦', '電費與電號', '地主與合約', '租金規則與付款', '全部事件與紀錄']);
  expect(screen.getByTestId('station-panel-overview').hasAttribute('hidden')).toBe(false);
  expect(screen.getByTestId('station-panel-rent').hasAttribute('hidden')).toBe(true);
  // 每個頁籤的既有區塊都掛著
  for (const id of ['stub-rent-rules', 'stub-rent-cycle', 'stub-rent-application', 'stub-rent-preview', 'stub-ef-defaults', 'station-bill-section', 'station-all-executions', 'contract-timeline', 'station-rent-section', 'station-rent-payment', 'station-events-section', 'station-upcoming-events']) {
    expect(screen.getByTestId(id)).toBeTruthy();
  }
  expect(screen.getAllByTestId('station-todo').map((x) => x.textContent)).toEqual(expect.arrayContaining([expect.stringContaining('租金規則'), expect.stringContaining('EasyFlow')]));
  fireEvent.click(screen.getByTestId('station-tab-owners'));
  expect(screen.getByTestId('station-panel-owners').hasAttribute('hidden')).toBe(false);
  expect(screen.getByTestId('station-panel-overview').hasAttribute('hidden')).toBe(true);
  expect(screen.getByTestId('contract-timeline-row').textContent).toContain('DEMO-TEST-001');
});
