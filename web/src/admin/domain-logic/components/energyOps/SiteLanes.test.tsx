import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { energyHttp } from '@/api/energy';
import { LaneDetail, MobileSiteRow, laneSentence, myActions, turnText, type SiteReadiness } from './SiteLanes';
import { RentRuleTask } from './siteTasks/RentRuleTask';
import { ContractTask } from './siteTasks/ContractTask';
import { BillCodeTask, billCodesBody } from './siteTasks/BillCodeTask';
import { SiteTaskPanel } from './siteTasks/SiteTaskPanel';
import { MemoryRouter } from 'react-router-dom';

vi.mock('@/api/energy', () => ({ energyHttp: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn() }, energyBase: () => '/api/test' }));
beforeEach(() => vi.resetAllMocks());
afterEach(cleanup);

const lane = (over: any = {}) => ({ state: 'todo', label: '要補', text: '建立案場租金規則（合約 R-B）。', next: { owner: 'builder', task: 'rentRule', taskLabel: '建立租金規則' }, flags: [], missing: [], actions: [{ owner: 'builder', task: 'rentRule', label: '建立租金規則' }], ...over });
const site = (over: any = {}): SiteReadiness => ({
  stationId: 247, name: '標竿案場', projectCode: '112WJC0033', enabled: true, onboarding: null,
  bill: lane({ text: '可收單送審；付款交接缺 5 項。', actions: [{ owner: 'builder', task: 'easyflow', label: '補 EasyFlow 預設' }],
    collect: { state: 'ready', label: '可以', text: '' }, handoff: { state: 'todo', label: '缺 5 項', short: 'EasyFlow 公司代碼、付款類 4 欄', text: '', missing: [] },
    autoFlow: { text: '', missing: [{ key: 'billCode', label: '電費代號' }] } }) as any,
  rent: lane() as any,
  context: { contract: { id: 9, contractNo: 'ASSET:112WJC0033:R36', validFrom: '2022-01-27', validTo: '2043-01-17', rentCalcCode: 'R-B', landownerIds: [10] },
    owners: [{ id: 10, name: '出租方甲' }], allocationOwnerIds: [10], payeeUnverified: false },
  ...over,
});

describe('兩條線呈現與依權限給動作', () => {
  it('管理者拿到建檔任務；收單人只拿到待指認；唯讀沒有按鈕', () => {
    const it0 = site({ bill: { ...site().bill, actions: [{ owner: 'collector', task: 'pendingMatch', label: '看待指認電費單' }, { owner: 'builder', task: 'easyflow', label: '補 EasyFlow 預設' }] } });
    expect(myActions(it0, { canManage: true, canAct: true }).map((a) => a.task)).toEqual(['rentRule', 'pendingMatch', 'easyflow']);
    expect(myActions(it0, { canManage: false, canAct: true }).map((a) => a.task)).toEqual(['pendingMatch']);
    expect(myActions(it0, { canManage: false, canAct: false })).toEqual([]);
  });
  it('建檔中的案場先給建檔進度那一步', () => {
    const it0 = site({ onboarding: { step: 2, of: 3, text: '建檔第 2 步：補地主', task: 'landowner' } });
    expect(myActions(it0, { canManage: true, canAct: false })[0]).toMatchObject({ task: 'landowner', lane: 'onboarding', label: '補地主' });
  });
  it('輪到誰：兩條線不同人時各寫一次', () => {
    expect(turnText(site())).toBe('建檔人員');
    expect(turnText(site({ rent: lane({ state: 'waitOthers', next: { owner: 'asset', task: null, taskLabel: null } }) }))).toBe('建檔人員（電費）、資產管理（租金）');
  });
  it('狀態一定有文字；電費分收單送審、付款交接、自動流程三行；受款人待核實不重複', () => {
    render(<><LaneDetail lane={site().bill} kind="bill" testId="b" />
      <LaneDetail lane={lane({ state: 'waitOthers', label: '等別人', text: '受款人待核實：合約出租方與土地所有權人不是同一批人。', flags: [{ key: 'payeeUnverified', label: '受款人待核實', detail: '合約出租方：甲；分配表土地所有權人：乙。' }] }) as any} kind="rent" testId="r" /></>);
    expect(screen.getByText('要補')).toBeTruthy();
    expect(screen.getByTestId('lane-bill-collect').textContent).toBe('收單送審：可以');
    expect(screen.getByTestId('lane-bill-handoff').textContent).toBe('付款交接：缺 5 項（EasyFlow 公司代碼、付款類 4 欄）');
    expect(screen.getByTestId('lane-bill-autoflow').textContent).toContain('現行送審不需要');
    expect(screen.getAllByText(/受款人待核實/)).toHaveLength(1);
    expect(screen.getByText('合約出租方：甲；分配表土地所有權人：乙。')).toBeTruthy();
  });
});

describe('從列表開任務：帶入已知資料、不重選', () => {
  it('建立租金規則：合約、代號、受款對象已帶入；先存待確認＝草稿', async () => {
    vi.mocked(energyHttp.post).mockResolvedValue({ data: {} } as any);
    const done = vi.fn();
    render(<RentRuleTask base="/api/test" item={site()} open onClose={() => {}} onDone={done} />);
    const known = screen.getByTestId('task-known').textContent!;
    expect(known).toContain('ASSET:112WJC0033:R36');
    expect(known).toContain('R-B');
    expect(known).toContain('出租方甲');
    expect(screen.queryByLabelText(/選擇案場|選擇合約/)).toBeNull();
    expect((screen.getByTestId('rule-save-confirmed') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId('rule-save-pending'));
    await waitFor(() => expect(energyHttp.post).toHaveBeenCalledWith('/api/test/stations/247/rent-rules', expect.objectContaining({ status: 'pending', payee: '出租方甲', validFrom: '2022-01-27', calculationType: 'percentage' })));
    expect(done).toHaveBeenCalled();
  });
  it('受款人有歧義時不預填、列出兩邊名單（不代選）', () => {
    const it0 = site({ context: { ...site().context, owners: [{ id: 10, name: '出租方甲' }, { id: 11, name: '所有權人乙' }], allocationOwnerIds: [11], payeeUnverified: true } });
    render(<RentRuleTask base="/api/test" item={it0} open onClose={() => {}} onDone={() => {}} />);
    expect(screen.getByTestId('rule-payee-ambiguous').textContent).toContain('出租方甲');
    expect(screen.getByTestId('rule-payee-ambiguous').textContent).toContain('所有權人乙');
    expect((screen.getByTestId('rule-payee') as HTMLInputElement).value).toBe('');
    expect(screen.getByTestId('task-known').textContent).not.toContain('受款對象');
  });
  it('續作：打開同一條待確認規則並帶版本號', async () => {
    vi.mocked(energyHttp.get).mockResolvedValue({ data: { items: [{ id: 7, version: 2, rule: { status: 'pending', payee: '出租方甲', percent: '4', leaseEvidence: { status: 'missing', attachmentIds: [] } } }] } } as any);
    vi.mocked(energyHttp.post).mockResolvedValue({ data: {} } as any);
    render(<RentRuleTask base="/api/test" item={site({ context: { ...site().context, ruleId: 7 } })} open onClose={() => {}} onDone={() => {}} />);
    await screen.findByText(/接著做規則 #7/);
    fireEvent.click(screen.getByTestId('rule-save-pending'));
    await waitFor(() => expect(energyHttp.post).toHaveBeenCalledWith('/api/test/stations/247/rent-rules', expect.objectContaining({ id: 7, expectedVersion: 2, percent: '4' })));
  });
  it('補合約：案場與地主帶入，代號可以還不知道', async () => {
    vi.mocked(energyHttp.post).mockResolvedValue({ data: { id: 55 } } as any);
    render(<ContractTask base="/api/test" item={site()} open onClose={() => {}} onDone={() => {}} />);
    expect(screen.getByTestId('task-known').textContent).toContain('出租方甲');
    fireEvent.change(screen.getByTestId('contract-no'), { target: { value: 'C-1' } });
    fireEvent.change(screen.getByTestId('contract-valid-from'), { target: { value: '2027-01-01' } });
    fireEvent.click(screen.getByTestId('contract-save'));
    await waitFor(() => expect(energyHttp.post).toHaveBeenCalledWith('/api/test/contracts', expect.objectContaining({ contractNo: 'C-1', stationIds: [247], landownerIds: [10], billCodes: [], rentCalcCode: undefined })));
  });
  it('補電費代號只送代號與讀到的舊代號（不送其他合約欄位）', () => {
    expect(billCodesBody(['E-B'], ['E-A'])).toEqual({ billCodes: ['E-A'], expectedBillCodes: ['E-B'] });
    expect(billCodesBody(undefined, ['E-A'])).toEqual({ billCodes: ['E-A'], expectedBillCodes: [] });
  });
  it('補電費代號走只改代號的端點；別人已改過時提示重開、不覆蓋', async () => {
    vi.mocked(energyHttp.get).mockResolvedValue({ data: { id: 9, contractNo: 'C-1', validFrom: '2022-01-01', billCodes: [], note: '原備註' } } as any);
    vi.mocked(energyHttp.put).mockRejectedValue({ response: { status: 409, data: { details: { current: ['E-B'] } } } });
    render(<BillCodeTask base="/api/test" item={site()} open onClose={() => {}} onDone={() => {}} />);
    fireEvent.click(await screen.findByTestId('bill-code-E-A'));
    fireEvent.click(screen.getByTestId('bill-code-save'));
    await screen.findByText(/剛被別人改成「E-B」/);
    expect(energyHttp.put).toHaveBeenCalledWith('/api/test/contracts/9/bill-codes', { billCodes: ['E-A'], expectedBillCodes: [] });
    expect(energyHttp.patch).not.toHaveBeenCalled();
  });
});

describe('首次建檔分步存與續作', () => {
  it('第 1 步存完就有案場，自動接第 2 步；第 2 步存完接第 3 步', async () => {
    const step = (n: number, task: string) => ({ ...site({ stationId: 300, name: '新案場', onboarding: { step: n, of: 3, text: `建檔第 ${n} 步`, task } }) });
    vi.mocked(energyHttp.post).mockImplementation(async (url: string) => ({ data: url.endsWith('/stations') ? { id: 300 } : { id: 1 } }) as any);
    vi.mocked(energyHttp.get).mockImplementation(async (url: string, cfg?: any) => {
      if (url.endsWith('/station-readiness')) {
        const calls = vi.mocked(energyHttp.post).mock.calls.length;
        return { data: { items: [calls <= 1 ? step(2, 'landowner') : step(3, 'contract')] } } as any;
      }
      return { data: [] } as any;
    });
    const changed = vi.fn();
    // 卡 20261216-0630：Wizard 收尾有「完成並查看案場」（用 router 換頁），要在 Router 裡渲染。
    render(<MemoryRouter><SiteTaskPanel base="/api/test" task={null} newSite onClose={() => {}} onChanged={changed} /></MemoryRouter>);
    fireEvent.change(screen.getByTestId('newsite-name'), { target: { value: '新案場' } });
    fireEvent.change(screen.getByTestId('newsite-customerNumber'), { target: { value: '20-72-7017-93-7' } });
    fireEvent.click(screen.getByTestId('newsite-save'));
    expect(await screen.findByTestId('task-landowner')).toBeTruthy();
    expect(changed).toHaveBeenCalled();
    expect(energyHttp.post).toHaveBeenCalledWith('/api/test/stations', { name: '新案場', customerNumber: '20-72-7017-93-7' });
  });
});

describe('手機：一句話狀態、下一步在前，細節可展開', () => {
  it('受款人待核實留在一句話，雙方名單收在展開說明；動作按鈕在展開說明之前', () => {
    const it0 = site({ rent: lane({ state: 'waitOthers', label: '等別人', text: '受款人待核實：合約出租方與土地所有權人不是同一批人。', actions: [],
      next: { owner: 'asset', task: null, taskLabel: null }, flags: [{ key: 'payeeUnverified', label: '受款人待核實', detail: '合約出租方：甲方名單；分配表土地所有權人：乙方名單。' }] }) as any });
    const acts = myActions(it0, { canManage: true, canAct: true });
    render(<MobileSiteRow item={it0} header={<b>標竿案場</b>} actions={acts} onAction={() => {}} />);
    expect(screen.getByTestId('mobile-bill').textContent).toContain('可收單送審');
    expect(screen.getByTestId('mobile-rent').textContent).toContain('受款人待核實，等資產管理');
    const details = screen.getByTestId('mobile-details');
    expect(details.textContent).toContain('甲方名單');
    expect(screen.getByTestId('mobile-rent').textContent).not.toContain('甲方名單');
    const button = screen.getByTestId('site-action-easyflow');
    expect(button.compareDocumentPosition(details) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
  it('一句話：等第一張單、交接缺幾項、租金沿用判定文字', () => {
    expect(laneSentence(lane({ collect: { state: 'waitBill', label: '', text: '' } }) as any, 'bill')).toBe('等第一張電費單');
    expect(laneSentence(lane({ collect: { state: 'ready', label: '', text: '' }, handoff: { state: 'todo', label: '', text: '', missing: [{ key: 'a', label: 'a' }, { key: 'b', label: 'b' }] } }) as any, 'bill')).toBe('可收單送審；交接缺 2 項');
    expect(laneSentence(lane() as any, 'rent')).toBe('建立案場租金規則（合約 R-B）');
  });
});
