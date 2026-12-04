import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import RentApplication from './RentApplication';
import {energyHttp} from '@/api/energy';
vi.mock('@/api/energy',()=>({energyHttp:{get:vi.fn()}}));
afterEach(()=>{cleanup();vi.clearAllMocks();});
it('shows canonical amounts and keeps conflicting legacy snapshots outside totals',async()=>{
 vi.mocked(energyHttp.get).mockResolvedValue({data:{items:[{stationName:'測試案場',payee:'地主甲',periodStart:'2026-11-01',periodEnd:'2026-11-30',grossRent:'9000',baseRent:'9000',tax:'0',application:{fields:{},state:'dataConfirmed'},issues:[],sourceBlockers:[]}],applications:[],legacyDrafts:[{contractNo:'OLD',periodStart:'2026-11-01',savedDraft:{periodEnd:'2026-11-30',baseRent:'1000',receipts:[]}}],unresolved:[{contractId:1,contractNo:'OLD',reason:'請核對是否重複'}]}} as any);
 render(<RentApplication base="/energy" stationId={2}/>);fireEvent.click(screen.getByTestId('rent-application-open'));
 expect(await screen.findByTestId('rent-canonical-card')).toHaveTextContent('9000');
 expect(screen.getByTestId('rent-canonical-card')).toHaveTextContent('已確認資料，尚未送出');
 expect(screen.getByTestId('rent-legacy-draft')).toHaveTextContent('原存基礎試算：1000');
 expect(screen.queryByTestId('rent-application-card')).toBeNull();
 expect(screen.queryByTestId('rent-application-none')).toBeNull();
 expect(screen.getByRole('button',{name:'預覽地主租金付款'})).toBeTruthy();
});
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
