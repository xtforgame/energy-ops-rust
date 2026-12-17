import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { vi, describe, it, expect } from 'vitest';
import EasyFlowApplication from './EasyFlowApplication';
import { energyHttp } from '@/api/energy';
vi.mock('@/api/energy', () => ({ energyHttp: { get: vi.fn(), post:vi.fn() } }));

describe('EasyFlow application preparation', () => {
  it('shows attachment progress while the job is claimed',async()=>{
    vi.mocked(energyHttp.get).mockResolvedValue({data:{canReview:true,approvalState:'approved',applicationType:'invoice',applicationReview:{state:'confirmed_for_handoff'},efTask:{state:'claimed',result:{stage:'attachments'}},fields:[],attachments:[],pending:[]}} as any);
    render(<EasyFlowApplication base="/api/test" billId={59} autoOpen/>);
    expect(await screen.findByText('正在準備、上傳及核對附件')).toBeTruthy();
  });
  it('protects a queued confirmation from an unchanged draft save',async()=>{
    vi.mocked(energyHttp.get).mockResolvedValue({data:{canReview:true,approvalState:'approved',applicationType:'invoice',applicationReview:{state:'confirmed_for_handoff'},efTask:{state:'queued'},fields:[],attachments:[],pending:[]}} as any);
    render(<EasyFlowApplication base="/api/test" billId={59} autoOpen/>);
    expect((await screen.findByText('儲存申請草稿')).closest('button')?.disabled).toBe(true);
    expect(screen.getByText('等待自動填表').closest('button')?.disabled).toBe(true);
  });
  it('shows the actual missing fields instead of blaming attachments and amount',async()=>{
    vi.mocked(energyHttp.get).mockResolvedValue({data:{applicationType:'payment',canReview:true,sourceRevision:'s',draftRevision:'d',fields:[{key:'paymentMethod',label:'付款方式',value:null},{key:'voucherStatus',label:'憑證狀態',value:null}],pending:[],attachments:[{id:1,originalFilename:'real.pdf'}]}} as any);
    vi.mocked(energyHttp.post).mockRejectedValue({response:{status:422,data:{code:'application_source_incomplete',details:{missingFields:['paymentMethod','voucherStatus']}}}});
    render(<EasyFlowApplication base="/api/test" billId={54} autoOpen/>);
    fireEvent.click(await screen.findByText('確認申請內容（未送 EF）'));
    expect(await screen.findByText('尚未確認申請：付款方式、憑證單據尚未取得。其他已帶入資料仍保留，可先儲存草稿。')).toBeTruthy();
    expect(screen.queryByText(/請確認案場、金額及來源附件齊全/)).toBeNull();
  });
  it('shows signed inverter charges and the explicit rounding explanation',async()=>{
    vi.mocked(energyHttp.get).mockResolvedValue({data:{applicationType:'payment',fields:[],pending:[],attachments:[],lineItems:[{key:'discount',description:'電子帳單優惠減收金額',amount:'-10'}],lineItemsReconciled:true,reconciliation:{lineSum:'5034.9',roundedLineSum:'5035',roundingDifference:'0.1',taxBreakdownReconciled:true,message:'營業稅不重複加入明細。'}}} as any);
    render(<EasyFlowApplication base="/api/test" billId={45} autoOpen/>);
    // 付款分項在首屏一行列出，保留負號。
    expect((await screen.findByTestId('ef-line-items')).textContent).toBe('電子帳單優惠減收金額 -10');
    expect(screen.getByText(/明細合計 5034.9 元/)).toBeTruthy();
  });
  it('locks editing while a save is pending so later input cannot be discarded',async()=>{
    const data={applicationType:'invoice',canReview:true,sourceRevision:'s',draftRevision:'d',fields:[{key:'applicant',label:'申請人',value:null,status:'pending',source:'master'}],pending:[],attachments:[]};
    vi.mocked(energyHttp.get).mockResolvedValue({data} as any);
    let finish!:(value:any)=>void;
    vi.mocked(energyHttp.post).mockImplementation(()=>new Promise(resolve=>{finish=resolve;}));
    render(<EasyFlowApplication base="/api/test" billId={44} autoOpen/>);
    fireEvent.click(await screen.findByRole('button',{name:'修改本次申請'}));
    const input=await screen.findByLabelText('申請人');
    fireEvent.click(screen.getByRole('button',{name:'儲存申請草稿'}));
    expect((input as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByRole('button',{name:'關閉'}) as HTMLButtonElement).disabled).toBe(true);
    await act(async()=>finish({data}));
    // 存完回到核對模式；再按修改可繼續輸入。
    fireEvent.click(screen.getByRole('button',{name:'修改本次申請'}));
    expect((screen.getByLabelText('申請人') as HTMLInputElement).disabled).toBe(false);
  });
  it('opens from intake and saves application fields for review without submitting to EF',async()=>{
    const data={applicationType:'invoice',canReview:true,sourceRevision:'source-1',draftRevision:'draft-1',applicationReview:{state:'draft'},fields:[{key:'applicant',label:'申請人',value:null,status:'pending',source:'master'}],pending:[],attachments:[]};
    vi.mocked(energyHttp.get).mockResolvedValue({data} as any);
    vi.mocked(energyHttp.post).mockResolvedValue({data:{...data,applicationReview:{state:'prepared',stale:false}}} as any);
    render(<EasyFlowApplication base="/api/test" billId={43} autoOpen />);
    fireEvent.click(await screen.findByRole('button',{name:'修改本次申請'}));
    fireEvent.change(await screen.findByLabelText('申請人'),{target:{value:'承辦甲'}});
    fireEvent.click(screen.getByRole('button',{name:'儲存申請草稿'}));
    await waitFor(()=>expect(energyHttp.post).toHaveBeenCalledWith('/api/test/bills/43/easyflow-application',expect.objectContaining({sourceRevision:'source-1',draftRevision:'draft-1',action:'save',values:expect.objectContaining({applicant:'承辦甲'})})));
    expect(screen.queryByRole('button',{name:'送出 EasyFlow'})).toBeNull();
  });
  it('loads saved server values, shows pending rules and never offers submit', async () => {
    vi.mocked(energyHttp.get).mockResolvedValue({ status:200,statusText:'OK',headers:{},config:{headers:{} as any}, data: {
      applicationType:'invoice', submissionAllowed:false,
      fields:[{key:'amount',label:'開立金額（未稅）',value:'16874',source:'bill.detailFields.purchaseEnergyFee',status:'available'}],
      pending:[{key:'date',message:'日期定義待確認'}], attachments:[],
    }});
    render(<EasyFlowApplication base="/api/test" billId={42} />);
    fireEvent.click(screen.getByRole('button',{name:'預覽 EasyFlow 申請表'}));
    await screen.findByText('16,874 TWD');
    expect(energyHttp.get).toHaveBeenCalledWith('/api/test/bills/42/easyflow-application');
    expect(screen.getByText('日期定義待確認')).toBeTruthy();
    expect(screen.queryByRole('button',{name:'送出 EasyFlow'})).toBeNull();
  });
  it('shows a failed request without leaving a stale download', async () => {
    vi.mocked(energyHttp.get).mockRejectedValue(new Error('offline'));
    render(<EasyFlowApplication base="/api/test" billId={42} />);
    fireEvent.click(screen.getByRole('button',{name:'預覽 EasyFlow 申請表'}));
    await waitFor(()=>expect(screen.getByText('無法取得申請資料，請重試。')).toBeTruthy());
    expect(screen.queryByRole('button',{name:'下載 JSON（自動化用）'})).toBeNull();
  });
});

it('offers automatic filling after approval and reports the outcome without downloading CSV',async()=>{
 const data={approvalState:'approved',applicationType:'invoice',canReview:true,sourceRevision:'s',draftRevision:'d',fields:[],pending:[],attachments:[],missingHandoffFields:[]};
 vi.mocked(energyHttp.get).mockResolvedValue({data} as any);vi.mocked(energyHttp.post).mockResolvedValue({data:{...data,applicationReview:{state:'confirmed_for_handoff'},efTask:{state:'queued'}}} as any);
 render(<EasyFlowApplication base="/api/test" billId={44} autoOpen/>);
 fireEvent.click(await screen.findByRole('button',{name:'儲存補正並重試 EF'}));
 await screen.findByText(/已排入自動填表/);
 expect(energyHttp.post).toHaveBeenCalledWith('/api/test/bills/44/easyflow-application',expect.objectContaining({action:'confirm'}));
 expect(screen.queryByRole('button',{name:'送出 EasyFlow'})).toBeNull();
});

describe('欄位分級：電費 EF 付款預覽', () => {
  const f=(key:string,label:string,value:string|null,source:string)=>({key,label,value,source,status:value==null?'pending':'available'});
  const base=(over:any={})=>({applicationType:'payment',canReview:true,sourceRevision:'s1',draftRevision:'d1',pending:[],attachments:[{id:9,originalFilename:'原單.pdf'}],
    paymentLineItems:[{key:'usage',description:'甲案場逆變器使用電費',amount:'3221',currency:'TWD'},{key:'rent',description:'甲案場電表租費',amount:'1549',currency:'TWD'}],
    fields:[f('siteName','案場名稱','甲案場','station.name'),f('customerNumber','電號','00-00-0000-00-0','bill.customerNumberRaw'),f('amount','付款申請總金額','4770','abs(bill.detailFields.payableTotal)'),
     f('companyName','公司名稱','合成公司','station.data.easyflowDefaults.companyName'),f('companyCode','EasyFlow 公司代碼','002','station.data.easyflowDefaults.companyCode（未設定則待確認）'),
     f('applicant','申請人','JVSS02','已確認的 EF 表單承辦帳號與部門；案場設定優先'),f('summary','申請摘要／項目說明','承辦改過的摘要','承辦人填寫（申請草稿）'),
     f('paymentMethod','付款方式','匯款','2026-11-25 客戶 EF 填寫規則'),f('meterRentalFee','電表租費（原始正負號）','0','bill.detailFields.meterRentalFee'),f('businessTax','營業稅',null,'bill.detailFields.businessTax')],
    missingHandoffFields:[],...over});
  const dialog=()=>screen.getByRole('dialog');
  it('完整資料：首屏有金額與分項，欄名各出現一次、附來源，按修改前沒有任何輸入框',async()=>{
    vi.mocked(energyHttp.get).mockResolvedValue({data:base()} as any);
    render(<EasyFlowApplication base="/api/test" billId={1} autoOpen/>);
    expect((await screen.findByTestId('ef-amount')).textContent).toBe('4,770 TWD');
    expect(screen.getByTestId('ef-line-items').textContent).toBe('甲案場逆變器使用電費 3,221 ＋ 甲案場電表租費 1,549');
    expect(screen.getByTestId('pending-none')).toBeTruthy();
    expect(dialog().querySelectorAll('input,textarea').length).toBe(0);
    expect(screen.getAllByText('付款方式')).toHaveLength(1);
    const fields=screen.getByTestId('ef-application-fields');
    expect(fields.querySelector('[data-field=companyCode] [data-source]')?.textContent).toBe('案場預設');
    expect(fields.querySelector('[data-field=summary] [data-source]')?.textContent).toBe('本次修改');
    expect(fields.querySelector('[data-field=paymentMethod] [data-source]')?.textContent).toBe('系統規則');
  });
  it('缺值：待補清單點「填寫」直接開啟並聚焦該欄；缺公司名稱給案場設定連結',async()=>{
    const d=base({missingHandoffFields:['companyCode','companyName']});
    d.fields=d.fields.map((x:any)=>x.key==='companyCode'||x.key==='companyName'?{...x,value:null}:x);
    vi.mocked(energyHttp.get).mockResolvedValue({data:d} as any);
    render(<EasyFlowApplication base="/api/test" billId={2} autoOpen stationId={4}/>);
    const list=await screen.findByTestId('pending-list');
    expect(list.textContent).toContain('還缺什麼（2 項）');
    expect(list.querySelector('[data-pending=companyName] a')?.getAttribute('href')).toBe('#/energyStationConsole/4/show?focus=easyflow-defaults');
    // 待補欄只有一處；展開後交給同名輸入欄。
    const fields=screen.getByTestId('ef-application-fields');
    for(const k of ['companyCode','companyName']) {
      expect(list.querySelector(`[data-pending=${k}]`)).toBeTruthy();
      expect(fields.querySelector(`[data-field=${k}]`)).toBeNull();
    }
    fireEvent.click(within(list.querySelector('[data-pending=companyCode]') as HTMLElement).getByRole('button',{name:'填寫'}));
    await waitFor(()=>expect(document.activeElement?.id).toBe('ef-field-companyCode'));
    expect(list.querySelector('[data-pending=companyCode]')).toBeNull();
    expect(fields.querySelectorAll('input,select,textarea')).toHaveLength(1);
    expect(fields.querySelectorAll('fieldset')).toHaveLength(0);
    expect(fields.querySelector('[data-field=paymentMethod] dd')?.textContent).toBe('匯款');
  });
  it('修改付款申請時，合約選項與摘要各只有一個欄名，沒有多層欄框',async()=>{
    const data=base();
    data.fields.push(f('contractOption','有合約／簽呈選項','一般付款 > 有合約／簽呈','station.data.easyflowDefaults.contractOption'));
    vi.mocked(energyHttp.get).mockResolvedValue({data} as any);
    render(<EasyFlowApplication base="/api/test" billId={9} autoOpen/>);
    fireEvent.click(await screen.findByRole('button',{name:'修改本次申請'}));
    const group=screen.getByTestId('ef-application-fields');
    const select=within(group).getByRole('combobox',{name:'有無合約'}) as HTMLSelectElement;
    expect(select.value).toBe('一般付款 > 有合約／簽呈');
    expect([...select.options].map(option=>option.value)).toEqual(['','一般付款 > 有合約／簽呈','無合約']);
    expect(within(group).getAllByText('有無合約')).toHaveLength(1);
    expect(within(group).getAllByText('申請摘要')).toHaveLength(1);
    expect(within(group).getByRole('textbox',{name:'申請摘要'}).tagName).toBe('TEXTAREA');
    expect(group.querySelector('fieldset,.MuiPaper-outlined')).toBeNull();
  });
  it('唯讀：沒有輸入框、沒有禁用框、沒有修改與儲存按鈕，值以文字呈現',async()=>{
    vi.mocked(energyHttp.get).mockResolvedValue({data:base({canReview:false})} as any);
    render(<EasyFlowApplication base="/api/test" billId={3} autoOpen/>);
    await screen.findByTestId('ef-amount');
    expect(dialog().querySelectorAll('input,textarea').length).toBe(0);
    expect(screen.queryByRole('button',{name:'修改本次申請'})).toBeNull();
    expect(screen.queryByRole('button',{name:'儲存申請草稿'})).toBeNull();
    expect(screen.getByText('匯款')).toBeTruthy();
  });
  it('零值與缺值分開：已知 0 標「已確認為 0」，未取得顯示「未提供」，總額缺值顯示待補不顯示 0',async()=>{
    const d=base();d.fields=d.fields.map((x:any)=>x.key==='amount'?{...x,value:null}:x);
    vi.mocked(energyHttp.get).mockResolvedValue({data:d} as any);
    render(<EasyFlowApplication base="/api/test" billId={4} autoOpen/>);
    expect((await screen.findByTestId('ef-amount')).textContent).toBe('待補');
    const bill=screen.getByTestId('ef-bill-fields');
    expect(bill.querySelector('[data-field=meterRentalFee]')?.getAttribute('data-state')).toBe('zero');
    expect(bill.querySelector('[data-field=meterRentalFee]')?.textContent).toContain('（已確認為 0）');
    expect(bill.querySelector('[data-field=businessTax]')?.textContent).toContain('未提供');
  });
  it('只送本次改過的欄；清空本次修改送空字串（恢復預設）；取消回復已存值',async()=>{
    vi.mocked(energyHttp.get).mockResolvedValue({data:base()} as any);
    vi.mocked(energyHttp.post).mockResolvedValue({data:base()} as any);
    render(<EasyFlowApplication base="/api/test" billId={5} autoOpen/>);
    fireEvent.click(await screen.findByRole('button',{name:'修改本次申請'}));
    fireEvent.change(screen.getByLabelText('申請人'),{target:{value:'JVSS09'}});
    fireEvent.click(screen.getByRole('button',{name:'取消修改'}));
    expect(screen.getByText('JVSS02')).toBeTruthy();
    fireEvent.click(screen.getByRole('button',{name:'修改本次申請'}));
    fireEvent.change(screen.getByLabelText('申請人'),{target:{value:'JVSS09'}});
    fireEvent.change(screen.getByLabelText('申請摘要'),{target:{value:''}});
    fireEvent.click(screen.getByRole('button',{name:'儲存申請草稿'}));
    await waitFor(()=>expect(energyHttp.post).toHaveBeenLastCalledWith('/api/test/bills/5/easyflow-application',{sourceRevision:'s1',draftRevision:'d1',action:'save',values:{applicant:'JVSS09',summary:''}}));
  });
});
it('shows the Tianneng SOP without claiming attachments are already complete',async()=>{
 vi.mocked(energyHttp.get).mockResolvedValue({data:{applicationType:'invoice',fields:[],pending:[],attachments:[],invoiceSop:{instructions:['只開立發票，不申請付款。','新案場另附購售電合約，附件需另核對。'],receiptDateNote:'一般案場收款日依申請表確認。'}}} as any);
 render(<EasyFlowApplication base="/api/test" billId={16} autoOpen/>);
 expect((await screen.findByTestId('tianneng-invoice-sop')).textContent).toContain('新案場另附購售電合約');
 expect(screen.getByText('尚未取得來源附件')).toBeTruthy();
 expect(screen.queryByRole('button',{name:'送出 EasyFlow'})).toBeNull();
});

it('shows unique invoice attachment pages and merged download without a submit button',async()=>{
 vi.mocked(energyHttp.get).mockResolvedValue({data:{applicationType:'invoice',fields:[],pending:[],attachments:[{id:14,originalFilename:'packet.pdf'}],invoiceAttachmentPairing:{state:'matched',message:'已依發電電號與計費月份配對',filename:'merged.pdf',parts:[{attachmentId:14,pages:[4],role:'tiannengBill'},{attachmentId:14,pages:[5,6,7,8,9],role:'taipowerFeeList'}],candidates:[]}}} as any);
 render(<EasyFlowApplication base="/api/test" billId={16} autoOpen/>);
 expect(await screen.findByTestId('invoice-attachment-pairing')).toHaveTextContent('第 5、6、7、8、9 頁');expect(screen.getByRole('button',{name:'預覽合併開票附件'})).toBeTruthy();expect(screen.getByRole('button',{name:'下載合併開票附件'})).toBeTruthy();expect(screen.queryByRole('button',{name:'送出 EasyFlow'})).toBeNull();
});
 it('opens the companion payment and saves it separately from the invoice',async()=>{
 const invoice={applicationType:'invoice',fields:[],pending:[],attachments:[],relatedApplications:[{applicationType:'payment'}]};
 const payment={applicationType:'payment',applicationPurpose:'payment',canReview:true,sourceRevision:'sp',draftRevision:'dp',fields:[{key:'summary',label:'申請摘要',value:'案場電表租費'}],pending:[],attachments:[]};
 vi.mocked(energyHttp.get).mockImplementation(async(url:any)=>({data:String(url).includes('purpose=payment')?payment:invoice}) as any);
 vi.mocked(energyHttp.post).mockResolvedValue({data:payment} as any);
 render(<EasyFlowApplication base="/api/test" billId={321} autoOpen/>);
 fireEvent.click(await screen.findByText('同張單據的費用付款申請'));
 await waitFor(()=>expect(energyHttp.get).toHaveBeenCalledWith('/api/test/bills/321/easyflow-application?purpose=payment'));
 fireEvent.click(await screen.findByText('確認申請內容（未送 EF）'));
 await waitFor(()=>expect(energyHttp.post).toHaveBeenCalledWith('/api/test/bills/321/easyflow-application',expect.objectContaining({purpose:'payment',sourceRevision:'sp'})));
 });
