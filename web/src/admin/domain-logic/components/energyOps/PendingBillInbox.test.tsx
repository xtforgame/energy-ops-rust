import {cleanup,render,screen,waitFor} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import PendingBillInbox,{pendingItems} from './PendingBillInbox';
import {energyHttp} from '@/api/energy';
vi.mock('@/api/energy',()=>({energyBase:()=>'/energy',energyHttp:{get:vi.fn()}}));
vi.mock('@/platform/selection/store',()=>({useSelection:()=>({organizationId:1})}));
vi.mock('react-router-dom',()=>({useNavigate:()=>vi.fn()}));
vi.mock('./BillDetailDrawer',()=>({default:()=>null}));
afterEach(()=>{cleanup();vi.clearAllMocks();});
it('shows new OCR work but not already submitted or discarded work',()=>{
 const items=pendingItems([{id:4,items:[{id:1,status:'extracted',billId:8},{id:2,status:'extracted',executionId:6},{id:3,status:'discarded'},{id:4,status:'failed'},{id:5,status:'classified',splitDocument:true}]}]);
 expect(items.map(x=>x.id)).toEqual([1,4]);expect(items[0].batchId).toBe(4);
});
it('reads the real paged API shape; a removed legacy bill does not hide a new bill',async()=>{
 vi.mocked(energyHttp.get).mockImplementation(async(url:any)=>{
  if(url==='/energy/ingest-batches?pendingOnly=true')return {data:{items:[{id:4,pendingCount:2}]}} as any;
  if(url==='/energy/ingest-batches/4')return {data:{id:4,items:[{id:1,billId:10,status:'extracted',originalFilename:'new.pdf'},{id:2,billId:9,status:'extracted',originalFilename:'old.pdf'}]}} as any;
  if(url==='/energy/bills/10')return {data:{station:{name:'正確案場'},customerNumberRaw:'123'}} as any;
  throw {response:{status:404}};
 });
 render(<PendingBillInbox/>);await screen.findByText('正確案場');
 expect(screen.getByRole('button',{name:'核對這張單'})).toBeTruthy();
 expect(screen.getByText('原單已移除，請查看收件紀錄。')).toBeTruthy();
 await waitFor(()=>expect(energyHttp.get).toHaveBeenCalledTimes(4));
});

it("does not ask finance to submit supporting fee lists",()=>{expect(pendingItems([{id:1,items:[{id:5,status:"supporting"}]}])).toEqual([]);});
