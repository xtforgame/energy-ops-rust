import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import EnergyReportsPage from './EnergyReportsPage';
import {energyHttp} from '@/api/energy';
vi.mock('@/api/energy',()=>({energyBase:()=>'/energy',energyHttp:{get:vi.fn()}}));
vi.mock('@/platform/selection/store',()=>({useSelection:()=>({organizationId:1})}));
vi.mock('./shared',()=>({EnergyPageFrame:({children}:any)=>children}));
afterEach(()=>{cleanup();vi.clearAllMocks();});
it('keeps exact decimals and sends selected filters',async()=>{
 vi.mocked(energyHttp.get).mockResolvedValue({data:{items:[{kind:'rent',stationName:'甲',companyName:'乙',periodStart:'2026-10-01',periodEnd:'2026-12-31',systemRentAmount:'9007199254740993.10',generationKwh:null,actualPaidAmount:null,paymentState:'unknown'}],stations:[{id:7,name:'甲'}],companies:[{id:8,name:'乙'}],summary:{generationKwh:{knownTotal:null,missingCount:0},systemRentAmount:{knownTotal:'9007199254740993.10',missingCount:0}}}} as any);
 render(<EnergyReportsPage/>);await screen.findAllByText('9007199254740993.10');
 expect(screen.getByText(/付款狀態尚未串接付款憑證/)).toBeInTheDocument();
 fireEvent.change(screen.getByLabelText('案場'),{target:{value:'7'}});
 fireEvent.change(screen.getByLabelText('公司'),{target:{value:'8'}});
 fireEvent.change(screen.getByLabelText('付款狀態'),{target:{value:'unknown'}});
 fireEvent.change(screen.getByLabelText('年度'),{target:{value:'2026'}});
 fireEvent.change(screen.getByLabelText('月份'),{target:{value:'10'}});
 expect(screen.getByRole('button',{name:'匯出 CSV'})).toBeDisabled();
 fireEvent.click(screen.getByRole('button',{name:'查詢'}));
 await waitFor(()=>expect(energyHttp.get).toHaveBeenLastCalledWith('/energy/reports?stationId=7&companyId=8&year=2026&month=10&paymentState=unknown'));
});
it('shows errors and disables export',async()=>{
 vi.mocked(energyHttp.get).mockRejectedValue({response:{status:403}});render(<EnergyReportsPage/>);
 await screen.findByText('無權限讀取報表');expect(screen.getByRole('button',{name:'匯出 CSV'})).toBeDisabled();
});
