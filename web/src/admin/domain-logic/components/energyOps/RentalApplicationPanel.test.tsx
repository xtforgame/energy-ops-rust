import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {afterEach,describe,expect,it,vi} from 'vitest';
import RentalApplicationPanel from './RentalApplicationPanel';
import {energyHttp} from '@/api/energy';
import {useState} from 'react';
vi.mock('@/api/energy',()=>({energyHttp:{post:vi.fn()}}));
afterEach(()=>{cleanup();vi.clearAllMocks();});
const fields={companyName:'付款公司甲',companyCode:'002',department:'維運部',applicant:'陳承辦',applicationDate:'2026-12-04',summary:'已核對的租金摘要',paymentMethod:'匯款',paymentDate:'2026-12-15',contractOption:'一般付款 > 有合約／簽呈',voucherStatus:'無，發票後補'};
const rental=(due:string|null=null)=>({stationId:70,ruleId:16,periodStart:'2026-10-01',periodEnd:'2026-10-31',grossRent:'12982',baseRent:'12364',tax:'618',payee:'地主甲',formulaSummary:'154550 × 8% ＋ 稅',application:{fields:{...fields},sourceRevision:'source-7',draftRevision:3,invoiceTiming:'later' as const,voucherAttachmentIds:[42],voucherDueDate:due,canReview:false,canConfirm:false,state:'draft'} as any});
/** 改版後只送改過的欄；fields 預設為空物件。 */
const expected=(voucherDueDate:string|null,changed:Record<string,string|null>={})=>({ruleId:16,periodStart:'2026-10-01',periodEnd:'2026-10-31',sourceRevision:'source-7',draftRevision:3,fields:changed,invoiceTiming:'later',voucherDueDate,voucherAttachmentIds:[42],action:'save'});
const edit=()=>fireEvent.click(screen.getByRole('button',{name:'修改本期申請'}));
const fieldText=(key:string)=>screen.getByTestId('rent-application-fields').querySelector(`[data-field=${key}]`)?.textContent;
it('preserves edits when the preview parent rerenders to disable downloads',async()=>{
 const original=rental();
 function Preview(){const [dirty,setDirty]=useState(false);return <><span>{dirty?'unsaved':'clean'}</span><RentalApplicationPanel base="/energy" r={{...original,formulaSummary:'same formula'}} onSaved={()=>{}} onDirty={setDirty}/></>;}
 vi.mocked(energyHttp.post).mockResolvedValue({data:original} as any);
 render(<Preview/>);
 edit();
 fireEvent.change(screen.getByLabelText('公司代碼'),{target:{value:'003'}});
 fireEvent.change(screen.getByLabelText('指定付款日'),{target:{value:'2027-01-15'}});
 expect(screen.getByLabelText('公司代碼')).toHaveValue('003');expect(screen.getByText('unsaved')).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:'儲存租金申請草稿'}));
 await waitFor(()=>expect(energyHttp.post).toHaveBeenCalledWith(expect.any(String),expect.objectContaining({fields:{companyCode:'003',paymentDate:'2027-01-15'}})));
});
it('persists an explicit voucher deadline with the exact revisions and no unchanged fields, without offering unauthorized confirmation',async()=>{
 const onSaved=vi.fn(),onDirty=vi.fn();const saved=rental('2026-12-20');saved.application.draftRevision=4;
 vi.mocked(energyHttp.post).mockResolvedValue({data:saved} as any);
 const view=render(<RentalApplicationPanel base="/energy" r={rental()} onSaved={onSaved} onDirty={onDirty}/>);
 expect(screen.queryByRole('button',{name:/確認本期/})).toBeNull();
 edit();
 expect(screen.getByLabelText('發票／收據後補期限')).toHaveValue('');
 fireEvent.change(screen.getByLabelText('發票／收據後補期限'),{target:{value:'2026-12-20'}});
 expect(onDirty).toHaveBeenLastCalledWith(true);
 fireEvent.click(screen.getByRole('button',{name:'儲存租金申請草稿'}));
 await waitFor(()=>expect(energyHttp.post).toHaveBeenCalledExactlyOnceWith('/energy/stations/70/rent-payment/application',expected('2026-12-20')));
 await waitFor(()=>expect(onSaved).toHaveBeenCalledExactlyOnceWith(saved));
 // Parent reload supplies the saved value; no local-only success or guessed date.
 view.rerender(<RentalApplicationPanel base="/energy" r={saved} onSaved={onSaved} onDirty={onDirty}/>);
 expect(screen.getByTestId('rent-arrangement').querySelector('[data-field=voucherDueDate]')?.textContent).toContain('2026-12-20');
 expect(fieldText('paymentDate')).toContain('2026-12-15');
 expect(fieldText('companyName')).toContain('付款公司甲');
});
it('clears an existing deadline with explicit null while retaining payment date and other known fields',async()=>{
 const onSaved=vi.fn(),onDirty=vi.fn();vi.mocked(energyHttp.post).mockResolvedValue({data:rental(null)} as any);
 render(<RentalApplicationPanel base="/energy" r={rental('2026-12-20')} onSaved={onSaved} onDirty={onDirty}/>);
 edit();
 expect(screen.getByLabelText('發票／收據後補期限')).toHaveValue('2026-12-20');
 fireEvent.change(screen.getByLabelText('發票／收據後補期限'),{target:{value:''}});
 fireEvent.click(screen.getByRole('button',{name:'儲存租金申請草稿'}));
 await waitFor(()=>expect(energyHttp.post).toHaveBeenCalledExactlyOnceWith('/energy/stations/70/rent-payment/application',expected(null)));
 await waitFor(()=>expect(onSaved).toHaveBeenCalledOnce());
 expect(screen.queryByRole('button',{name:/確認本期/})).toBeNull();
});
it('selects voucher filenames without requiring users to know attachment ids',async()=>{
 const r={...rental(),availableVoucherAttachments:[{id:42,originalFilename:'地主發票.pdf'}],voucherAttachments:[{id:42,originalFilename:'地主發票.pdf'}]};
 render(<RentalApplicationPanel base="/energy" r={r} onSaved={()=>{}} onDirty={()=>{}}/>);
 expect(screen.getByText('地主發票.pdf')).toBeTruthy();expect(screen.queryByLabelText(/附件編號/)).toBeNull();
 vi.mocked(energyHttp.post).mockResolvedValue({data:r} as any);fireEvent.click(screen.getByRole('button',{name:'儲存租金申請草稿'}));
 await waitFor(()=>expect(energyHttp.post).toHaveBeenCalledWith(expect.any(String),expect.objectContaining({voucherAttachmentIds:[42],fields:{}})));
});

describe('欄位分級：租金付款預覽',()=>{
 const sources={companyName:'draft',companyCode:'stationDefault',department:'confirmedActor',applicant:'confirmedActor',applicationDate:'today',summary:'system',paymentMethod:'system',paymentDate:'draft',contractOption:'system',voucherStatus:'system'};
 const withApp=(over:any={})=>{const r=rental();r.application={...r.application,fieldSources:sources,canEdit:true,missingFields:[],...over};return r;};
 it('歷史付款僅核對，不引導重送',()=>{
  render(<RentalApplicationPanel base="/energy" r={{...withApp({canReview:true}),historicalPayment:{applicationNumber:'202609100002',paymentDate:'2026-09-24'},efTask:{state:'needs_attention'}}} onSaved={()=>{}} onDirty={()=>{}}/>);
  expect(screen.queryByText(/自動填表需要協助/)).toBeNull();
  expect(screen.getByText('確認本期租金（僅核對）')).toBeTruthy();
 });
 it('完整：首屏有期間、受款對象、含稅總額與拆分；計算欄不是輸入框；來源分得出本次修改與案場預設',()=>{
  const {container}=render(<RentalApplicationPanel base="/energy" r={withApp()} onSaved={()=>{}} onDirty={()=>{}}/>);
  const result=screen.getByTestId('rent-result');
  expect(result.textContent).toContain('2026-10-01 ～ 2026-10-31・受款對象 地主甲');
  expect(screen.getByTestId('rent-amount').textContent).toBe('12,982 元');
  expect(screen.getByTestId('rent-breakdown').textContent).toBe('租金 12,364 ＋ 稅額 618');
  expect(container.querySelectorAll('input,textarea').length).toBe(0);
  expect(screen.getByTestId('pending-none')).toBeTruthy();
  const tag=(k:string)=>screen.getByTestId('rent-application-fields').querySelector(`[data-field=${k}] [data-source]`)?.textContent;
  expect(tag('paymentDate')).toBe('本次修改');expect(tag('companyCode')).toBe('案場預設');expect(tag('summary')).toBe('系統規則');expect(tag('applicationDate')).toBe('系統預設');
  expect(screen.queryAllByText('6. 總金額',{exact:false})).toHaveLength(0);
 });
 it('缺值：待補清單點「填寫」開啟並聚焦付款日；確認阻擋原因也列出',async()=>{
  const r=withApp({missingFields:['paymentDate'],confirmationBlockers:['憑證附件缺漏或已換版']});r.application.fields={...fields,paymentDate:null};
  render(<RentalApplicationPanel base="/energy" r={r} onSaved={()=>{}} onDirty={()=>{}}/>);
  const list=screen.getByTestId('pending-list');
  expect(list.textContent).toContain('還缺什麼（2 項）');expect(list.textContent).toContain('憑證附件缺漏或已換版');
  fireEvent.click(within(list.querySelector('[data-pending=paymentDate]') as HTMLElement).getByRole('button',{name:'填寫'}));
  await waitFor(()=>expect(document.activeElement?.id).toBe('rent-field-paymentDate'));
  expect(fieldText('paymentDate')).toBeUndefined();
  expect(screen.getByTestId('rent-application-fields').querySelectorAll('input,textarea,select')).toHaveLength(1);
  expect(screen.getByTestId('rent-arrangement').querySelector('input,select,textarea')).toBeNull();
 });
 it('唯讀：canEdit=false 時沒有輸入框、沒有修改與儲存按鈕',()=>{
  const {container}=render(<RentalApplicationPanel base="/energy" r={withApp({canEdit:false,missingFields:['paymentDate']})} onSaved={()=>{}} onDirty={()=>{}}/>);
  expect(container.querySelectorAll('input,textarea').length).toBe(0);
  expect(screen.queryByRole('button',{name:'修改本期申請'})).toBeNull();
  expect(screen.queryByRole('button',{name:'儲存租金申請草稿'})).toBeNull();
  expect(screen.getByTestId('pending-list').textContent).toContain('需由承辦補上');
 });
 it('非租金審核人員：可存草稿但沒有確認鈕；審核人員且可確認時才有',()=>{
  const view=render(<RentalApplicationPanel base="/energy" r={withApp({canReview:false})} onSaved={()=>{}} onDirty={()=>{}}/>);
  expect(screen.getByRole('button',{name:'儲存租金申請草稿'})).toBeTruthy();expect(screen.queryByRole('button',{name:'確認本期租金並自動填入 EF'})).toBeNull();
  view.rerender(<RentalApplicationPanel base="/energy" r={withApp({canReview:true,canConfirm:true})} onSaved={()=>{}} onDirty={()=>{}}/>);
  expect((screen.getByRole('button',{name:'確認本期租金並自動填入 EF'}) as HTMLButtonElement).disabled).toBe(false);
 });
 it('存檔後重開、再次修改、清空：每次只送改過的欄，清空送 null（回到案場預設）；取消回復',async()=>{
  const onSaved=vi.fn();
  const first=withApp();vi.mocked(energyHttp.post).mockResolvedValue({data:first} as any);
  const view=render(<RentalApplicationPanel base="/energy" r={first} onSaved={onSaved} onDirty={()=>{}}/>);
  edit();fireEvent.change(screen.getByLabelText('申請人'),{target:{value:'臨時改'}});fireEvent.click(screen.getByRole('button',{name:'取消修改'}));
  expect(fieldText('applicant')).toContain('陳承辦');
  edit();fireEvent.change(screen.getByLabelText('申請摘要'),{target:{value:'本期摘要'}});
  fireEvent.click(screen.getByRole('button',{name:'儲存租金申請草稿'}));
  await waitFor(()=>expect(energyHttp.post).toHaveBeenLastCalledWith(expect.any(String),expect.objectContaining({fields:{summary:'本期摘要'}})));
  // 重開：父層帶回存好的版本，摘要標本次修改，公司代碼仍是案場預設。
  const reopened=withApp({draftRevision:4,fieldSources:{...sources,summary:'draft'}});reopened.application.fields={...fields,summary:'本期摘要'};
  view.rerender(<RentalApplicationPanel base="/energy" r={reopened} onSaved={onSaved} onDirty={()=>{}}/>);
  expect(fieldText('summary')).toContain('本期摘要');expect(fieldText('summary')).toContain('本次修改');expect(fieldText('companyCode')).toContain('案場預設');
  // 再次修改另一欄＋清空摘要。
  edit();fireEvent.change(screen.getByLabelText('公司代碼'),{target:{value:'009'}});fireEvent.change(screen.getByLabelText('申請摘要'),{target:{value:''}});
  fireEvent.click(screen.getByRole('button',{name:'儲存租金申請草稿'}));
  await waitFor(()=>expect(energyHttp.post).toHaveBeenLastCalledWith(expect.any(String),expect.objectContaining({draftRevision:4,fields:{companyCode:'009',summary:null}})));
 });
 it('舊版既有草稿（全部欄位存在草稿、沒有來源資訊）照常顯示，不猜來源',()=>{
  const r=rental();r.application={...r.application,missingFields:[]};
  render(<RentalApplicationPanel base="/energy" r={r} onSaved={()=>{}} onDirty={()=>{}}/>);
  expect(fieldText('companyCode')).toContain('002');expect(fieldText('paymentDate')).toContain('2026-12-15');
  expect(screen.getByTestId('rent-application-fields').querySelectorAll('[data-source]').length).toBe(0);
 });
});

it('草稿裡存了與預設相同的值：標「同預設值（本期已存）」，編修時說明清空會恢復跟隨預設',()=>{
 const r=rental();r.application={...r.application,missingFields:[],canEdit:true,fieldSources:{companyCode:'stationDefaultSaved',applicant:'confirmedActorSaved',paymentDate:'draft'}};
 render(<RentalApplicationPanel base="/energy" r={r} onSaved={()=>{}} onDirty={()=>{}}/>);
 const tag=(k:string)=>screen.getByTestId('rent-application-fields').querySelector(`[data-field=${k}] [data-source]`)?.textContent;
 expect(tag('companyCode')).toBe('同預設值（本期已存）');expect(tag('applicant')).toBe('同預設值（本期已存）');expect(tag('paymentDate')).toBe('本次修改');
 fireEvent.click(screen.getByRole('button',{name:'修改本期申請'}));
 expect(screen.getAllByText(/已存在本期，不跟隨之後的預設變動；清空即恢復跟隨/)).toHaveLength(2);
});

it('待補清單、讀值與編輯欄位用同一個欄名（沒有只在一處出現的編號）',()=>{
 const r=rental();r.application={...r.application,missingFields:['companyCode','paymentDate'],canEdit:true};r.application.fields={...fields,companyCode:null,paymentDate:null};
 render(<RentalApplicationPanel base="/energy" r={r} onSaved={()=>{}} onDirty={()=>{}}/>);
 const pendingName=(k:string)=>screen.getByTestId('pending-list').querySelector(`[data-pending=${k}] span`)?.textContent;
 const readName=(k:string)=>screen.getByTestId('rent-application-fields').querySelector(`[data-field=${k}] dt`)?.firstChild?.textContent;
 for(const [k,name] of [['companyCode','公司代碼'],['paymentDate','指定付款日']]){expect(pendingName(k)).toBe(name);expect(readName(k)).toBeUndefined();}
 expect(readName('companyName')).toBe('公司名稱（負責付款公司）');
 expect(screen.getByTestId('rent-application-fields').textContent).not.toMatch(/\d+\.\s/);
 fireEvent.click(screen.getByRole('button',{name:'修改本期申請'}));
 expect(screen.getByLabelText('公司代碼')).toBeTruthy();expect(screen.getByLabelText('指定付款日')).toBeTruthy();expect(screen.getByLabelText('發票方式')).toBeTruthy();
});
it('confirmed amount with missing payment date does not claim to wait for EF',()=>{const r=rental();r.application.state='dataConfirmed';r.application.missingFields=['paymentDate'];r.application.fields.paymentDate='';render(<RentalApplicationPanel base="/energy" r={r} onSaved={()=>{}} onDirty={()=>{}}/>);expect(screen.queryByText('已確認，等待 EF 交接。')).toBeNull();expect(screen.getByText(/租金金額已確認；補齊指定付款日後才能交接 EF。/)).toBeTruthy();});
it('恩富須附本期 ERP 發票，明細保留地主與指定收款人',async()=>{
 const item=rental();
 Object.assign(item.application,{canReview:true,canConfirm:true,invoiceTiming:'before',voucherAttachmentIds:[]});
 const r={...item,agencyProject:'112BNF0003',payee:'雲豹能源科技股份有限公司',ownerDetails:[{parcel:'S2',owner:'甲',payee:'乙',area:'1',amount:'300000'}]};
 vi.mocked(energyHttp.post).mockResolvedValueOnce({data:{id:77}} as any).mockResolvedValueOnce({data:r} as any);
 const view=render(<RentalApplicationPanel base="/energy" r={r} onSaved={()=>{}} onDirty={()=>{}}/>);
 expect(screen.getByText(/地主 甲 → 收款 乙/)).toBeTruthy();
 const confirm=screen.getByRole('button',{name:'確認本期租金並自動填入 EF'});
 expect(confirm).toBeDisabled();
 fireEvent.change(view.container.querySelector('input[type=file]')!,{target:{files:[new File(['%PDF-'], 'erp.pdf',{type:'application/pdf'})]}});
 await waitFor(()=>expect(confirm).toBeEnabled());
 fireEvent.click(confirm);
 await waitFor(()=>expect(energyHttp.post).toHaveBeenLastCalledWith('/energy/stations/70/rent-payment/application',expect.objectContaining({action:'confirm',invoiceTiming:'before',voucherAttachmentIds:[77]})));
});

it('一般案場可從後補改為先附發票並下載已上傳檔案',async()=>{
 vi.mocked(energyHttp.post).mockResolvedValueOnce({data:{id:234}} as any).mockResolvedValueOnce({data:{}} as any);
 const {container}=render(<RentalApplicationPanel base="/energy" r={rental()} onSaved={()=>{}} onDirty={()=>{}}/>);
 edit();
 fireEvent.change(container.querySelector('input[type=file]')!,{target:{files:[new File(['%PDF-'],'本期.pdf')]}});
 expect(await screen.findByText(/下載憑證 · 本期.pdf/)).toHaveAttribute('href','/energy/attachments/234/download');
 fireEvent.click(screen.getByRole('button',{name:'儲存租金申請草稿'}));
 await waitFor(()=>expect(energyHttp.post).toHaveBeenLastCalledWith(expect.stringContaining('/rent-payment/application'),expect.objectContaining({invoiceTiming:'before',voucherAttachmentIds:[42,234]})));
});
