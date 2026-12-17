import * as React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { energyHttp } from '@/api/energy';
import { ReviewWorkbench, WorkbenchBar } from './reviewLayout';
import { SourcePreviewFrame } from './shared';
import FieldDiffGrid from './FieldDiffGrid';
import BillDetailBody from './BillDetailBody';

vi.mock('react-admin', async (importOriginal) => ({
  ...(await importOriginal<any>()),
  useTranslate: () => (k: string, o?: any) => (o && typeof o === 'object' && 'name' in o ? `${k}:${o.name}` : k),
  useNotify: () => vi.fn(),
  usePermissions: () => ({ permissions: [] }),
}));
vi.mock('@/api/energy', () => ({
  energyHttp: { get: vi.fn(), post: vi.fn(), patch: vi.fn() },
  energyBase: () => '/e',
  attachmentDownloadUrl: (id: number) => `/att/${id}`,
  uploadViaStorage: vi.fn(),
}));
vi.mock('@/platform/selection/store', () => ({ useSelectedOrgId: () => 1, useSelection: () => ({ organizationId: 1 }) }));
vi.mock('./FlowGraph', () => ({ default: () => <div data-testid="flow-graph" /> }));
vi.mock('./EasyFlowApplication', () => ({ default: () => null }));
vi.mock('./RentPaymentPreview', () => ({ default: () => null }));

const setWidth = (w: number) => { (window as any).innerWidth = w; };
let restoreWidth = 1024;
beforeEach(() => { window.localStorage.clear(); restoreWidth = window.innerWidth; });
afterEach(() => { cleanup(); vi.resetAllMocks(); vi.restoreAllMocks(); setWidth(restoreWidth); });

const Bench: React.FC = () => (
  <div style={{ height: 600 }}>
    <ReviewWorkbench
      split="std"
      header={({ phone }) => <WorkbenchBar left={<span data-testid="hdr">{phone ? 'phone' : 'desk'}</span>} />}
      source={<div data-testid="src">紙</div>}
      panes={[
        { key: 'fields', label: '校對欄位', body: <div data-testid="p-fields">欄位</div>, footer: <button type="button">存</button> },
        { key: 'flow', label: '流程與簽核', body: <div data-testid="p-flow">流程</div> },
        { key: 'extras', label: '附件', body: <div data-testid="p-extras">附件</div> },
      ]}
      phoneGroups={[
        { key: 'fields', label: '校對欄位', panes: ['fields'] },
        { key: 'other', label: '流程與其他', panes: ['flow', 'extras'] },
      ]}
    />
  </div>
);

describe('校對工作台骨架', () => {
  it('桌機：右欄三個分頁用 CSS 切換，內容全部保持掛載', () => {
    setWidth(1440);
    render(<Bench />);
    expect(screen.getByTestId('hdr').textContent).toBe('desk');
    expect(screen.getByTestId('review-workbench').getAttribute('data-layout')).toBe('desk');
    expect(screen.getByTestId('review-split').getAttribute('data-split')).toBe('std');
    // 三頁都在 DOM 裡（探針不因切頁消失），只有第一頁 active
    ['fields', 'flow', 'extras'].forEach((k) => expect(screen.getByTestId(`review-pane-${k}`)).toBeTruthy());
    expect(screen.getByTestId('review-pane-fields').getAttribute('data-active')).toBe('1');
    expect(screen.getByTestId('review-pane-flow').getAttribute('data-active')).toBe('0');
    fireEvent.click(screen.getByTestId('review-pane-tab-flow'));
    expect(screen.getByTestId('review-pane-flow').getAttribute('data-active')).toBe('1');
    expect(screen.getByTestId('review-pane-fields').getAttribute('data-active')).toBe('0');
    expect(screen.getByTestId('p-fields')).toBeTruthy();
    // 底列屬於那一頁
    expect(within(screen.getByTestId('review-pane-footer-fields')).getByText('存')).toBeTruthy();
    expect(screen.queryByTestId('review-phone-tabs')).toBeNull();
  });

  it('手機（< 768）：分段 [原檔預覽｜校對欄位｜流程與其他]，流程與其他同時顯示兩頁', () => {
    setWidth(390);
    render(<Bench />);
    expect(screen.getByTestId('hdr').textContent).toBe('phone');
    expect(screen.queryByTestId('review-pane-tabs')).toBeNull();
    const tabs = within(screen.getByTestId('review-phone-tabs')).getAllByRole('button').map((b) => b.textContent);
    expect(tabs).toEqual(['原檔預覽', '校對欄位', '流程與其他']);
    fireEvent.click(screen.getByTestId('review-phone-tab-other'));
    expect(screen.getByTestId('review-pane-flow').getAttribute('data-active')).toBe('1');
    expect(screen.getByTestId('review-pane-extras').getAttribute('data-active')).toBe('1');
    expect(screen.getByTestId('review-pane-fields').getAttribute('data-active')).toBe('0');
    fireEvent.click(screen.getByTestId('review-phone-tab-fields'));
    expect(screen.getByTestId('review-pane-fields').getAttribute('data-active')).toBe('1');
  });
});

describe('原檔舞台（fill 模式）', () => {
  beforeEach(() => {
    (URL as any).createObjectURL = vi.fn(() => 'blob:x');
    (URL as any).revokeObjectURL = vi.fn();
  });
  const boxes = [
    { field: 'customerNumberRaw', page: 0, x: 0.1, y: 0.1, width: 0.2, height: 0.05 },
    { field: 'totalAmount', page: 0, x: 0.5, y: 0.8, width: 0.2, height: 0.05 },
  ] as any;

  it('標註開關在工具列裡（不浮在紙上），插槽與全螢幕鈕都在同一列；Ctrl＋滾輪縮放', async () => {
    vi.mocked(energyHttp.get).mockResolvedValue({ data: new Blob(['x'], { type: 'image/png' }), headers: {} } as any);
    render(<div style={{ height: 800 }}><SourcePreviewFrame fill label="原檔" attachmentId={5} boxes={boxes} toolbarExtra={<button type="button" data-testid="slot">slot</button>} /></div>);
    await waitFor(() => expect(screen.getByTestId('source-preview').getAttribute('data-loaded')).toBe('1'));
    const bar = screen.getByTestId('source-doc-toolbar');
    expect(bar.contains(screen.getByTestId('source-boxes-toggle'))).toBe(true);
    expect(bar.contains(screen.getByTestId('slot'))).toBe(true);
    expect(bar.contains(screen.getByTestId('source-preview-open-zoom'))).toBe(true);
    expect(bar.contains(screen.getByTestId('source-zoom-in'))).toBe(true);
    // 舞台上沒有浮動標題
    expect(within(screen.getByTestId('source-preview')).queryByText('原檔')).toBeNull();
    const stage = screen.getByTestId('source-preview');
    act(() => { stage.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, ctrlKey: true, bubbles: true, cancelable: true })); });
    expect(stage.getAttribute('data-zoom')).toBe('1.25');
    act(() => { stage.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, metaKey: true, bubbles: true, cancelable: true })); });
    expect(stage.getAttribute('data-zoom')).toBe('1');
    // 沒按 Ctrl／Cmd：照常捲動，不縮放
    act(() => { stage.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true })); });
    expect(stage.getAttribute('data-zoom')).toBe('1');
  });

  it('點右邊欄位（focusField 變了）→ 紅框平滑捲到舞台中央', async () => {
    vi.mocked(energyHttp.get).mockResolvedValue({ data: new Blob(['x'], { type: 'image/png' }), headers: {} } as any);
    const scrollBy = vi.fn();
    (HTMLElement.prototype as any).scrollBy = scrollBy;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.dataset.testid === 'source-box' && this.dataset.field === 'totalAmount') return { left: 900, top: 1500, width: 100, height: 20, right: 1000, bottom: 1520, x: 900, y: 1500, toJSON() {} } as DOMRect;
      return { left: 0, top: 100, width: 800, height: 900, right: 800, bottom: 1000, x: 0, y: 100, toJSON() {} } as DOMRect;
    });
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(900);
    const { rerender } = render(<SourcePreviewFrame fill label="原檔" attachmentId={5} boxes={boxes} focusField={null} />);
    await waitFor(() => expect(screen.getByTestId('source-preview').getAttribute('data-loaded')).toBe('1'));
    rerender(<SourcePreviewFrame fill label="原檔" attachmentId={5} boxes={boxes} focusField="totalAmount" />);
    await waitFor(() => expect(scrollBy).toHaveBeenCalled());
    // 框中心 (950, 1510) − 舞台可視中心 (400, 550) = (550, 960)
    expect(scrollBy).toHaveBeenLastCalledWith({ left: 550, top: 960, behavior: 'smooth' });
    delete (HTMLElement.prototype as any).scrollBy;
  });

  it('沒有原檔：舞台中央是空態與呼叫端給的補傳鈕', () => {
    render(<SourcePreviewFrame fill label="原檔" attachmentId={null} emptyExtra={<button type="button" data-testid="review-upload-source">上傳原檔</button>} />);
    const empty = screen.getByTestId('source-preview-empty');
    expect(within(empty).getByTestId('review-upload-source')).toBeTruthy();
    expect(screen.queryByTestId('source-zoom-in')).toBeNull();
  });
});

describe('FieldDiffGrid 窄容器卡片列', () => {
  const props = {
    fields: ['customerNumberRaw', 'totalAmount'],
    ocrExtracted: { customerNumber: '00-11', totalAmount: 123 },
    changedFields: ['totalAmount'],
    draft: { customerNumberRaw: '00-11', totalAmount: '124' },
    onChange: vi.fn(),
    editable: true,
    rowTestId: 'review-field',
    inputTestId: (f: string) => `final-${f}`,
    ocrTestId: 'ocr-value',
  };
  it('量不到寬度（或夠寬）走表格', () => {
    render(<FieldDiffGrid {...props} />);
    expect(screen.getAllByTestId('review-field')[0].tagName).toBe('TR');
  });
  it('< 520px 改卡片：testid 不變、辨識值與最終值都在、可編輯', () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(360);
    const onFocus = vi.fn();
    render(<FieldDiffGrid {...props} onFocusField={onFocus} focusedField="totalAmount" />);
    const rows = screen.getAllByTestId('review-field');
    expect(rows).toHaveLength(2);
    expect(rows[0].tagName).toBe('DIV');
    expect(rows[0].closest('[data-layout]')?.getAttribute('data-layout')).toBe('cards');
    expect(rows[1].getAttribute('data-changed')).toBe('1');
    expect(rows[1].getAttribute('data-focused')).toBe('1');
    expect(within(rows[1]).getByTestId('ocr-value').textContent).toBe('123');
    expect(within(rows[1]).getByTestId('final-totalAmount').textContent).toBe('124');
    expect(within(rows[1]).getByText('energy.bills.corrected')).toBeTruthy();
    fireEvent.click(rows[0]);
    expect(onFocus).toHaveBeenCalledWith('customerNumberRaw');
    fireEvent.click(screen.getByTestId('review-field-edit'));
    const input = screen.getByTestId('final-totalAmount') as HTMLInputElement;
    expect(input.tagName).toBe('INPUT');
    fireEvent.change(input, { target: { value: '125' } });
    expect(props.onChange).toHaveBeenCalledWith('totalAmount', '125');
  });
});

describe('單據校對：唯一頂部列', () => {
  const bill = {
    id: 7, stationId: 3, customerNumberRaw: '00-60-1600-79-5', sourceAttachmentId: null,
    ingest: { batchId: 9, itemId: 11, originalFilename: 'demo.pdf', attachmentId: null, submittedAt: '2026-12-16T00:00:00Z', submittedByName: '示範' },
    ocrRaw: {}, ocrExtracted: {}, reviewStatus: 'unreviewed', changedFields: [],
    station: { id: 3, name: '示範一號案場', customerNumber: '00-60-1600-79-5' },
    contractId: 5, contractNo: 'CT-1', executions: [], businessKey: 'k', mode: 'intake', modeReason: null,
    canEditSubject: true, canAddAttachment: true, binding: { bound: true, flows: [{ workflowKey: 'billApproval', workflowName: '電費單核可', version: 2 }] },
  };
  beforeEach(() => {
    vi.mocked(energyHttp.get).mockImplementation(async (url: string) => {
      if (url === '/e/bills/7') return { data: bill } as any;
      return { data: [] } as any;
    });
  });

  it('案場名只印一次（就是麵包屑）、送審鈕在頂部列、抽屜控制項併入、沒有桌機擋板', async () => {
    setWidth(1920);
    const onClose = vi.fn(); const onToggle = vi.fn();
    render(
      <MemoryRouter>
        <BillDetailBody billId={7} chrome={{ progress: '第 2 / 5 筆', width: 'full', onToggleWidth: onToggle, onClose }} />
      </MemoryRouter>,
    );
    const header = await screen.findByTestId('review-header');
    expect(header.textContent!.split('示範一號案場').length - 1).toBe(1);
    expect(within(header).getByTestId('review-open-station').textContent).toBe('示範一號案場');
    expect(within(header).getByTestId('review-submit')).toBeTruthy();
    expect(within(header).getByTestId('drawer-progress').textContent).toBe('第 2 / 5 筆');
    expect(within(header).getByTestId('bill-contract-no').textContent).toBe('CT-1');
    expect(within(header).getByTestId('bill-open-batch').textContent).toBe('來源送件');
    fireEvent.click(within(header).getByTestId('drawer-width-toggle'));
    expect(onToggle).toHaveBeenCalled();
    fireEvent.click(within(header).getByTestId('drawer-close'));
    expect(onClose).toHaveBeenCalled();
    expect(screen.queryByText('energy.review.desktopOnly')).toBeNull();
    // 全頁只有一顆送審鈕；流程分頁說明下一步
    expect(screen.getAllByTestId('review-submit')).toHaveLength(1);
    expect(within(screen.getByTestId('review-pane-flow')).getByTestId('review-no-execution')).toBeTruthy();
    // 校對欄位分頁的固定底列
    const footer = screen.getByTestId('review-pane-footer-fields');
    expect(within(footer).getByTestId('review-save')).toBeTruthy();
    expect(within(footer).getByTestId('review-mark')).toBeTruthy();
    // 正常單據沒有警示條（警示條是頂部列與雙欄之間的那幾條）
    ['no-contract-warning', 'no-binding-warning', 'review-no-business-key', 'review-needs-match', 'review-route-changed']
      .forEach((id) => expect(screen.queryByTestId(id)).toBeNull());
  });

  it('天能缺少原單時直接指出流程關聯，無須切換分頁', async () => {
    setWidth(1920);
    vi.mocked(energyHttp.get).mockImplementation(async (url: string) => {
      if (url === '/e/bills/7') return {data:{...bill,mode:'act',executions:[{id:20,status:'running',workflowKey:'retailer-bill-data-review'}]}} as any;
      if (url.endsWith('/actions')) return {data:{requirements:[{type:'attachment',category:'taipowerNotice',met:false}]}} as any;
      return {data:[]} as any;
    });
    render(<MemoryRouter><BillDetailBody billId={7} /></MemoryRouter>);
    expect((await screen.findByTestId('review-required-warning')).textContent).toContain('天能電費單原檔');
  });

  it('審核完成提供同批下一筆入口', async () => {
    setWidth(1920);
    vi.mocked(energyHttp.get).mockImplementation(async (url:string) => {
      if(url==='/e/bills/7')return {data:{...bill,mode:'view',executions:[{id:20,status:'completed'}]}} as any;
      if(url.endsWith('/ingest-batches/9'))return {data:{items:[{subjectType:'energyBill',subjectId:8,executionId:21,status:'submitted',approvalState:'pending'}]}} as any;
      return {data:[]} as any;
    });
    render(<MemoryRouter><BillDetailBody billId={7} /></MemoryRouter>);
    fireEvent.click(await screen.findByText('同批下一筆待審'));
    await waitFor(()=>expect(energyHttp.get).toHaveBeenCalledWith('/e/ingest-batches/9'));
  });

  it('審查 1-1：未認領時頂部列有〔認領〕，流程分頁的 review-actions 裡也有一顆可按（不是空的動作列）', async () => {
    setWidth(1920);
    vi.mocked(energyHttp.get).mockImplementation(async (url: string) => {
      if (url === '/e/bills/7') return { data: { ...bill, mode: 'act', executions: [{ id: 20, status: 'running', workflowKey: 'billApproval' }] } } as any;
      if (url === '/e/executions/20/actions') return { data: { availableActions: [], claimable: true, claimedByMe: false, requirements: [] } } as any;
      if (url === '/e/executions/20') return { data: { tasks: [{ id: 5, state: 'ready' }] } } as any;
      return { data: [] } as any;
    });
    render(<MemoryRouter><BillDetailBody billId={7} /></MemoryRouter>);
    const header = await screen.findByTestId('review-header');
    await waitFor(() => expect(within(header).getByTestId('review-claim')).toBeTruthy());
    // 全頁只有一顆 review-claim（頂部列）；動作列裡另一顆用自己的 testid
    expect(screen.getAllByTestId('review-claim')).toHaveLength(1);
    const actions = screen.getByTestId('review-actions');
    const buttons = Array.from(actions.querySelectorAll('button')).map((b) => b.textContent ?? '');
    expect(buttons.some((t) => t.includes('energy.myWork.claimAndStart'))).toBe(true);
    expect(within(actions).getByTestId('review-claim-inline')).toBeTruthy();
  });

  it('審查 1-2：[role=tab] 只屬於「附件｜稽核｜血緣｜應付」子頁籤 —— 第 0 個是附件、第一個含「應付」的是應付紀錄', async () => {
    setWidth(1920);
    render(<MemoryRouter><BillDetailBody billId={7} /></MemoryRouter>);
    await screen.findByTestId('review-header');
    const tabs = Array.from(document.querySelectorAll('[role="tab"]')) as HTMLElement[];
    expect(tabs).toHaveLength(4);
    expect(tabs[0].textContent).toContain('energy.review.tabAttachments');
    const payout = tabs.find((t) => /應付|Payout/i.test(t.textContent ?? ''));
    expect(payout?.textContent).toContain('energy.review.tabPayouts');
    // 右欄三個分頁是按鈕組（aria-pressed），不是 role=tab
    expect(screen.getByTestId('review-pane-tab-extras').getAttribute('role')).not.toBe('tab');
    expect(screen.getByTestId('review-pane-tab-extras').getAttribute('aria-pressed')).toBe('false');
  });

  it('沒指認案場：單行警示條帶指認鈕，送審鈕停用', async () => {
    setWidth(1920);
    vi.mocked(energyHttp.get).mockImplementation(async (url: string) => (url === '/e/bills/7'
      ? { data: { ...bill, stationId: null, station: null, contractId: null } } as any
      : { data: [] } as any));
    render(<MemoryRouter><BillDetailBody billId={7} /></MemoryRouter>);
    const alert = await screen.findByTestId('review-needs-match');
    expect(within(alert).getByTestId('review-match-station')).toBeTruthy();
    expect((screen.getByTestId('review-submit') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByTestId('review-open-station')).toBeNull();
  });
});
