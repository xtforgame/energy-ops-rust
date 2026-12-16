import * as React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { energyHttp } from '@/api/energy';
import MyWorkConsolePage from './MyWorkConsolePage';

/**
 * 卡 20261209-1202 第三輪：「我的工作／等我處理」組合頁。
 * 單據區用真的 PendingBillInbox（API mock）；其他待辦（WorkbenchPage）換成只回報狀態的替身，
 * 因為這裡要驗的是組合：同一層級、一顆重新整理同刷兩區、整頁真的沒事才一個空狀態、讀不到≠沒有。
 */
const st = vi.hoisted(() => ({ work: { loaded: true, loading: false, error: false, count: 0 }, keys: [] as number[] }));
vi.mock('@/api/energy', () => ({ energyBase: () => '/energy', energyHttp: { get: vi.fn() } }));
vi.mock('@/platform/selection/store', () => ({ useSelection: () => ({ organizationId: 2 }) }));
// 卡 20261216-0757：頁首用 uiKit（主題 token 取自 jvTheme，它要 react-admin 的 defaultTheme）→ 部分 mock。
vi.mock('react-admin', async (orig) => ({ ...(await orig<any>()), useTranslate: () => (k: string) => k }));
vi.mock('./BillDetailDrawer', () => ({ default: () => null }));
vi.mock('./ExecutionsPage', () => ({ default: () => null }));
vi.mock('./WorkbenchPage', () => ({
  default: ({ refreshKey, onState }: any) => {
    React.useEffect(() => { st.keys.push(refreshKey); onState?.(st.work); }, [refreshKey]); // eslint-disable-line react-hooks/exhaustive-deps
    return st.work.count ? <div data-testid="wb-section">等我核准（{st.work.count}）</div> : null;
  },
}));
beforeEach(() => { vi.resetAllMocks(); st.keys = []; st.work = { loaded: true, loading: false, error: false, count: 0 }; });
afterEach(cleanup);

function inbox(kind: 'empty' | 'one' | 'error') {
  (energyHttp.get as any).mockImplementation(async (url: string) => {
    if (url === '/energy/ingest-batches?pendingOnly=true') { if (kind === 'error') throw new Error('boom'); return { data: kind === 'one' ? [{ id: 4, pendingCount: 1 }] : [] }; }
    if (url === '/energy/ingest-batches/4') return { data: { id: 4, items: [{ id: 1, billId: 10, status: 'extracted', originalFilename: 'a.pdf' }] } };
    if (url === '/energy/bills/10') return { data: { station: { name: '測試案場' }, customerNumberRaw: '123' } };
    throw new Error(url);
  });
}
const renderPage = () => render(<MemoryRouter initialEntries={['/energyMyWorkConsole']}><MyWorkConsolePage /></MemoryRouter>);
const ready = () => waitFor(() => expect(screen.getByTestId('mywork-todo').getAttribute('data-state')).not.toBe('loading'));

describe('等我處理：組合頁', () => {
  it('全空：只在最後一個空狀態；只有一顆重新整理（頁籤列），不出現單據區的空白說明', async () => {
    inbox('empty'); renderPage(); await ready();
    expect(screen.getAllByTestId('mywork-empty')).toHaveLength(1);
    expect(screen.queryByTestId('finance-inbox')).toBeNull();
    expect(screen.queryByText(/目前沒有新收到/)).toBeNull();
    expect(screen.getAllByTestId('mywork-refresh')).toHaveLength(1);
    expect(screen.queryByText('更新待辦')).toBeNull();
  });
  it('只有單據：單據區出現（含筆數），沒有「目前沒有需要你處理的事」', async () => {
    inbox('one'); renderPage();
    expect(await screen.findByText('測試案場')).toBeTruthy(); await ready();
    expect(screen.getByText('新收到的單據・待核對（1）')).toBeTruthy();
    expect(screen.queryByTestId('mywork-empty')).toBeNull();
  });
  it('只有其他待辦：沒有單據區、沒有空狀態', async () => {
    st.work = { loaded: true, loading: false, error: false, count: 2 };
    inbox('empty'); renderPage(); await ready();
    expect(screen.getByTestId('wb-section')).toBeTruthy();
    expect(screen.queryByTestId('finance-inbox')).toBeNull();
    expect(screen.queryByTestId('mywork-empty')).toBeNull();
  });
  it('兩者都有：兩區都在，沒有空狀態', async () => {
    st.work = { loaded: true, loading: false, error: false, count: 2 };
    inbox('one'); renderPage(); await screen.findByText('測試案場'); await ready();
    expect(screen.getByTestId('wb-section')).toBeTruthy();
    expect(screen.queryByTestId('mywork-empty')).toBeNull();
  });
  it('單據讀取失敗：本區寫暫時無法讀取（不寫筆數），整頁不說「沒有」', async () => {
    inbox('error'); renderPage(); await ready();
    expect(screen.getByTestId('finance-inbox-error').textContent).toContain('暫時無法讀取');
    expect(screen.getByText('新收到的單據・待核對')).toBeTruthy();
    expect(screen.queryByTestId('mywork-empty')).toBeNull();
  });
  it('其他待辦讀取失敗：提示待辦暫時無法讀取，整頁不說「沒有」', async () => {
    st.work = { loaded: true, loading: false, error: true, count: 0 };
    inbox('empty'); renderPage(); await ready();
    expect(screen.getByTestId('mywork-work-error')).toBeTruthy();
    expect(screen.queryByTestId('mywork-empty')).toBeNull();
  });
  it('頁首一顆重新整理同時刷新兩區', async () => {
    inbox('empty'); renderPage(); await ready();
    const before = (energyHttp.get as any).mock.calls.length;
    fireEvent.click(screen.getByTestId('mywork-refresh'));
    await waitFor(() => expect((energyHttp.get as any).mock.calls.length).toBeGreaterThan(before));
    await waitFor(() => expect(st.keys).toContain(1));
  });
});
