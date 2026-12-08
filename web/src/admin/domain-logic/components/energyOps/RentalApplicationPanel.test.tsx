import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import RentalApplicationPanel from './RentalApplicationPanel';
import {energyHttp} from '@/api/energy';
import {useState} from 'react';
vi.mock('@/api/energy',()=>({energyHttp:{post:vi.fn()}}));
afterEach(()=>{cleanup();vi.clearAllMocks();});
const fields={companyName:'付款公司甲',companyCode:'002',department:'維運部',applicant:'陳承辦',applicationDate:'2026-12-04',summary:'已核對的租金摘要',paymentMethod:'匯款',paymentDate:'2026-12-15',contractOption:'一般付款 > 有合約／簽呈',voucherStatus:'無，發票後補'};
const rental=(due:string|null=null)=>({stationId:70,ruleId:16,periodStart:'2026-10-01',periodEnd:'2026-10-31',grossRent:'12982',payee:'地主甲',formulaSummary:'154550 × 8% ＋ 稅',application:{fields:{...fields},sourceRevision:'source-7',draftRevision:3,invoiceTiming:'later' as const,voucherAttachmentIds:[42],voucherDueDate:due,canReview:false,canConfirm:false,state:'draft'}});
const expected=(voucherDueDate:string|null)=>({ruleId:16,periodStart:'2026-10-01',periodEnd:'2026-10-31',sourceRevision:'source-7',draftRevision:3,fields,invoiceTiming:'later',voucherDueDate,voucherAttachmentIds:[42],action:'save'});
it('preserves edits when the preview parent rerenders to disable downloads',async()=>{
 const original=rental();
 function Preview(){const [dirty,setDirty]=useState(false);return <><span>{dirty?'unsaved':'clean'}</span><RentalApplicationPanel base="/energy" r={{...original,formulaSummary:'same formula'}} onSaved={()=>{}} onDirty={setDirty}/></>;}
 vi.mocked(energyHttp.post).mockResolvedValue({data:original} as any);
 render(<Preview/>);
 fireEvent.change(screen.getByLabelText('公司代碼'),{target:{value:'003'}});
 fireEvent.change(screen.getByLabelText('8. 請安排於指定時間付款'),{target:{value:'2027-01-15'}});
 expect(screen.getByLabelText('公司代碼')).toHaveValue('003');expect(screen.getByText('unsaved')).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:'儲存租金申請草稿'}));
 await waitFor(()=>expect(energyHttp.post).toHaveBeenCalledWith(expect.any(String),expect.objectContaining({fields:expect.objectContaining({companyCode:'003',paymentDate:'2027-01-15'})})));
});
it('persists an explicit voucher deadline with the exact existing fields and revisions, without offering unauthorized confirmation',async()=>{
 const onSaved=vi.fn(),onDirty=vi.fn();const saved=rental('2026-12-20');saved.application.draftRevision=4;
 vi.mocked(energyHttp.post).mockResolvedValue({data:saved} as any);
 const view=render(<RentalApplicationPanel base="/energy" r={rental()} onSaved={onSaved} onDirty={onDirty}/>);
 expect(screen.queryByRole('button',{name:'確認本期資料（任一人通過）'})).toBeNull();
 expect(screen.getByLabelText('發票／收據後補期限')).toHaveValue('');
 fireEvent.change(screen.getByLabelText('發票／收據後補期限'),{target:{value:'2026-12-20'}});
 expect(onDirty).toHaveBeenLastCalledWith(true);
 fireEvent.click(screen.getByRole('button',{name:'儲存租金申請草稿'}));
 await waitFor(()=>expect(energyHttp.post).toHaveBeenCalledExactlyOnceWith('/energy/stations/70/rent-payment/application',expected('2026-12-20')));
 await waitFor(()=>expect(onSaved).toHaveBeenCalledExactlyOnceWith(saved));
 // Parent reload supplies the saved value; no local-only success or guessed date.
 view.rerender(<RentalApplicationPanel base="/energy" r={saved} onSaved={onSaved} onDirty={onDirty}/>);
 expect(screen.getByLabelText('發票／收據後補期限')).toHaveValue('2026-12-20');
 expect(screen.getByLabelText('8. 請安排於指定時間付款')).toHaveValue('2026-12-15');
 expect(screen.getByLabelText('1. 公司名稱（負責付款公司）')).toHaveValue('付款公司甲');
});
it('clears an existing deadline with explicit null while retaining payment date and other known fields',async()=>{
 const onSaved=vi.fn(),onDirty=vi.fn();vi.mocked(energyHttp.post).mockResolvedValue({data:rental(null)} as any);
 render(<RentalApplicationPanel base="/energy" r={rental('2026-12-20')} onSaved={onSaved} onDirty={onDirty}/>);
 expect(screen.getByLabelText('發票／收據後補期限')).toHaveValue('2026-12-20');
 fireEvent.change(screen.getByLabelText('發票／收據後補期限'),{target:{value:''}});
 fireEvent.click(screen.getByRole('button',{name:'儲存租金申請草稿'}));
 await waitFor(()=>expect(energyHttp.post).toHaveBeenCalledExactlyOnceWith('/energy/stations/70/rent-payment/application',expected(null)));
 await waitFor(()=>expect(onSaved).toHaveBeenCalledOnce());
 expect(screen.queryByRole('button',{name:'確認本期資料（任一人通過）'})).toBeNull();
});
it('selects voucher filenames without requiring users to know attachment ids',async()=>{
 const r={...rental(),availableVoucherAttachments:[{id:42,originalFilename:'地主發票.pdf'}],voucherAttachments:[{id:42,originalFilename:'地主發票.pdf'}]};
 render(<RentalApplicationPanel base="/energy" r={r} onSaved={()=>{}} onDirty={()=>{}}/>);
 expect(screen.getByText('地主發票.pdf')).toBeTruthy();expect(screen.queryByLabelText(/附件編號/)).toBeNull();
 vi.mocked(energyHttp.post).mockResolvedValue({data:r} as any);fireEvent.click(screen.getByRole('button',{name:'儲存租金申請草稿'}));
 await waitFor(()=>expect(energyHttp.post).toHaveBeenCalledWith(expect.any(String),expect.objectContaining({voucherAttachmentIds:[42]})));
});
