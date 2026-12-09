import * as React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { energyHttp } from '@/api/energy';
import RentRuleTaskPage from './RentRuleTaskPage';
import RentRuleManagePage from './RentRuleManagePage';
import { matchesQuery, typeOptions } from './TypePicker';

vi.mock('@/api/energy', () => ({ energyHttp: { get: vi.fn(), post: vi.fn() }, energyBase: () => '/api/test' }));
vi.mock('@/platform/selection/store', () => ({ useSelection: () => ({ organizationId: 2 }) }));
beforeEach(() => { vi.resetAllMocks(); sessionStorage.clear(); window.scrollTo = vi.fn() as any; });
afterEach(cleanup);

const lane = { state: 'todo', label: '要補', text: '建立案場租金規則（合約 R-B）。', next: { owner: 'builder', task: 'rentRule', taskLabel: null }, flags: [], missing: [], actions: [] };
const item = (code: string, over: any = {}) => ({
  stationId: 247, name: '標竿案場', projectCode: null, enabled: true, onboarding: null, bill: lane, rent: lane,
  context: { contract: { id: 9, contractNo: 'C-9', validFrom: '2022-01-27', validTo: '2043-01-17', rentCalcCode: code, landownerIds: [10] },
    owners: [{ id: 10, name: '出租方甲' }], allocationOwnerIds: [10], payeeUnverified: false, ...over },
});
function mockApi(code: string, opts: { canManage?: boolean; rules?: any[]; ctx?: any } = {}) {
  (energyHttp.get as any).mockImplementation((url: string) => {
    if (url.endsWith('/station-readiness')) return Promise.resolve({ data: { canManage: opts.canManage ?? true, items: [item(code, opts.ctx)] } });
    if (url.endsWith('/rent-rules')) return Promise.resolve({ data: { canManage: opts.canManage ?? true, items: opts.rules ?? [] } });
    // 審查 1：租約附件與合約帶入（RentRuleContract）讀本案場合約與合約附件。
    if (url.endsWith('/contracts')) return Promise.resolve({ data: [{ id: 9, contractNo: 'C-9', stations: [{ id: 247 }], landowners: [{ id: 10, name: '出租方甲' }], validFrom: '2022-01-27', validTo: '2043-01-17', paymentTerms: '次月 15 日前' }] });
    if (url.endsWith('/contracts/9/attachments')) return Promise.resolve({ data: [{ id: 31, originalFilename: 'lease.pdf' }] });
    return Promise.reject(new Error(url));
  });
  (energyHttp.post as any).mockResolvedValue({ data: {} });
}
const Where = () => { const l = useLocation(); return <div data-testid="where">{l.pathname + l.search}</div>; };
function renderAt(url: string) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/energyStationConsole/:id/rent-rule/task" element={<><RentRuleTaskPage /><Where /></>} />
        <Route path="/energyStationConsole/:id/rent-rule" element={<><RentRuleManagePage /><Where /></>} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
}
const FROM = encodeURIComponent('/energyStationConsole?filter=mine');
const input = (k: string) => screen.getByTestId(`rr-input-${k}`) as HTMLInputElement;
const type = (k: string, v: string) => fireEvent.change(input(k), { target: { value: v } });
const pick = async (k: string, text: string) => {
  fireEvent.mouseDown(within(screen.getByTestId(`rr-field-${k}`)).getByRole('combobox'));
  // 選項名稱可能帶編號與算法說明（計算類型選取元件），以開頭比對。
  fireEvent.click(await screen.findByRole('option', { name: new RegExp(`^${text.replace(/[()（）+*?.[\]]/g, '\\$&')}`) }));
};
const groupCount = (id: string) => screen.getByTestId(`rr-group-${id}`).getAttribute('data-missing-count');

describe('交辦任務頁（R-B，一次一個工作階段）', () => {
  it('群組待填數即時重算：補好消退、清空再出現；0 是合法值', async () => {
    mockApi('R-B');
    renderAt(`/energyStationConsole/247/rent-rule/task?stage=1&from=${FROM}`);
    await screen.findByText('設定標竿案場的租金');
    expect(groupCount('calc')).toBe('5');
    expect(screen.getByTestId('rr-group-missing').textContent).toBe('5 項待填');
    type('percent', '4');
    expect(groupCount('calc')).toBe('4');
    type('taxPercent', '0');
    expect(groupCount('calc')).toBe('3');
    type('percent', '');
    expect(groupCount('calc')).toBe('4');
    // 缺項本身：待填字樣＋aria-invalid＋aria-describedby 指到「待填」
    const pct = input('percent');
    expect(pct.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(pct.getAttribute('aria-describedby')!)?.textContent).toBe('待填');
    // 已有值的欄位中性
    expect(input('taxPercent').getAttribute('aria-invalid')).toBeNull();
    expect(screen.getByTestId('rr-field-taxPercent').getAttribute('data-missing')).toBe('0');
  });

  it('過不了本階段：不前進、說明缺什麼、焦點移到第一個要處理的欄位', async () => {
    mockApi('R-B');
    renderAt(`/energyStationConsole/247/rent-rule/task?stage=1&from=${FROM}`);
    await screen.findByText('設定標竿案場的租金');
    type('taxPercent', '5');
    fireEvent.click(screen.getByTestId('rr-next'));
    expect(screen.getByTestId('rr-msg').textContent).toContain('還有 4 項待填：租金比例（%）');
    await waitFor(() => expect(document.activeElement?.id).toBe('rr-percent'));
    expect(screen.getByTestId('rr-progress').textContent).toBe('第 1 階段，共 3 階段');
    // 格式不合也擋：比例 120
    type('percent', '120'); await pick('basis', '未稅售電收入'); await pick('transfer', '只有台電單'); await pick('rounding', '合計後四捨五入');
    fireEvent.click(screen.getByTestId('rr-next'));
    expect(screen.getByTestId('rr-msg').textContent).toContain('租金比例要在 0～100 之間');
    type('percent', '4');
    fireEvent.click(screen.getByTestId('rr-next'));
    await waitFor(() => expect(screen.getByTestId('rr-progress').textContent).toBe('第 2 階段，共 3 階段'));
    expect(screen.getByTestId('where').textContent).toContain('stage=2');
  });

  it('答案存在本分頁：重新打開同一頁還在；取消清掉暫存、不寫任何資料、回來源列表（含篩選）', async () => {
    mockApi('R-B');
    const v = renderAt(`/energyStationConsole/247/rent-rule/task?stage=1&from=${FROM}`);
    await screen.findByText('設定標竿案場的租金');
    type('percent', '6');
    v.unmount();
    renderAt(`/energyStationConsole/247/rent-rule/task?stage=1&from=${FROM}`);
    await screen.findByText('設定標竿案場的租金');
    expect(input('percent').value).toBe('6');
    fireEvent.click(screen.getByTestId('rr-cancel'));
    expect(screen.getByTestId('where').textContent).toBe('/energyStationConsole?filter=mine');
    expect(energyHttp.post).not.toHaveBeenCalled();
    expect(Object.keys(sessionStorage).filter((k) => k.startsWith('eo.rentRuleDraft'))).toEqual([]);
  });

  it('草稿隨時可存：缺項時也能存成 pending，存完回來源', async () => {
    mockApi('R-B');
    renderAt(`/energyStationConsole/247/rent-rule/task?stage=1&from=${FROM}`);
    await screen.findByText('設定標竿案場的租金');
    type('percent', '8');
    fireEvent.click(screen.getByTestId('rr-save-draft'));
    await waitFor(() => expect(energyHttp.post).toHaveBeenCalledTimes(1));
    const body = (energyHttp.post as any).mock.calls[0][1];
    expect(body).toMatchObject({ status: 'pending', percent: '8', calculationType: 'percentage', payee: '出租方甲', validFrom: '2022-01-27' });
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/energyStationConsole?filter=mine'));
  });

  it('沒有主檔維護權：看不到表單', async () => {
    mockApi('R-B', { canManage: false });
    renderAt(`/energyStationConsole/247/rent-rule/task?stage=1`);
    expect(await screen.findByTestId('rr-denied')).toBeTruthy();
    expect(screen.queryByTestId('rr-input-percent')).toBeNull();
  });
});

describe('案場管理頁（R-A，分組可全部展開）', () => {
  it('切換固定／面積：數量依類型重算；切回來固定金額還在；儲存只送目前類型', async () => {
    mockApi('R-A', { rules: [{ id: 5, version: 2, rule: { status: 'pending', calculationType: 'fixed', payee: '出租方甲', sourceValues: { AW: 1 }, leaseEvidence: { status: 'missing', attachmentIds: [] } } }], ctx: { ruleId: 5, ruleStatus: 'pending' } });
    renderAt('/energyStationConsole/247/rent-rule');
    await screen.findByText('標竿案場／租金規則');
    fireEvent.click(screen.getByTestId('rr-toggle-all'));
    expect(screen.getByTestId('rr-toggle-all').textContent).toBe('全部收合');
    type('fixedAmount', '35000');
    expect(groupCount('calc')).toBe('3'); // 金額單位、進位、稅率
    await pick('calculationType', '面積計租');
    expect(groupCount('calc')).toBe('7'); // 面積五欄＋進位＋稅率
    await pick('calculationType', '固定租金');
    expect(input('fixedAmount').value).toBe('35000');
    await pick('fixedUnit', '每月');
    fireEvent.click(screen.getByTestId('rr-save-draft'));
    await waitFor(() => expect(energyHttp.post).toHaveBeenCalled());
    const body = (energyHttp.post as any).mock.calls[0][1];
    expect(body).toMatchObject({ id: 5, expectedVersion: 2, status: 'pending', calculationType: 'fixed', fixedAmount: '35000', fixedUnit: 'month', sourceValues: { AW: 1 } });
    expect(body.area).toBeUndefined();
  });

  it('核對頁：缺項時不能確認，可存草稿；更改回到表單', async () => {
    mockApi('R-A');
    renderAt('/energyStationConsole/247/rent-rule');
    await screen.findByText('標竿案場／租金規則');
    fireEvent.click(screen.getByTestId('rr-to-review'));
    await screen.findByTestId('rr-review');
    expect((screen.getByTestId('rr-save-confirmed') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId('rr-confirm-blocked').textContent).toMatch(/還有 \d+ 項待填/);
    expect(screen.getByTestId('rr-review-fixedAmount').textContent).toBe('待填');
  });

  it('全部填齊才可確認，送 confirmed', async () => {
    mockApi('R-A');
    renderAt('/energyStationConsole/247/rent-rule');
    await screen.findByText('標竿案場／租金規則');
    fireEvent.click(screen.getByTestId('rr-toggle-all'));
    type('fixedAmount', '35000'); await pick('fixedUnit', '每月'); await pick('rounding', '合計後四捨五入'); type('taxPercent', '0');
    type('cycleMonths', '3'); fireEvent.change(input('cycleAnchor'), { target: { value: '2026-01-01' } });
    type('ruleSource', '租約第 4 條');
    expect(['calc', 'pay', 'basis'].map(groupCount)).toEqual(['0', '0', '0']);
    expect(screen.queryByTestId('rr-group-missing')).toBeNull();
    fireEvent.click(screen.getByTestId('rr-to-review'));
    await screen.findByTestId('rr-review');
    fireEvent.click(screen.getByTestId('rr-save-confirmed'));
    await waitFor(() => expect(energyHttp.post).toHaveBeenCalled());
    expect((energyHttp.post as any).mock.calls[0][1]).toMatchObject({ status: 'confirmed', taxPercent: '0', cycleMonths: 3, fixedAmount: '35000' });
  });
});

describe('沿用原規則編輯的業務規則（原本在 modal 測，搬到管理頁）', () => {
  const confirmed = { id: 7, version: 2, rule: { payee: '地主甲', calculationType: 'percentage', basis: 'untaxed', percent: '8', taxPercent: '5', rounding: 'total', transfer: true, cycleMonths: 3, cycleAnchor: '2026-01-01', validFrom: '2026-01-01', validTo: null, status: 'confirmed', ruleSource: '租約', leaseEvidence: { status: 'missing', attachmentIds: [] } } };

  it('尚未支援的類型：不能確認、只能存草稿；原類型、來源原值與備註都保留，不轉成比例', async () => {
    const imported = { id: 7, version: 2, rule: { status: 'pending', calculationType: 'pendingUnknown', payee: null, percent: null, sourceRow: 18, sourceValues: { AW: 12000, BC: '一年' }, notes: ['請保留原始備註'], leaseEvidence: { status: 'missing', attachmentIds: [] } } };
    mockApi('R-B', { rules: [imported], ctx: { ruleId: 7, ruleStatus: 'pending' } });
    renderAt('/energyStationConsole/247/rent-rule');
    await screen.findByText('標竿案場／租金規則');
    expect(screen.getByTestId('rr-limit').textContent).toContain('不會轉換為比例租金');
    type('payee', '確認後收款人');
    fireEvent.click(screen.getByTestId('rr-to-review'));
    await screen.findByTestId('rr-review');
    expect((screen.getByTestId('rr-save-confirmed') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId('rr-save-draft'));
    await waitFor(() => expect(energyHttp.post).toHaveBeenCalled());
    expect((energyHttp.post as any).mock.calls[0][1]).toMatchObject({ calculationType: 'pendingUnknown', status: 'pending', percent: null, payee: '確認後收款人', sourceValues: { AW: 12000, BC: '一年' }, notes: ['請保留原始備註'], expectedVersion: 2 });
  });

  it('別人已改過（409）：顯示這次沒有存、不覆蓋；畫面上的修改還在、不離開頁面', async () => {
    mockApi('R-B', { rules: [confirmed], ctx: { ruleId: 7, ruleStatus: 'confirmed' } });
    (energyHttp.post as any).mockRejectedValue({ response: { status: 409, data: { code: 'rent_rule_changed' } } });
    renderAt('/energyStationConsole/247/rent-rule');
    await screen.findByText('標竿案場／租金規則');
    type('payee', '地主乙');
    fireEvent.click(screen.getByTestId('rr-to-review'));
    fireEvent.click(await screen.findByTestId('rr-save-confirmed'));
    expect((await screen.findByTestId('rr-msg')).textContent).toContain('這次沒有存');
    expect((energyHttp.post as any).mock.calls[0][1]).toMatchObject({ id: 7, expectedVersion: 2, payee: '地主乙', status: 'confirmed', leaseEvidence: { status: 'missing', attachmentIds: [] } });
    expect(screen.getByTestId('where').textContent).toContain('/rent-rule');
    fireEvent.click(screen.getByTestId('rr-prev'));
    await waitFor(() => expect(input('payee').value).toBe('地主乙'));
  });

  it('已確認的規則不給「存草稿」（存草稿會把它改回待確認、停止排期）', async () => {
    mockApi('R-B', { rules: [confirmed], ctx: { ruleId: 7, ruleStatus: 'confirmed' } });
    renderAt('/energyStationConsole/247/rent-rule');
    await screen.findByText('標竿案場／租金規則');
    expect(screen.queryByTestId('rr-save-draft')).toBeNull();
    expect(screen.queryByTestId('rr-group-missing')).toBeNull();
  });
});

describe('計算類型選取元件（名稱相近、算法不同、缺比例）', () => {
  it('R-B：兩個名稱相近的選項各有編號、一句算法與類型標示；比例未填寫「待填」；來源分開寫', async () => {
    mockApi('R-B');
    renderAt(`/energyStationConsole/247/rent-rule/task?stage=1&from=${FROM}`);
    await screen.findByText('設定標竿案場的租金');
    const input = screen.getByTestId('rr-input-calculationType') as HTMLInputElement;
    expect(input.value).toBe('售電收入比例・R-B-1'); // 收合只顯示已選值
    expect(screen.getByTestId('rr-type-tag').textContent).toBe('售電分成');
    expect(screen.getByTestId('rr-type-source').textContent).toContain('合約 C-9 的租金代號 R-B');
    fireEvent.mouseDown(input);
    const a = await screen.findByTestId('rr-type-option-percentage');
    const b = screen.getByTestId('rr-type-option-percentageFloor');
    expect(a.textContent).toContain('售電收入比例・R-B-1');
    expect(a.textContent).toContain('售電收入 × 比例待填');
    expect(b.textContent).toContain('收入比例與保底比較・R-B-2');
    expect(b.textContent).toContain('與保底 金額待填 比較取高');
    expect(b.textContent).toContain('保底比較');
    fireEvent.keyDown(input, { key: 'Escape' });
    // 填了比例之後，選項用的是本規則填的值，來源註明尚未確認
    type('percent', '6');
    fireEvent.mouseDown(screen.getByTestId('rr-input-calculationType'));
    expect((await screen.findByTestId('rr-type-option-percentage')).textContent).toContain('售電收入 × 6%');
    expect(screen.getByTestId('rr-type-source').textContent).toContain('本規則填寫的，尚未確認');
  });

  it('搜尋：名稱、編號（R-B-2／rb2）、類型標示都找得到；真瀏覽器操作見卡庫 through/probe-typepicker.txt', () => {
    const opts = typeOptions(['percentage', 'percentageFloor'], 'R-B', {});
    const find = (q: string) => opts.filter((o) => matchesQuery(o, q)).map((o) => o.code);
    expect(find('R-B-2')).toEqual(['R-B-2']);
    expect(find('rb2')).toEqual(['R-B-2']);
    expect(find('保底')).toEqual(['R-B-2']);
    expect(find('售電')).toEqual(['R-B-1']);
    expect(find('')).toEqual(['R-B-1', 'R-B-2']);
  });

  it('鍵盤：↓ Enter 選第二個；改類型後待填數重算', async () => {
    mockApi('R-B');
    renderAt(`/energyStationConsole/247/rent-rule/task?stage=1&from=${FROM}`);
    await screen.findByText('設定標竿案場的租金');
    const input = screen.getByTestId('rr-input-calculationType') as HTMLInputElement;
    expect(groupCount('calc')).toBe('5');
    fireEvent.mouseDown(input);
    await screen.findByTestId('rr-type-option-percentageFloor');
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect((screen.getByTestId('rr-input-calculationType') as HTMLInputElement).value).toBe('收入比例與保底比較・R-B-2'));
    expect(groupCount('calc')).toBe('8'); // 比例 3 欄＋保底 3 欄＋進位＋稅率
  });

  it('代號只容許一種類型（R-C）：不出現選取元件，自動帶入', async () => {
    mockApi('R-C');
    renderAt(`/energyStationConsole/247/rent-rule/task?stage=1&from=${FROM}`);
    await screen.findByText('設定標竿案場的租金');
    expect(screen.queryByTestId('rr-input-calculationType')).toBeNull();
    expect(screen.getByTestId('rr-field-annualRent')).toBeTruthy();
  });
});

describe('審查 1：稅額處理與租約備件、附件、合約帶入沒有因移除 modal 而消失', () => {
  it('新規則：選內含稅；備件選摘錄但沒附件 → 待填加 1、存草稿被擋不送出；勾附件與合約帶入後存草稿帶 taxMode 與 leaseEvidence', async () => {
    mockApi('R-A');
    renderAt('/energyStationConsole/247/rent-rule');
    await screen.findByText('標竿案場／租金規則');
    fireEvent.click(screen.getByTestId('rr-toggle-all'));
    await pick('taxMode', '內含稅額');
    const before = Number(groupCount('basis'));
    await pick('leaseStatus', '已有租金頁摘錄');
    expect(Number(groupCount('basis'))).toBe(before + 1);
    expect(screen.getByTestId('rr-input-leaseAttachmentIds').getAttribute('aria-invalid')).toBe('true');
    fireEvent.click(screen.getByTestId('rr-save-draft'));
    expect((await screen.findByTestId('rr-msg')).textContent).toContain('要勾選至少一個附件');
    expect(energyHttp.post).not.toHaveBeenCalled();
    fireEvent.mouseDown(screen.getByLabelText('本案場合約'));
    fireEvent.click(await screen.findByRole('option', { name: 'C-9' }));
    fireEvent.click(await screen.findByLabelText('lease.pdf'));
    await waitFor(() => expect(screen.getByTestId('rr-lease-selected').textContent).toContain('#31'));
    expect(Number(groupCount('basis'))).toBe(before);
    fireEvent.click(screen.getByText('帶入合約來源、效期及付款條件（僅補空白欄位）'));
    fireEvent.click(screen.getByTestId('rr-save-draft'));
    await waitFor(() => expect(energyHttp.post).toHaveBeenCalled());
    expect((energyHttp.post as any).mock.calls[0][1]).toMatchObject({
      status: 'pending', taxMode: 'included', leaseEvidence: { status: 'excerpt', attachmentIds: [31] },
      ruleSource: '合約 C-9', paymentDeadline: '次月 15 日前', validFrom: '2022-01-27',
    });
  });

  it('既有規則：原本的內含稅與完整合約附件讀回並原樣送出', async () => {
    const rule = { id: 8, version: 3, rule: { status: 'pending', calculationType: 'fixed', payee: '出租方甲', taxMode: 'included', leaseEvidence: { status: 'complete', attachmentIds: [5] } } };
    mockApi('R-A', { rules: [rule], ctx: { ruleId: 8, ruleStatus: 'pending' } });
    renderAt('/energyStationConsole/247/rent-rule');
    await screen.findByText('標竿案場／租金規則');
    fireEvent.click(screen.getByTestId('rr-toggle-all'));
    expect(screen.getByTestId('rr-lease-selected').textContent).toContain('#5');
    fireEvent.click(screen.getByTestId('rr-save-draft'));
    await waitFor(() => expect(energyHttp.post).toHaveBeenCalled());
    expect((energyHttp.post as any).mock.calls[0][1]).toMatchObject({ id: 8, expectedVersion: 3, taxMode: 'included', leaseEvidence: { status: 'complete', attachmentIds: [5] } });
  });
});
