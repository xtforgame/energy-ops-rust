import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {energyHttp} from '@/api/energy';
import StationRentRules,{confirmBlockers} from './StationRentRules';
vi.mock('@/api/energy',()=>({energyHttp:{get:vi.fn(),post:vi.fn()}}));
const entry={id:7,version:2,rule:{payee:'地主甲',basis:'untaxed',percent:'8',taxPercent:'5',rounding:'total',transfer:true,cycleMonths:3,cycleAnchor:'2026-01-01',validFrom:'2026-01-01',validTo:null,status:'confirmed',ruleSource:'承辦確認',leaseEvidence:{status:'missing',attachmentIds:[]}}};
beforeEach(()=>vi.resetAllMocks());
afterEach(cleanup);
// 卡 20261209-1202：規則的新增／編輯改到「案場管理頁」（真正的頁面）；原本在 modal 裡測的
// 確認固定型、尚未支援類型保留原值、409 不覆蓋等，改在 rentRule/RentRulePages.test.tsx 對新頁面測。
it('新增與編輯規則連到案場管理頁（不開 modal）',async()=>{
 vi.mocked(energyHttp.get).mockResolvedValue({data:{items:[entry],canManage:true}} as any);
 render(<StationRentRules base="/api/test" stationId={70}/>);
 const edit=await screen.findByText('編輯規則 #7');
 expect(edit.closest('a')?.getAttribute('href')).toBe('#/energyStationConsole/70/rent-rule?from=%2FenergyStationConsole%2F70%2Fshow&rule=7');
 expect(screen.getByText('新增另一條規則（不同期間或受款人）').closest('a')?.getAttribute('href')).toContain('rule=new');
 expect(document.querySelector('[role=dialog]')).toBeNull();
});
describe('station recurring rental rules',()=>{
 it('shows confirmed rules independently of missing lease and hides editing for readers',async()=>{
  vi.mocked(energyHttp.get).mockResolvedValue({data:{items:[entry],canManage:false}} as any);
  render(<StationRentRules base="/api/test" stationId={70}/>);
  await screen.findByText('規則已確認');expect(screen.getByText('合約尚缺')).toBeTruthy();
  expect(screen.queryByText('新增租金規則')).toBeNull();expect(screen.queryByText('編輯規則 #7')).toBeNull();
 });
});

it('shows a group and calculates raw rent without inventing tax or equal allocation',async()=>{
 const group={...entry,rule:{...entry.rule,status:'pending',taxPercent:null,rounding:null,payee:'柯進來三人',partyGroup:{label:'柯進來三人',count:3,members:[{name:'柯進來'}],allocationStatus:'unknown'}},assessment:{formulaSummary:'未稅售電收入 × 8%',missingInputs:['進位方式待確認','外加稅率待確認']}};
 vi.mocked(energyHttp.get).mockResolvedValue({data:{items:[group],canManage:false}} as any);
 vi.mocked(energyHttp.post).mockResolvedValue({data:{formulaSummary:'未稅售電收入 × 8%',baseRentRaw:'9876.5432',baseRent:null,tax:null,grossRent:null,missingInputs:['進位方式待確認','外加稅率待確認']}} as any);
 render(<StationRentRules base="/api/test" stationId={70}/>);
 expect(await screen.findByText(/收款群組：柯進來三人/)).toHaveTextContent('3 人');
 expect(screen.getByText(/收款群組：柯進來三人/)).toHaveTextContent('不推定均分');
 fireEvent.click(screen.getByText('公式試算與待補條件 #7'));
 fireEvent.change(screen.getByLabelText('手動收入（元）#7'),{target:{value:'123456.79'}});
 fireEvent.change(screen.getByLabelText('試算期間（月）#7'),{target:{value:'3'}});
 fireEvent.click(screen.getByText('手動試算'));
 await screen.findByText('租金基額（未進位）：9876.5432 元');
 expect(energyHttp.post).toHaveBeenCalledWith('/api/test/stations/70/rent-rules/7/preview',{incomeAmount:'123456.79',periodMonths:3});
 expect(screen.queryByText(/租金基額（試算）/)).toBeNull();
 expect(screen.getByText(/稅額：稅額待確認/)).toBeTruthy();
 fireEvent.change(screen.getByLabelText('手動收入（元）#7'),{target:{value:'200'}});
 expect(screen.queryByText('租金基額（未進位）：9876.5432 元')).toBeNull();
});

it('retains the percentage reference when a floor comparison still needs its tax basis',async()=>{
 vi.mocked(energyHttp.get).mockResolvedValue({data:{items:[{...entry,rule:{...entry.rule,calculationType:'percentageFloor',status:'pending'}}],canManage:false}} as any);
 vi.mocked(energyHttp.post).mockResolvedValue({data:{formulaSummary:'收入 × 8%，最低 8000 / month',referenceRent:'800',baseRentRaw:null,baseRent:null,missingInputs:['最低額稅基待確認']}} as any);
 render(<StationRentRules base="/api/test" stationId={70}/>);
 fireEvent.click(await screen.findByText('公式試算與待補條件 #7'));
 fireEvent.change(screen.getByLabelText('手動收入（元）#7'),{target:{value:'10000'}});
 fireEvent.click(screen.getByText('手動試算'));
 expect(await screen.findByText('比例計算參考額（尚未套用最低額／年度調整）：800 元')).toBeTruthy();
 expect(screen.getByText('・最低額稅基待確認')).toBeTruthy();
});

it('displays shared reference and sourced owner names without station payable allocation',async()=>{
 vi.mocked(energyHttp.get).mockResolvedValue({data:{items:[{...entry,rule:{...entry.rule,sourceOwnerEvidence:[{name:'來源地主甲'},{name:'來源地主乙',noRent:true}]},assessment:{groupReferenceRent:'213549',sharedGroupKey:'puxin',sharedGroupMembers:['埔心一','埔心二'],baseRent:null,grossRent:null,missingInputs:[]}}],canManage:false}} as any);
 render(<StationRentRules base="/api/test" stationId={70}/>);
 expect(await screen.findByText('共用租金（整組，只計一次）：213549')).toBeTruthy();expect(screen.getByText(/尚未提供個別分攤/)).toBeTruthy();expect(screen.getByText(/土地所有權人來源：來源地主甲、來源地主乙（無付租金）/)).toBeTruthy();expect(screen.queryByText(/租金基額（試算）/)).toBeNull();
});

it('exposes mixed payment components with actual unknowns per component',async()=>{
 vi.mocked(energyHttp.get).mockResolvedValue({data:{items:[{...entry,rule:{...entry.rule,calculationType:'pendingUnknown',paymentComponents:[{payee:'陳雲清',cycleMonths:12,annualAmountReference:18000},{payee:'陳琬瑜',cycleMonths:1,fixedAmount:null,observedAmounts:[12250,12500]}],sourceMissing:['monthlyComponentFormula','monthlyComponentBasis','paymentDeductions']}}],canManage:false}} as any);
 render(<StationRentRules base="/api/test" stationId={70}/>);
 expect(await screen.findByText(/付款組成 1｜陳雲清：每 12 個月一期；年付來源參考金額 18000 元/)).toBeTruthy();expect(screen.getByText(/付款組成 2｜陳琬瑜：每 1 個月一期/)).toHaveTextContent('每月款計算公式待確認');expect(screen.getByText(/付款組成 2｜陳琬瑜：每 1 個月一期/)).toHaveTextContent('不是固定月租');expect(screen.getByText(/未合計為正式付款/)).toBeTruthy();
});

it('labels owner built stations as no rent without a missing formula',async()=>{
 vi.mocked(energyHttp.get).mockResolvedValue({data:{items:[{...entry,rule:{...entry.rule,calculationType:'notApplicable',rentRequired:false}}],canManage:false}} as any);
 render(<StationRentRules base="/api/test" stationId={70}/>);
 expect(await screen.findByText('計算方式：業主自建案，不需付租金；不影響電費流程')).toBeTruthy();expect(screen.queryByText(/來源公式尚待釐清/)).toBeNull();expect(screen.getByText('租金適用狀態：不需付租金；不影響電費流程')).toBeTruthy();
});

it('存為已確認前列出與儲存按鈕停用條件相同的缺項', () => {
 const full={cycleMonths:3,rounding:'total',basis:'untaxed',transfer:false,payee:'合成地主',ruleSource:'合約第 3 條',percent:'8',taxPercent:'5',validFrom:'2026-01-01',cycleAnchor:'2026-01-01'};
 expect(confirmBlockers(full,true,false)).toEqual([]);
 expect(confirmBlockers({...full,percent:'',taxPercent:' '},true,false)).toEqual(['租金比例（%）','租金稅率（%）']);
 expect(confirmBlockers({...full,percent:''},false,false)).toEqual([]);
 expect(confirmBlockers({...full,calculationType:'fixed',fixedAmount:'0',fixedUnit:null},false,false)).toEqual(['固定租金時間單位']);
 expect(confirmBlockers({...full,transfer:null,rounding:null},true,false)).toEqual(['進位方式','是否已轉供']);
 expect(confirmBlockers({...full,payee:null,cycleAnchor:''},false,true)).toEqual(['此公式尚不支援確認（請保留待確認）','收款對象','週期起算日']);
});

describe('第三輪驗收：入口不重複、空規則說明依權限',()=>{
 it('沒有規則且租金區標題旁已有「建立租金規則」：這裡不再放同一個按鈕，也不說「請由主檔管理人員建立」',async()=>{
  vi.mocked(energyHttp.get).mockResolvedValue({data:{items:[],canManage:true}} as any);
  render(<StationRentRules base="/api/test" stationId={70} primaryShown/>);
  expect((await screen.findByTestId('rr-empty')).textContent).toContain('從租金區上方的「建立租金規則」開始');
  expect(screen.queryByTestId('rr-open-new')).toBeNull();
  expect(screen.queryByText(/請由主檔管理人員建立/)).toBeNull();
 });
 it('沒有規則、標題旁沒有主動作（例如受款人待核實）：這裡提供「建立租金規則」',async()=>{
  vi.mocked(energyHttp.get).mockResolvedValue({data:{items:[],canManage:true}} as any);
  render(<StationRentRules base="/api/test" stationId={70}/>);
  expect((await screen.findByTestId('rr-open-new')).textContent).toBe('建立租金規則');
 });
 it('唯讀：沒有按鈕，說明由主檔維護人員建立',async()=>{
  vi.mocked(energyHttp.get).mockResolvedValue({data:{items:[],canManage:false}} as any);
  render(<StationRentRules base="/api/test" stationId={70} primaryShown/>);
  expect((await screen.findByTestId('rr-empty')).textContent).toContain('由主檔維護人員建立');
  expect(screen.queryByTestId('rr-open-new')).toBeNull();
 });
 it('標題旁正在續作的那一條：列上不再放「編輯規則」；其他規則照常可編輯',async()=>{
  const a={...entry,id:7},b={...entry,id:8,rule:{...entry.rule,status:'pending'}};
  vi.mocked(energyHttp.get).mockResolvedValue({data:{items:[a,b],canManage:true}} as any);
  render(<StationRentRules base="/api/test" stationId={70} primaryShown primaryRuleId={8}/>);
  expect(await screen.findByText('編輯規則 #7')).toBeTruthy();
  expect(screen.queryByText('編輯規則 #8')).toBeNull();
 });
});
it('收款異動只提交異動內容與版本，不重建合約',async()=>{
 vi.mocked(energyHttp.get).mockResolvedValue({data:{items:[entry],canManage:true}} as any);
 vi.mocked(energyHttp.post).mockResolvedValue({data:{}} as any);
 render(<StationRentRules base="/api/test" stationId={70}/>);
 fireEvent.click(await screen.findByText('新增／變更收款人'));
 for(const [k,v] of [['生效日','2027-01-01'],['目前土地所有權人','乙'],['實際收款人','丙'],['異動原因或依據','指定代收']])fireEvent.change(screen.getByLabelText(new RegExp(k)),{target:{value:v}});
 fireEvent.click(screen.getByText('儲存並保留歷史紀錄'));
 await waitFor(()=>expect(energyHttp.post).toHaveBeenCalledWith('/api/test/stations/70/rent-rules',{id:7,expectedVersion:2,recipientChange:{effectiveFrom:'2027-01-01',owner:'乙',payee:'丙',kind:'individual',reason:'指定代收'}}));
});
