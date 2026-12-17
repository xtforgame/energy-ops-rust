import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import {BillInvoice,ReceivedInvoice} from './BillInvoice';
import {energyHttp} from '@/api/energy';
vi.mock('@/api/energy',()=>({energyHttp:{get:vi.fn(),post:vi.fn()}}));
afterEach(()=>{cleanup();vi.clearAllMocks();});
it('never uses application date as issue time and retains archived original',async()=>{
 const reload=vi.fn().mockResolvedValue(undefined);
 const bill:any={id:7,docType:'renewableSurplus',detailFields:{purchaseEnergyFee:'99578'},issuedAt:'2026-12-01',ledger:{destination:'Z:/台電/原檔.pdf',invoices:[{id:44,issued:'2026-12-10 08:33',net:'99578',name:'開票.pdf'}]}};
 render(<BillInvoice bill={bill} base="/e" station="白河" reload={reload}/>);
 fireEvent.click(screen.getByText(/發票與歸檔/));
 expect(screen.getByText(/下載 開票.pdf/)).toHaveAttribute('href','/e/attachments/44/download');
 expect(screen.getByText(/原檔.pdf/)).toBeTruthy();
 expect(screen.getByLabelText(/發票開立時間/)).toHaveValue('');
 fireEvent.change(screen.getByLabelText(/發票開立時間/),{target:{value:'2026-12-14T12:15'}});
 fireEvent.change(screen.getByLabelText('發票 PDF'),{target:{files:[new File(['%PDF-'],'x.pdf')]}});
 fireEvent.click(screen.getByText('歸檔到平台'));
 await waitFor(()=>expect(reload).toHaveBeenCalled());
 expect(energyHttp.post).toHaveBeenCalledWith('/e/bills/7/invoice-pdf',expect.any(FormData),{params:{issued:'2026-12-14T12:15',net:'99578'}});
});
it('does not use one meter amount for a combined invoice',()=>{
 render(<BillInvoice base="/e" station="北港" reload={vi.fn()} bill={{id:2,docType:'retailerSale',ledger:{combined:true,leader:1},detailFields:{purchaseEnergyFee:'777'}} as any}/>);
 fireEvent.click(screen.getByText(/發票與歸檔/));
 expect(screen.getByLabelText(/實際開立金額/)).toHaveValue('');
 expect(screen.getByText('歸檔到平台')).toBeDisabled();
});

it('links an existing PDF only after choosing a bill and entering the invoice values',async()=>{
 vi.mocked(energyHttp.get).mockResolvedValueOnce({data:[{id:8,stationId:2,customerNumberRaw:'123'}]} as any).mockResolvedValueOnce({data:[{id:2,name:'測試案場'}]} as any).mockResolvedValueOnce({data:new Blob(['%PDF-'])} as any);
 render(<ReceivedInvoice base="/e" id={11} name="HU00781986.pdf"/>);
 fireEvent.click(screen.getByText('關聯電費單與歸檔'));
 fireEvent.click(await screen.findByText(/測試案場/));
 expect(await screen.findByText(/使用已收附件/)).toBeVisible();
 expect(energyHttp.post).not.toHaveBeenCalled();
 fireEvent.change(screen.getByLabelText(/發票開立時間/),{target:{value:'2026-12-14T12:15'}});
 fireEvent.change(screen.getByLabelText(/實際開立金額/),{target:{value:'4000'}});
 fireEvent.click(screen.getByText('歸檔到平台'));
 await waitFor(()=>expect(energyHttp.post).toHaveBeenCalledOnce());
 const [url,form]=vi.mocked(energyHttp.post).mock.calls[0];
 expect(url).toBe('/e/bills/8/invoice-pdf');
 expect(((form as FormData).get('file') as File).name).toBe('HU00781986.pdf');
});
