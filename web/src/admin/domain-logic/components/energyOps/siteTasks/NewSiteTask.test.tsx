import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,it,expect,vi} from 'vitest';
import {energyHttp} from '@/api/energy';
import {NewSiteTask} from './NewSiteTask';
vi.mock('@/api/energy',()=>({energyHttp:{post:vi.fn()}}));
afterEach(()=>{cleanup();vi.resetAllMocks();});
const setup=()=>{render(<NewSiteTask base="/test" open onClose={()=>{}} onCreated={()=>{}} subsidiaries={[]}/>);fireEvent.change(screen.getByTestId('newsite-name'),{target:{value:'新案場'}});};
it('rejects blank meter before posting',()=>{setup();fireEvent.click(screen.getByTestId('newsite-save'));expect(energyHttp.post).not.toHaveBeenCalled();expect(screen.getByText(/請填電號/)).toBeTruthy();});
it('requires and saves an explicit no-meter reason',async()=>{setup();fireEvent.click(screen.getByLabelText('特殊案場：來源文件沒有電號'));fireEvent.click(screen.getByTestId('newsite-save'));expect(energyHttp.post).not.toHaveBeenCalled();fireEvent.change(screen.getByTestId('newsite-noMeterReason'),{target:{value:'轉供單僅提供名稱'}});vi.mocked(energyHttp.post).mockResolvedValue({data:{id:9}} as any);fireEvent.click(screen.getByTestId('newsite-save'));await waitFor(()=>expect(energyHttp.post).toHaveBeenCalledWith('/test/stations',expect.objectContaining({noMeterException:true,noMeterReason:'轉供單僅提供名稱'})));});

it('explains duplicate meter and retains entered fields',async()=>{setup();fireEvent.change(screen.getByTestId('newsite-customerNumber'),{target:{value:'20-72-7017-93-7'}});vi.mocked(energyHttp.post).mockRejectedValue({response:{status:409,data:{code:'station_meter_duplicate'}}});fireEvent.click(screen.getByTestId('newsite-save'));await screen.findByText('這個電號已登記於現有案場，請搜尋原案場，不要重複新增。');expect((screen.getByTestId('newsite-customerNumber') as HTMLInputElement).value).toBe('20-72-7017-93-7');});
