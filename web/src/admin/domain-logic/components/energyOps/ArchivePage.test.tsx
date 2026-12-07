import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import ArchivePage from './ArchivePage';import {energyHttp} from '@/api/energy';
vi.mock('@/api/energy',()=>({energyBase:()=>'/energy',energyHttp:{get:vi.fn(),post:vi.fn()}}));
vi.mock('@/platform/selection/store',()=>({useSelection:()=>({organizationId:1})}));
vi.mock('react-admin',()=>({useNotify:()=>notify}));vi.mock('./shared',()=>({EnergyPageFrame:({children}:any)=>children}));const notify=vi.fn();
afterEach(()=>{cleanup();vi.clearAllMocks();});
it('shows archive destination and retry reason; saves config including concurrency version',async()=>{
 const config={enabled:false,root:'',dateField:'billingPeriodEnd',yearFormat:'gregorian',version:3};
 vi.mocked(energyHttp.get).mockImplementation(async(url:any)=>({data:url.endsWith('/config')?{config,canManage:true}:{items:[{id:1,originalFilename:'123.pdf',state:'archived',result:{destination:'\\\\server\\share\\123.pdf'}},{id:2,originalFilename:'456.pdf',state:'retry',result:{reason:'ENOENT'},retryAt:'2026-12-07T05:00:00Z'}],nextAfter:null}}) as any);
 vi.mocked(energyHttp.post).mockResolvedValue({data:{}} as any);render(<ArchivePage/>);
 await screen.findByText(/123.pdf · 已歸檔/);expect(screen.getByText(/公槽或檔案尚未連線/)).toBeInTheDocument();
 fireEvent.click(screen.getByRole('button',{name:'設定路徑與日期分類'}));
 fireEvent.change(screen.getByLabelText('公槽根路徑'),{target:{value:'\\\\server\\share'}});fireEvent.click(screen.getByRole('button',{name:'儲存設定'}));
 await waitFor(()=>expect(energyHttp.post).toHaveBeenCalledWith('/energy/archive/config',{...config,root:'\\\\server\\share'}));
});
it('read-only viewers cannot edit archive settings',async()=>{
 vi.mocked(energyHttp.get).mockImplementation(async(url:any)=>({data:url.endsWith('/config')?{config:{enabled:false},canManage:false}:{items:[],nextAfter:null}}) as any);render(<ArchivePage/>);
 await screen.findByText('目前沒有上傳的 PDF。');expect(screen.queryByRole('button',{name:'設定路徑與日期分類'})).toBeNull();
});
