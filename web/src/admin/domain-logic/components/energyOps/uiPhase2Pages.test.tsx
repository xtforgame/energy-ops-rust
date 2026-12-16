import * as React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { energyHttp } from '@/api/energy';
import BillsPage from './BillsPage';
import LandownerDetailPage from './LandownerDetailPage';
import ExecutionDetailPage from './ExecutionDetailPage';
import ExecutionsPage from './ExecutionsPage';
import ContractsPage from './ContractsPage';
import DashboardPage from './DashboardPage';
import NotificationsPage from './NotificationsPage';

/**
 * 卡 20261216-0757（全站 UI 第 2 批）：改版頁的骨架與零回歸。
 * - 每頁有統一頁首（PageHeader／DetailHero）；
 * - 表格包在 CardTable 裡（手機卡片列），列上的既有 testid 與點擊照舊；
 * - 詳情頁籤：CSS 切換、內容全部保持掛載（零資訊遺漏）；
 * - 爬蟲依賴的屬性（`data-count`、`data-active`、`data-kpi`）還在。
 * 全部是假資料（示範／DEMO），不碰真實客戶資料。
 */
vi.mock('@/api/energy', () => ({ energyBase: () => '/api/test', energyHttp: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn() }, attachmentDownloadUrl: () => '#' }));
vi.mock('@/platform/selection/store', () => ({ useSelection: () => ({ organizationId: 2 }) }));
vi.mock('react-admin', async (orig) => ({
  ...(await orig<any>()),
  usePermissions: () => ({ permissions: ['*'] }),
  useNotify: () => vi.fn(),
  useTranslate: () => (k: string, o?: any) => (o && typeof o === 'object' && 'count' in o ? `${k}:${o.count}` : k),
}));
vi.mock('react-router-dom', async (orig) => ({ ...(await orig<any>()), useNavigate: () => nav, useParams: () => ({ id: '41' }) }));
vi.mock('./StationMap', () => ({ default: () => <div data-testid="stub-station-map" /> }));
vi.mock('./FlowGraph', () => ({ default: () => <div data-testid="stub-flow-graph" /> }));
const nav = vi.fn();

const get = vi.mocked(energyHttp.get);
beforeEach(() => { vi.clearAllMocks(); });
afterEach(cleanup);
const wrap = (el: React.ReactElement) => render(<MemoryRouter>{el}</MemoryRouter>);

describe('電費單清單', () => {
  it('頁首、單行膠囊（data-count／data-active 照舊）、表格在 CardTable 內、整列點擊照舊', async () => {
    get.mockImplementation(async (url: string, cfg?: any) => {
      if (url.endsWith('/bills/unmatched')) return { data: [{ id: 1 }, { id: 2 }] } as any;
      if (url.endsWith('/station-list')) return { data: [{ id: 5, name: '示範漁電案場 Z', landownerName: '示範地主乙（測試）' }] } as any;
      if (url.endsWith('/bills') && cfg?.params?.reviewStatus === 'pendingContract') return { data: { items: [] } } as any;
      return { data: [{ id: 9, stationId: 5, customerNumberRaw: 'DEMO-Z-0001', ocrExtracted: {}, billingPeriodStart: '2026-10-01', billingPeriodEnd: '2026-10-31', totalAmount: '100', generationKwh: '10', issuedAt: null, reviewStatus: 'pendingReview', changedFields: [], executionId: null }] } as any;
    });
    wrap(<BillsPage />);
    const row = await screen.findByTestId('bill-row');
    expect(screen.getByTestId('bills-page-header-title').textContent).toBe('energy.bills.title');
    await waitFor(() => expect(screen.getByTestId('bills-tab-pendingMatch').getAttribute('data-count')).toBe('2'));
    expect(screen.getByTestId('bills-tabs').getAttribute('data-active')).toBe('all');
    expect(screen.getByTestId('bills-table').getAttribute('data-card-table')).toBe('1');
    expect(within(row).getByText('DEMO-Z-0001')).toBeTruthy();
    expect(within(row).getByTestId('bill-submit')).toBeTruthy();
    fireEvent.click(row);
    expect(nav).toHaveBeenCalledWith('/energyBillConsole/9/show');
  });
});

describe('受款對象詳情', () => {
  it('英雄卡＋4 頁籤：切換只換顯示，每一塊都保持掛載', async () => {
    get.mockResolvedValue({ data: {
      name: '示範地主乙（測試）', status: 'active', partyType: 'individual', taxId: '00000000', contactName: '示範聯絡人',
      stations: [{ id: 5, name: '示範漁電案場 Z', customerNumber: 'DEMO-Z-0001', status: 'operating', workflow: null }],
      contracts: [{ id: 3, contractNo: 'DEMO-TOUR-001', validFrom: '2026-01-01', validTo: null, stage: 'operating' }],
      inFlight: [{ executionId: 77, stationName: '示範漁電案場 Z', totalAmount: '100', nodeName: '審核', waitingDays: 4, stuck: true }],
      recentBills: [], calendarEvents: [],
    } } as any);
    wrap(<LandownerDetailPage />);
    expect((await screen.findByTestId('landowner-name')).textContent).toBe('示範地主乙（測試）');
    expect(screen.getByTestId('landowner-hero-inflight').textContent).toContain('進行中 1 筆');
    // 預設在「基本資料」；其餘三頁籤的內容仍在 DOM（hidden）
    expect(screen.getByTestId('landowner-panel-info').hidden).toBe(false);
    expect(screen.getByTestId('landowner-panel-stations').hidden).toBe(true);
    for (const id of ['landowner-station', 'landowner-open-station', 'landowner-station-unbound', 'landowner-contract', 'landowner-inflight', 'landowner-open-bill', 'landowner-all-bills']) {
      expect(screen.getAllByTestId(id).length).toBeGreaterThan(0);
    }
    fireEvent.click(screen.getByTestId('landowner-hero-inflight'));
    expect(screen.getByTestId('landowner-panel-flow').hidden).toBe(false);
    fireEvent.click(screen.getByTestId('landowner-open-bill'));
    expect(nav).toHaveBeenCalledWith('/energyExecutionConsole/77/show');
  });
});

describe('流程單', () => {
  it('詳情：英雄卡（單號＋狀態）、下一步分區卡、關卡紀錄在 CardTable 內', async () => {
    get.mockImplementation(async (url: string) => (url.endsWith('/graph') ? { data: null } : { data: {
      displayId: 'EX-0001', workflowName: '電費單審核', version: 2, status: 'running', nodeName: '審核', waitingDays: 1,
      subject: { kind: 'energyBill', billId: 9, stationId: 5, amount: '100' }, tasks: [{ id: 1, seq: 1, nodeName: '送審', state: 'completed', outcome: null, reason: null, completedAt: null }],
    } }) as any);
    wrap(<ExecutionDetailPage />);
    expect((await screen.findByTestId('exec-detail-display-id')).textContent).toBe('EX-0001');
    expect(screen.getByTestId('exec-detail-title').textContent).toContain('電費單審核');
    expect(screen.getByTestId('exec-detail-status').getAttribute('data-tone')).toBe('wait');
    expect(screen.getByTestId('exec-detail-head')).toBeTruthy();
    expect(screen.getByTestId('exec-open-subject')).toBeTruthy();
    expect(screen.getByTestId('exec-open-station')).toBeTruthy();
    expect(screen.getByTestId('exec-task-row').closest('[data-card-table="1"]')).toBeTruthy();
  });
  it('清單：獨立頁有頁首與頁籤膠囊；內嵌（我的工作）不出頁首', async () => {
    get.mockImplementation(async (url: string) => (url.endsWith('/workflows') ? { data: [] } : { data: { items: [], total: 0 } }) as any);
    const { unmount } = wrap(<ExecutionsPage />);
    expect(await screen.findByTestId('exec-page-header')).toBeTruthy();
    expect(screen.getByTestId('exec-tabs').getAttribute('data-active')).toBe('running');
    unmount();
    wrap(<ExecutionsPage scope="mine" embedded />);
    expect(await screen.findByTestId('exec-table-card')).toBeTruthy();
    expect(screen.queryByTestId('exec-page-header')).toBeNull();
  });
});

describe('合約清單', () => {
  it('代號標章（滑過看名稱）、效期膠囊與篩選、contract-codes 仍帶原字串', async () => {
    get.mockImplementation(async (url: string) => (url.endsWith('/contracts') ? { data: [
      { id: 3, contractNo: 'DEMO-TOUR-001', contractType: '土地租賃', landownerId: 1, landownerName: '示範地主乙（測試）', landowners: [], stations: [{ id: 5, name: '示範漁電案場 Z' }], signedOn: null, validFrom: '2020-01-01', validTo: null, renewalRemindOn: null, termsVersion: null, paymentFrequency: null, paymentTerms: null, stage: 'operating', attachmentCount: 0, billCodes: ['E-B'], rentCalcCode: 'R-D', rentPayCode: 'RP-4' },
      { id: 4, contractNo: 'DEMO-OLD-002', contractType: null, landownerId: 1, landownerName: '示範地主乙（測試）', landowners: [], stations: [], signedOn: null, validFrom: '2010-01-01', validTo: '2012-01-01', renewalRemindOn: null, termsVersion: null, paymentFrequency: null, paymentTerms: null, stage: 'operating', attachmentCount: 0, billCodes: [], rentCalcCode: null, rentPayCode: null },
    ] } : { data: [] }) as any);
    wrap(<ContractsPage />);
    await waitFor(() => expect(screen.getAllByTestId('contract-row')).toHaveLength(2));
    const codes = screen.getAllByTestId('contract-codes')[0];
    expect(codes.getAttribute('data-codes')).toBe('E-B／R-D／RP-4');
    expect(within(codes).getByTestId('contract-code-rent').getAttribute('title')).toBe('R-D 度數×躉購費率');
    expect(screen.getByTestId('contract-new')).toBeTruthy();
    fireEvent.click(screen.getByTestId('contract-validity-expired'));
    expect(screen.getAllByTestId('contract-row')).toHaveLength(1);
    expect(screen.getByTestId('contract-row').getAttribute('data-validity')).toBe('expired');
  });
});

describe('儀表板與通知', () => {
  it('儀表板：KPI 改統計卡，kpi-card／data-kpi 照舊、點了直達', async () => {
    get.mockImplementation(async (url: string) => (url.endsWith('/station-list') ? { data: [] } : { data: { runningCount: 3, stuckCount: 1, stuckDays: 3, releasedUnpaidCount: 0, unmatchedCount: 2, noContractCount: 0, stationTotal: 0, stationByStatus: {} } }) as any);
    wrap(<DashboardPage />);
    await waitFor(() => expect(screen.getAllByTestId('kpi-card')).toHaveLength(5));
    const unmatched = screen.getAllByTestId('kpi-card').find((k) => k.getAttribute('data-kpi') === 'energy.dashboard.unmatched')!;
    expect(unmatched.textContent).toContain('2');
    fireEvent.click(unmatched);
    expect(nav).toHaveBeenCalledWith('/energyBillConsole?tab=pendingMatch');
    expect(screen.getByTestId('dashboard-page-header')).toBeTruthy();
  });
  it('通知：未讀／全部膠囊，未讀列有「未讀」膠囊，訊息 testid 照舊', async () => {
    get.mockResolvedValue({ data: [{ id: 1, eventId: 2, kind: 'billExpected', message: '示範漁電案場 Z 尚未收到電費單', notifyOn: '2026-12-16', readAt: null, eventDate: '2026-12-25', eventKind: 'billExpected' }] } as any);
    wrap(<NotificationsPage />);
    expect((await screen.findByTestId('notification-message')).textContent).toContain('尚未收到電費單');
    expect(screen.getByTestId('notification-unread').textContent).toBe('未讀');
    expect(screen.getByTestId('notifications-filter-unread').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByTestId('notifications-filter-all'));
    await waitFor(() => expect(get).toHaveBeenLastCalledWith('/api/test/notifications', { params: {} }));
  });
});
