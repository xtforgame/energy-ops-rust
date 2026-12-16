import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { energyHttp } from '@/api/energy';
import type { SiteReadiness } from '../SiteLanes';
import { SiteTaskPanel } from './SiteTaskPanel';
import { RentCodeCards } from './ContractTask';
import { nextOpenStep, progressCount, stepForTask, stepsDone } from './wizardSteps';

vi.mock('@/api/energy', () => ({ energyHttp: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn() }, energyBase: () => '/api/test' }));
vi.mock('@/platform/selection/store', () => ({ useSelection: () => ({ organizationId: 2 }) }));
beforeEach(() => vi.resetAllMocks());
afterEach(cleanup);

const lane = (over: any = {}) => ({ state: 'todo', label: '要補', text: '還沒有地主與合約。', next: { owner: 'builder', task: 'landowner', taskLabel: null }, flags: [], missing: [], actions: [], ...over });
const site = (ctx: any = {}, over: any = {}): SiteReadiness => ({
  stationId: 901, name: '示範漁電案場 A', projectCode: null, enabled: true, onboarding: null,
  bill: lane({ state: 'ready', label: '可以', text: '可收單送審。', handoff: { state: 'todo', label: '缺 1 項', text: '', missing: [{ key: 'companyCode', label: 'EasyFlow 公司代碼' }] } }) as any,
  rent: lane() as any, context: { owners: [], allocationOwnerIds: [], ...ctx }, ...over,
});

describe('步驟完成度（建檔 N/5）', () => {
  it('只建案場：1/5；有地主 2/5；有合約 3/5；規則確認 4/5；EasyFlow 齊 5/5', () => {
    expect(progressCount(site())).toBe(1);
    expect(progressCount(site({ allocationOwnerIds: [1] }))).toBe(2);
    expect(progressCount(site({ allocationOwnerIds: [1], contract: { id: 1, rentCalcCode: 'R-B' } }))).toBe(3);
    expect(progressCount(site({ allocationOwnerIds: [1], contract: { id: 1, rentCalcCode: 'R-B' }, ruleStatus: 'confirmed' }))).toBe(4);
    const full = site({ allocationOwnerIds: [1], contract: { id: 1, rentCalcCode: 'R-B' }, ruleStatus: 'confirmed' });
    (full.bill as any).handoff.missing = [];
    expect(progressCount(full)).toBe(5);
  });
  it('合約 R-0：租金規則這步視為完成', () => {
    expect(stepsDone(site({ allocationOwnerIds: [1], contract: { id: 1, rentCalcCode: 'R-0' } }))[3]).toBe(true);
  });
  it('任務對應步驟；略過的步驟不算「下一步」', () => {
    expect([stepForTask('landowner'), stepForTask('allocation'), stepForTask('contract'), stepForTask('rentRule'), stepForTask('easyflow'), stepForTask('billCode')]).toEqual([2, 2, 3, 4, 5, null]);
    expect(nextOpenStep(site(), new Set(), 2)).toBe(2);
    expect(nextOpenStep(site(), new Set([2]), 2)).toBe(3);
  });
});

const openPanel = (item: SiteReadiness, task: any) => render(
  <MemoryRouter>
    <SiteTaskPanel base="/api/test" task={{ item, action: { owner: 'builder', task, label: 'x', lane: 'rent' } }} onClose={() => {}} onChanged={() => {}} />
  </MemoryRouter>,
);

describe('5 步直線 Wizard', () => {
  it('從列表點「補合約」直接開到第 3 步：第 1 步打勾、第 3 步高亮，合約租金類型是卡片', async () => {
    vi.mocked(energyHttp.get).mockResolvedValue({ data: [] } as any);
    openPanel(site({ allocationOwnerIds: [7], owners: [{ id: 7, name: '示範地主（測試）' }] }), 'contract');
    expect(screen.getByTestId('wizard-stepper')).toBeTruthy();
    expect(screen.getByTestId('wizard-step-1').getAttribute('data-state')).toBe('done');
    expect(screen.getByTestId('wizard-step-2').getAttribute('data-state')).toBe('done');
    expect(screen.getByTestId('wizard-step-3').getAttribute('data-state')).toBe('current');
    expect(screen.getByTestId('task-contract')).toBeTruthy();
    expect(screen.getByTestId('contract-rent-card-R-0')).toBeTruthy();
    expect(screen.getByTestId('wizard-back')).toBeTruthy();
    expect(screen.getByTestId('wizard-skip')).toBeTruthy();
    expect(screen.getByTestId('contract-save').textContent).toBe('儲存並下一步 →');
  });
  it('第 2 步：明確的「業主自建／無地主，跳過此步 →」，按了進第 3 步且不寫資料', async () => {
    vi.mocked(energyHttp.get).mockResolvedValue({ data: [] } as any);
    openPanel(site(), 'landowner');
    const skip = screen.getByTestId('wizard-skip');
    expect(skip.textContent).toBe('業主自建／無地主，跳過此步 →');
    fireEvent.click(skip);
    expect(await screen.findByTestId('task-contract')).toBeTruthy();
    expect(screen.getByTestId('wizard-step-2').getAttribute('data-state')).toBe('skipped');
    expect(energyHttp.post).not.toHaveBeenCalled();
  });
  it('合約 R-0：第 4 步標示不需設定租金規則，可前進到第 5 步', async () => {
    vi.mocked(energyHttp.get).mockResolvedValue({ data: { easyflowDefaults: {} } } as any);
    openPanel(site({ allocationOwnerIds: [7], owners: [{ id: 7, name: '甲' }], contract: { id: 3, contractNo: 'DEMO-1', validFrom: '2026-12-01', rentCalcCode: 'R-0' } }), 'rentRule');
    expect(screen.getByTestId('wizard-rule-na').textContent).toContain('R-0');
    fireEvent.click(screen.getByTestId('wizard-rule-na-next'));
    expect(await screen.findByTestId('task-easyflow')).toBeTruthy();
    expect(screen.getByTestId('wizard-readiness')).toBeTruthy();
    expect(screen.getByTestId('wizard-skip').textContent).toBe('略過，直接完成');
  });
  it('第 5 步略過 → 收尾畫面：完成並查看案場／返回清單', async () => {
    vi.mocked(energyHttp.get).mockResolvedValue({ data: { easyflowDefaults: {} } } as any);
    openPanel(site({ allocationOwnerIds: [7], owners: [{ id: 7, name: '甲' }], contract: { id: 3, contractNo: 'DEMO-1', validFrom: '2026-12-01', rentCalcCode: 'R-A' } }), 'easyflow');
    fireEvent.click(screen.getByTestId('wizard-skip'));
    expect(await screen.findByTestId('wizard-finish')).toBeTruthy();
    expect(screen.getByTestId('wizard-open-station')).toBeTruthy();
    expect(screen.getByTestId('wizard-back-to-list')).toBeTruthy();
    expect(screen.queryByTestId('wizard-save-exit')).toBeNull();
  });
  it('先存檔離開：存完就關，不接下一步', async () => {
    vi.mocked(energyHttp.get).mockImplementation(async (url: string) => (url.endsWith('/station-readiness') ? { data: { items: [site({ allocationOwnerIds: [7] })] } } : { data: { easyflowDefaults: {} } }) as any);
    vi.mocked(energyHttp.put).mockResolvedValue({ data: {} } as any);
    const onClose = vi.fn();
    render(<MemoryRouter><SiteTaskPanel base="/api/test" task={{ item: site(), action: { owner: 'builder', task: 'easyflow', label: 'x', lane: 'bill' } }} onClose={onClose} onChanged={() => {}} /></MemoryRouter>);
    fireEvent.click(screen.getByTestId('wizard-save-exit'));
    await waitFor(() => expect(energyHttp.put).toHaveBeenCalled());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });
  it('先存檔離開存失敗後，改按主按鈕存成功 → 進下一步，不被誤關（卡 20261216-0757，MPW76 審查建議 1）', async () => {
    vi.mocked(energyHttp.get).mockImplementation(async (url: string) => (url.endsWith('/station-readiness') ? { data: { items: [site({ allocationOwnerIds: [7] })] } } : { data: { easyflowDefaults: {} } }) as any);
    vi.mocked(energyHttp.put).mockRejectedValueOnce({ response: { status: 500, data: { error: { code: 'boom' } } } }).mockResolvedValue({ data: {} } as any);
    const onClose = vi.fn();
    render(<MemoryRouter><SiteTaskPanel base="/api/test" task={{ item: site(), action: { owner: 'builder', task: 'easyflow', label: 'x', lane: 'bill' } }} onClose={onClose} onChanged={() => {}} /></MemoryRouter>);
    fireEvent.click(screen.getByTestId('wizard-save-exit'));
    await waitFor(() => expect(energyHttp.put).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 30));
    expect(onClose).not.toHaveBeenCalled();
    const btns = document.querySelectorAll<HTMLButtonElement>('[data-testid="wizard-footer"] [data-wizard-task="1"]:not([disabled])');
    fireEvent.click(btns[btns.length - 1]);
    await waitFor(() => expect(energyHttp.put).toHaveBeenCalledTimes(2));
    expect(await screen.findByTestId('wizard-finish')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });
  it('補電費代號不屬於 5 步：照舊獨立面板', () => {
    vi.mocked(energyHttp.get).mockReturnValue(new Promise(() => {}) as any);
    openPanel(site({ contract: { id: 3 } }), 'billCode');
    expect(screen.queryByTestId('wizard-stepper')).toBeNull();
    expect(screen.getByTestId('task-bill-code')).toBeTruthy();
  });
});

describe('第 4 步用租金規則頁同一套表單（審查第 1 次）', () => {
  it('分 3 階段、有稅額處理與存草稿；未填就下一階段會被擋下', async () => {
    sessionStorage.clear();
    const it0 = site({ allocationOwnerIds: [7], owners: [{ id: 7, name: '甲' }], contract: { id: 3, contractNo: 'DEMO-1', validFrom: '2026-12-01', rentCalcCode: 'R-B', landownerIds: [7] } });
    vi.mocked(energyHttp.get).mockImplementation(async (url: string) => (url.endsWith('/station-readiness')
      ? { data: { canManage: true, items: [it0] } }
      : url.endsWith('/rent-rules') ? { data: { canManage: true, items: [] } } : { data: [] }) as any);
    openPanel(it0, 'rentRule');
    expect((await screen.findByTestId('rr-progress')).textContent).toContain('共 3 階段');
    expect(screen.getByTestId('rr-field-taxMode')).toBeTruthy();
    expect(screen.getByTestId('rr-save-draft').textContent).toBe('先存待確認 →');
    expect(screen.getByTestId('wizard-step-4').getAttribute('data-state')).toBe('current');
    fireEvent.click(screen.getByTestId('rr-next'));
    expect(await screen.findByTestId('rr-msg')).toBeTruthy();
    expect(screen.getByTestId('rr-progress').textContent).toContain('第 1 階段');
    expect(energyHttp.post).not.toHaveBeenCalled();
  });
});

describe('合約租金類型卡片', () => {
  it('六張卡（R-A～R-D、R-0、還不知道），單選', () => {
    const on = vi.fn();
    render(<RentCodeCards value="R-B" onChange={on} />);
    expect(screen.getAllByRole('radio')).toHaveLength(6);
    expect(screen.getByTestId('contract-rent-card-R-B').getAttribute('aria-checked')).toBe('true');
    expect(screen.getByTestId('contract-rent-code').getAttribute('data-value')).toBe('R-B');
    fireEvent.click(screen.getByTestId('contract-rent-card-R-0'));
    expect(on).toHaveBeenCalledWith('R-0');
  });
});
