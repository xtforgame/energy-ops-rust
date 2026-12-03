import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import RentApplication from './RentApplication';
import {energyHttp} from '@/api/energy';
vi.mock('@/api/energy',()=>({energyHttp:{get:vi.fn()}}));
afterEach(()=>{cleanup();vi.clearAllMocks();});
it('shows failed contract calculation instead of claiming no rent payable',async()=>{
 vi.mocked(energyHttp.get).mockResolvedValue({data:{applications:[],notPayable:[],unresolved:[{contractId:1,contractNo:'TEST-LEASE',periodStart:'2026-07-01',reason:'合約效期不符'}]}} as any);
 render(<RentApplication base="/energy" stationId={2}/>);fireEvent.click(screen.getByTestId('rent-application-open'));
 expect(await screen.findByRole('alert')).toHaveTextContent('TEST-LEASE 2026-07-01：合約效期不符');
 expect(screen.queryByTestId('rent-application-none')).toBeNull();
});
it('does not display empty-success wording after a network failure',async()=>{
 vi.mocked(energyHttp.get).mockRejectedValue(new Error('offline'));
 render(<RentApplication base="/energy" stationId={2}/>);fireEvent.click(screen.getByTestId('rent-application-open'));
 expect(await screen.findByRole('alert')).toHaveTextContent('無法取得租金付款申請');
 expect(screen.queryByTestId('rent-application-none')).toBeNull();
});
