import * as React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { energyHttp } from '@/api/energy';
import { REVIEW_SPLIT_KEY, REVIEW_SPLITS, ReviewSplitToggle, useReviewSplit } from './reviewLayout';
import { SourcePreviewFrame, stepSourceZoom, SOURCE_PREVIEW_MAX_HEIGHT } from './shared';
import BillDetailDrawer, { DRAWER_WIDTH_KEY, drawerPaperSx } from './BillDetailDrawer';

vi.mock('react-admin', async (importOriginal) => ({ ...(await importOriginal<any>()), useTranslate: () => (k: string) => k, usePermissions: () => ({ permissions: [] }) }));
vi.mock('@/api/energy', () => ({ energyHttp: { get: vi.fn() }, attachmentDownloadUrl: (id: number) => `/att/${id}` }));
vi.mock('@/platform/selection/store', () => ({ useSelectedOrgId: () => 1 }));
// 抽屜不再自己畫 header：佇列進度、寬度切換、關閉都交給 body 的唯一頂部列（chrome）。
vi.mock('./BillDetailBody', () => ({
  default: ({ billId, chrome }: any) => (
    <div data-testid="body">
      {billId}
      <span data-testid="drawer-progress">{chrome?.progress}</span>
      <button type="button" data-testid="drawer-width-toggle" data-width={chrome?.width} onClick={chrome?.onToggleWidth}>w</button>
      <button type="button" data-testid="drawer-close" onClick={chrome?.onClose}>x</button>
    </div>
  ),
}));

beforeEach(() => { window.localStorage.clear(); });
afterEach(() => { cleanup(); vi.resetAllMocks(); });

describe('頁內縮放倍率', () => {
  it('以適寬為 100%，一格一格到 220% 為止，縮小到 100% 為止', () => {
    const ups: number[] = [];
    let z = 1;
    for (let i = 0; i < 7; i += 1) { z = stepSourceZoom(z, 1); ups.push(z); }
    expect(ups).toEqual([1.25, 1.5, 1.75, 2, 2.2, 2.2, 2.2]);
    expect(stepSourceZoom(2.2, -1)).toBe(2);
    expect(stepSourceZoom(1.25, -1)).toBe(1);
    expect(stepSourceZoom(1, -1)).toBe(1);
  });
  it('預覽框預設高度跟著視窗，不再鎖死 720', () => {
    expect(SOURCE_PREVIEW_MAX_HEIGHT).toBe('calc(100vh - 180px)');
  });
});

describe('原檔／欄位比例', () => {
  const Harness: React.FC = () => {
    const [split, setSplit] = useReviewSplit();
    return <><ReviewSplitToggle value={split} onChange={setSplit} /><div data-testid="split">{split}</div></>;
  };
  it('預設原檔優先 60/40，切 70/30 記在 localStorage，重開沿用', () => {
    const { unmount } = render(<Harness />);
    expect(screen.getByTestId('split').textContent).toBe('std');
    fireEvent.click(screen.getByTestId('review-split-wide'));
    expect(screen.getByTestId('split').textContent).toBe('wide');
    expect(window.localStorage.getItem(REVIEW_SPLIT_KEY)).toBe('wide');
    unmount();
    render(<Harness />);
    expect(screen.getByTestId('split').textContent).toBe('wide');
  });
  it('localStorage 壞值退回標準', () => {
    window.localStorage.setItem(REVIEW_SPLIT_KEY, 'garbage');
    render(<Harness />);
    expect(screen.getByTestId('split').textContent).toBe('std');
  });
  it('原檔欄寬：標準 60%、加寬 70%', () => {
    expect(REVIEW_SPLITS.std).toMatchObject({ label: '60/40', leftPct: 60 });
    expect(REVIEW_SPLITS.wide).toMatchObject({ label: '70/30', leftPct: 70 });
  });
});

describe('單據抽屜寬度', () => {
  it('預設真全螢幕（100vw × 100dvh），一鍵切回 56% 並記住；佇列進度與關閉鍵交給 body 的頂部列', () => {
    expect(drawerPaperSx('full')).toMatchObject({ width: '100vw', height: '100dvh' });
    expect(drawerPaperSx('side')).toMatchObject({ width: { xs: '100vw', md: '56%' } });
    const onClose = vi.fn();
    render(<BillDetailDrawer open billId={7} queue={{ index: 2, total: 5 } as any} onClose={onClose} />);
    expect(screen.getByTestId('mywork-drawer').getAttribute('data-width')).toBe('full');
    expect(screen.getByTestId('drawer-progress').textContent).toBe('energy.myWork.queueProgress');
    fireEvent.click(screen.getByTestId('drawer-width-toggle'));
    expect(screen.getByTestId('mywork-drawer').getAttribute('data-width')).toBe('side');
    expect(window.localStorage.getItem(DRAWER_WIDTH_KEY)).toBe('side');
    fireEvent.click(screen.getByTestId('drawer-close'));
    expect(onClose).toHaveBeenCalled();
  });
  it('localStorage 舊值 wide（上一版大畫面）視為全螢幕', () => {
    window.localStorage.setItem(DRAWER_WIDTH_KEY, 'wide');
    render(<BillDetailDrawer open billId={7} queue={null} onClose={() => {}} />);
    expect(screen.getByTestId('mywork-drawer').getAttribute('data-width')).toBe('full');
  });
});

describe('原檔預覽工具列', () => {
  beforeEach(() => {
    (URL as any).createObjectURL = vi.fn(() => 'blob:x');
    (URL as any).revokeObjectURL = vi.fn();
  });
  it('放大時縮放層與框一起等比，按工具列不會開彈窗；「放大檢視」仍開原彈窗', async () => {
    vi.mocked(energyHttp.get).mockResolvedValue({ data: new Blob(['x'], { type: 'image/png' }), headers: {} } as any);
    render(
      <SourcePreviewFrame
        label="原檔"
        attachmentId={5}
        boxes={[{ field: 'totalAmount', page: 0, x: 0.5, y: 0.25, width: 0.2, height: 0.05 } as any]}
        focusField="totalAmount"
      />,
    );
    await waitFor(() => expect(screen.getByTestId('source-preview').getAttribute('data-loaded')).toBe('1'));
    const layer = () => screen.getByTestId('source-zoom-layer');
    expect(layer().style.width).toBe('100%');
    fireEvent.click(screen.getByTestId('source-zoom-in'));
    fireEvent.click(screen.getByTestId('source-zoom-in'));
    expect(screen.getByTestId('source-preview').getAttribute('data-zoom')).toBe('1.5');
    expect(screen.getByTestId('source-zoom-level').textContent).toBe('150%');
    expect(layer().style.width).toBe('150%');
    // 框是縮放層裡的相對座標：放大後百分比不變，跟著同一層等比。
    const box = screen.getByTestId('source-box');
    expect(layer().contains(box)).toBe(true);
    expect(screen.queryByTestId('source-preview-zoom')).toBeNull();
    // 放大狀態下點框本身也不開彈窗（留給捲動閱讀）。
    fireEvent.click(screen.getByTestId('source-preview'));
    expect(screen.queryByTestId('source-preview-zoom')).toBeNull();
    fireEvent.click(screen.getByTestId('source-zoom-fit'));
    expect(layer().style.width).toBe('100%');
    expect(screen.getByTestId('source-zoom-out')).toHaveProperty('disabled', true);
    fireEvent.click(screen.getByTestId('source-preview-open-zoom'));
    expect(await screen.findByTestId('source-preview-zoom')).toBeTruthy();
  });
});
