import * as React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { energyHttp } from '@/api/energy';
import { REVIEW_SPLIT_KEY, ReviewSplitToggle, reviewGridSx, useReviewSplit } from './reviewLayout';
import { SourcePreviewFrame, stepSourceZoom, SOURCE_PREVIEW_MAX_HEIGHT } from './shared';
import BillDetailDrawer, { DRAWER_WIDTH_KEY, drawerPaperSx } from './BillDetailDrawer';

vi.mock('react-admin', async (importOriginal) => ({ ...(await importOriginal<any>()), useTranslate: () => (k: string) => k, usePermissions: () => ({ permissions: [] }) }));
vi.mock('@/api/energy', () => ({ energyHttp: { get: vi.fn() }, attachmentDownloadUrl: (id: number) => `/att/${id}` }));
vi.mock('@/platform/selection/store', () => ({ useSelectedOrgId: () => 1 }));
vi.mock('./BillDetailBody', () => ({ default: ({ billId }: any) => <div data-testid="body">{billId}</div> }));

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
  it('預設原檔優先 58/42，切 68/32 記在 localStorage，重開沿用', () => {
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
  it('窄容器單欄、640 起雙欄、1000 起依比例；左欄原檔優先', () => {
    const std: any = reviewGridSx('std');
    expect(std.display).toBe('block');
    expect(std['@container (min-width: 640px)'].display).toBe('grid');
    expect(std['@container (min-width: 1000px)'].gridTemplateColumns).toBe('minmax(0, 58fr) minmax(400px, 42fr)');
    expect((reviewGridSx('wide') as any)['@container (min-width: 1000px)'].gridTemplateColumns).toBe('minmax(0, 68fr) minmax(360px, 32fr)');
  });
});

describe('單據抽屜寬度', () => {
  it('預設大畫面（桌面 92vw、手機 100vw），一鍵切回 56% 並記住；佇列進度與關閉鍵都在', () => {
    expect(drawerPaperSx('wide')).toMatchObject({ width: { xs: '100vw', md: '92vw' } });
    expect(drawerPaperSx('side')).toMatchObject({ width: { xs: '100vw', md: '56%' } });
    render(<BillDetailDrawer open billId={7} queue={{ index: 2, total: 5 } as any} onClose={() => {}} />);
    expect(screen.getByTestId('mywork-drawer').getAttribute('data-width')).toBe('wide');
    expect(screen.getByTestId('drawer-progress').textContent).toBe('energy.myWork.queueProgress');
    expect(screen.getByTestId('drawer-close')).toBeTruthy();
    fireEvent.click(screen.getByTestId('drawer-width-toggle'));
    expect(screen.getByTestId('mywork-drawer').getAttribute('data-width')).toBe('side');
    expect(window.localStorage.getItem(DRAWER_WIDTH_KEY)).toBe('side');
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
