import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import {BillInvoice} from './BillInvoice';
import {energyHttp} from '@/api/energy';
vi.mock('@/api/energy',()=>({energyHttp:{post:vi.fn()}}));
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
