import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import BillReviewGroupField from './BillReviewGroupField';
import {energyHttp} from '@/api/energy';
vi.mock('@/api/energy',()=>({energyHttp:{patch:vi.fn()}}));
afterEach(()=>{cleanup();vi.clearAllMocks();});
it('requires an explicit selection and reloads the bill after saving',async()=>{
 const saved=vi.fn();vi.mocked(energyHttp.patch).mockResolvedValue({} as any);
 render(<BillReviewGroupField base="/energy" billId={5} value={null} editable onSaved={saved}/>);
 expect(energyHttp.patch).not.toHaveBeenCalled();
 fireEvent.mouseDown(screen.getByRole('combobox'));
 fireEvent.click(await screen.findByRole('option',{name:'台電電費單審核人員'}));
 await waitFor(()=>expect(saved).toHaveBeenCalledOnce());
 expect(energyHttp.patch).toHaveBeenCalledWith('/energy/bills/5',{reviewGroup:'bill-reviewers'});
});
it('locks the group once editing is unavailable',()=>{
 render(<BillReviewGroupField base="/energy" billId={5} value="bill-reviewers" editable={false} onSaved={()=>{}}/>);
 expect(screen.queryByRole('combobox')).toBeNull();
 expect(screen.getByText('台電電費單審核人員')).toBeVisible();
});
it('keeps a failed save visible and does not report success',async()=>{
 const saved=vi.fn();vi.mocked(energyHttp.patch).mockRejectedValue(new Error('offline'));
 render(<BillReviewGroupField base="/energy" billId={5} value={null} editable onSaved={saved}/>);
 fireEvent.mouseDown(screen.getByRole('combobox'));fireEvent.click(await screen.findByRole('option',{name:'天能電費單審核人員'}));
 expect(await screen.findByRole('alert')).toHaveTextContent('審核組別未儲存');expect(saved).not.toHaveBeenCalled();
});
