import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { vi, describe, it, expect } from 'vitest';
import EasyFlowApplication from './EasyFlowApplication';
import { energyHttp } from '@/api/energy';
vi.mock('@/api/energy', () => ({ energyHttp: { get: vi.fn(), post:vi.fn() } }));

describe('EasyFlow application preparation', () => {
  it('shows the actual missing fields instead of blaming attachments and amount',async()=>{
    vi.mocked(energyHttp.get).mockResolvedValue({data:{applicationType:'payment',canReview:true,sourceRevision:'s',draftRevision:'d',fields:[{key:'paymentMethod',label:'付款方式',value:null},{key:'voucherStatus',label:'憑證狀態',value:null}],pending:[],attachments:[{id:1,originalFilename:'real.pdf'}]}} as any);
    vi.mocked(energyHttp.post).mockRejectedValue({response:{status:422,data:{code:'application_source_incomplete',details:{missingFields:['paymentMethod','voucherStatus']}}}});
    render(<EasyFlowApplication base="/api/test" billId={54} autoOpen/>);
    fireEvent.click(await screen.findByText('確認申請內容（未送 EF）'));
    expect(await screen.findByText('尚未確認申請：付款方式、憑證狀態尚未取得。其他已帶入資料仍保留，可先儲存草稿。')).toBeTruthy();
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
 fireEvent.click(await screen.findByRole('button',{name:'確認內容並自動填入 EF'}));
 await screen.findByText(/已排入自動填表/);
 expect(energyHttp.post).toHaveBeenCalledWith('/api/test/bills/44/easyflow-application',expect.objectContaining({action:'confirm'}));
 expect(screen.queryByRole('button',{name:'送出 EasyFlow'})).toBeNull();
});
