import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import ArchivePage from './ArchivePage';import {energyHttp} from '@/api/energy';
vi.mock('@/api/energy',()=>({energyBase:()=>'/energy',energyHttp:{get:vi.fn(),post:vi.fn()}}));
vi.mock('@/platform/selection/store',()=>({useSelection:()=>({organizationId:1})}));
vi.mock('react-admin',async(orig)=>({...(await orig<any>()),useNotify:()=>notify}));vi.mock('./shared',()=>({EnergyPageFrame:({children}:any)=>children}));const notify=vi.fn();
afterEach(()=>{cleanup();vi.clearAllMocks();});
it('shows archive destination and retry reason; saves config including concurrency version',async()=>{
 const config={enabled:false,root:'',dateField:'billingPeriodEnd',yearFormat:'gregorian',version:3};
 vi.mocked(energyHttp.get).mockImplementation(async(url:any)=>({data:url.endsWith('/config')?{config,canManage:true}:{items:[{id:1,originalFilename:'123.pdf',state:'archived',result:{destination:'\\\\server\\share\\123.pdf'}},{id:2,originalFilename:'456.pdf',state:'retry',result:{reason:'ENOENT'},retryAt:'2026-12-07T05:00:00Z'}],nextAfter:null}}) as any);
 vi.mocked(energyHttp.post).mockResolvedValue({data:{}} as any);render(<ArchivePage/>);
 // 卡 20261216-0757：檔名與狀態分開（狀態改膠囊），斷言同一列裡兩者都在。
 await screen.findByText('123.pdf');expect(screen.getAllByTestId('archive-row')[0].textContent).toContain('已歸檔');expect(screen.getByText(/公槽或檔案尚未連線/)).toBeInTheDocument();
 fireEvent.click(screen.getByRole('button',{name:'設定路徑與日期分類'}));
 fireEvent.change(screen.getByLabelText('公槽根路徑'),{target:{value:'\\\\server\\share'}});fireEvent.click(screen.getByRole('button',{name:'儲存設定'}));
 await waitFor(()=>expect(energyHttp.post).toHaveBeenCalledWith('/energy/archive/config',{...config,root:'\\\\server\\share'}));
});
it('read-only viewers cannot edit archive settings',async()=>{
 vi.mocked(energyHttp.get).mockImplementation(async(url:any)=>({data:url.endsWith('/config')?{config:{enabled:false},canManage:false}:{items:[],nextAfter:null}}) as any);render(<ArchivePage/>);
 await screen.findByText('目前沒有上傳的 PDF。');expect(screen.queryByRole('button',{name:'設定路徑與日期分類'})).toBeNull();
});

it('finance archive uses title month and permits a company fallback without a staff label',async()=>{
 const config={enabled:false,root:'',dateField:'noticeYearMonth',yearFormat:'gregorian',layout:'finance',version:2,companyAliases:{'京承能源股份有限公司':'京承'},taipowerFolderLabels:{}};
 vi.mocked(energyHttp.get).mockImplementation(async(url:any)=>({data:url.endsWith('/config')?{config,canManage:true}:{items:[],nextAfter:null}}) as any);
 vi.mocked(energyHttp.post).mockResolvedValue({data:{}} as any);render(<ArchivePage/>);
 await screen.findByText('目前沒有上傳的 PDF。');fireEvent.click(screen.getByRole('button',{name:'設定路徑與日期分類'}));
 expect(screen.getByText('電費單最上方年月（通知年月）')).toBeInTheDocument();
 expect(screen.getByLabelText('京承能源股份有限公司 的台電指定分類（選填）')).toHaveValue('');
 fireEvent.click(screen.getByRole('button',{name:'儲存設定'}));
 await waitFor(()=>expect(energyHttp.post).toHaveBeenCalledWith('/energy/archive/config',config));
});

it('收信異常與多電號審核狀態分開呈現',async()=>{
 vi.mocked(energyHttp.get).mockImplementation(async(url:any)=>({data:url.endsWith('/config')?{config:{enabled:false},mailAudit:{at:'2026-12-17T01:00:00Z',pending:1,pendingRetries:2,issues:[{name:'missing.pdf',status:'download_missing'}]}}:{items:[{id:4,batchId:8,mail:{date:'2026-11-10',count:2},originalFilename:'both.pdf',state:'queued',bills:[{id:10,meter:'111',approval:'approved'},{id:11,meter:'222',approval:'pending'}]}]}}) as any);
 render(<ArchivePage/>);
 await screen.findByText(/missing.pdf/);
 expect(screen.getByText(/首次收信 2026/).textContent).toContain('2 封來源');
 expect(screen.getByText(/單據 #11/).textContent).toContain('待審核');
 expect(screen.getByText(/單據 #10/).textContent).toContain('審核通過');
});
