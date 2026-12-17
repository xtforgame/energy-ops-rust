import React from 'react';
import {it,expect,vi,afterEach} from 'vitest';
import {cleanup,render,screen,fireEvent,within} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {energyHttp} from '@/api/energy';
import {register,ReceiptRegister} from './ReceiptRegister';
import {formula,reviewContracts,related,RuleCatalogue} from './RuleCatalogue';
import {ContractBatch,matchContract} from './ContractBatch';
afterEach(()=>{cleanup();vi.restoreAllMocks();});
const period={start:'2026-10-01',end:'2026-10-31'};
const bill={...period,id:99,meter:'01-23',doc:'retailerSale',received:'2026-11-04',approval:'approved',review:'reviewed'};
const site={id:1,name:'必翔',project:'105RJC0007',enabled:true,meters:['0123','01-23'],expected:['retailerSale','renewableSurplus'],events:[{...period,due:'2026-11-25'}],bills:[bill]};
it('同案場僅缺台電時只列台電逾期，不重算格式不同的同一電號',()=>{
 const rows=register([site],'2026-12-01');
 expect(rows).toHaveLength(2);expect(rows[0]).toMatchObject({source:'台電有餘電',days:6,status:'逾期',never:false});
 expect(rows[1]).toMatchObject({count:1,last:'2026-11-04',status:'已審核'});
});
it('無期限和到期當日不逾期，從未收件仍列案場',()=>{
 expect(register([{...site,bills:[],expected:null,meters:[],events:[]}],'2026-12-01')[0]).toMatchObject({never:true,days:0});
 expect(register([site],'2026-11-25')[0].days).toBe(0);
 expect(register([{...site,enabled:false}],'2026-12-01')[0].status).toBe('停用');
});
it('最近一期與最後原信日期分開，不拿補傳日期填原信',()=>{
 const rows=register([{...site,bills:[{...bill,id:100,received:null},bill]}],'2026-12-01');
 expect(rows[1]).toMatchObject({bill:100,last:'2026-11-04',count:2});
});
it('首頁點逾期只見缺件，從未收單可獨立開啟',async()=>{
 vi.spyOn(energyHttp,'get').mockResolvedValue({data:[{...site,events:[{...period,due:'2001-11-25'}]},{...site,id:2,name:'新案',meters:[],bills:[],events:[],expected:null}]} as any);
 render(<MemoryRouter><ReceiptRegister base="/test" refresh={1}/></MemoryRouter>);
 fireEvent.click(await screen.findByText('逾期 1 案場'));
 const dlg=within(await screen.findByRole('dialog'));
 expect(dlg.getByText('台電有餘電')).toBeTruthy();expect(dlg.queryByText('新案')).toBeNull();
 fireEvent.click(dlg.getByText('關閉'));fireEvent.click(screen.getByText('從未收單 1 案場'));
 expect(await screen.findByText('新案')).toBeTruthy();
});
const c={id:1,contractNo:'A',landowners:[{id:10}],landownerId:10,stations:[site],validFrom:'2026-01-01',validTo:'2026-11-30',attachmentCount:1,contractType:'租約'};
const next={...c,id:2,contractNo:'B',validFrom:'2026-12-01',validTo:null};
const entry={sid:1,station:'必翔',project:site.project,plant:'14011',meter:'01-23',spv:'京承',id:9,alias:null,version:1,rule:{calculationType:'percentage',percent:'7',basis:'untaxed',taxPercent:'5',cycleMonths:1,rounding:'total',validFrom:'2026-12-01'}};
it('跨月接續無警示，重疊、空窗、缺原件分別列出，並行地主分開',()=>{
 expect(reviewContracts([next,c])).toHaveLength(0);
 expect(reviewContracts([c,{...next,validFrom:'2026-12-02',attachmentCount:0}]).map(x=>x.reason)).toEqual(['缺合約原件','與 A 間隔 1 天']);
 expect(reviewContracts([c,{...next,validFrom:'2026-11-30'}])[0].reason).toContain('重疊');
 expect(reviewContracts([c,{...next,validFrom:'2026-11-30',landowners:[{id:11}]}])).toHaveLength(0);
 expect(related(entry,c)).toBe(false);expect(related(entry,next)).toBe(true);
});
it('租金規則展開顯示計算及識別欄，點合約開正確版本',()=>{
 const open=vi.fn();
 render(<MemoryRouter><RuleCatalogue rows={[c,next]} entries={[entry]} base="/test" org={1} open={open} reload={vi.fn()} manage/></MemoryRouter>);
 fireEvent.click(screen.getByText('租金規則總覽'));fireEvent.click(screen.getByText('含歷史期間'));
 expect(formula(entry.rule)).toContain('未稅收入 × 7%');
 fireEvent.click(screen.getByText(/未稅收入 × 7%/));
 expect(screen.getByText(/14011/)).toBeTruthy();fireEvent.click(screen.getByText(/候選合約 B/));expect(open).toHaveBeenCalledWith(next);
});
it('合約附件只預選完整唯一編號，歧義不猜',()=>{
 expect(matchContract('A_租約.pdf',[c,next])).toBe(1);
 expect(matchContract('A_1.pdf',[c,{...next,contractNo:'A_1'}])).toBe(0);
 expect(matchContract('AB.pdf',[c,next])).toBe(0);
});
it('兩份原件逐一掛接，已有同名跳過，不重送',async()=>{
 vi.spyOn(energyHttp,'get').mockResolvedValue({data:[{originalFilename:'A.pdf'}]} as any);
 const post=vi.spyOn(energyHttp,'post').mockResolvedValue({data:{}} as any);
 const {container}=render(<ContractBatch base="/test" rows={[c,next]} reload={vi.fn()}/>);
 fireEvent.change(container.querySelector('input')!,{target:{files:[new File(['a'],'A.pdf'),new File(['b'],'B.pdf')]}});
 fireEvent.click(screen.getByText('確認掛接 2 份'));expect(await screen.findByText(/B.pdf.*已上傳/)).toBeTruthy();
 expect(post).toHaveBeenCalledTimes(1);expect(post.mock.calls[0][0]).toBe('/test/contracts/2/attachments');
});
