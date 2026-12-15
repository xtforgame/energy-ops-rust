import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,it,expect,vi} from 'vitest';
import {energyHttp} from '@/api/energy';
import {NewSiteTask} from './NewSiteTask';
vi.mock('@/api/energy',()=>({energyHttp:{post:vi.fn()}}));
afterEach(()=>{cleanup();vi.resetAllMocks();});
const setup=()=>{render(<NewSiteTask base="/test" open onClose={()=>{}} onCreated={()=>{}} subsidiaries={[]}/>);fireEvent.change(screen.getByTestId('newsite-name'),{target:{value:'新案場'}});};
const typeMeter=(v:string)=>fireEvent.change(screen.getByTestId('newsite-customerNumber'),{target:{value:v}});

it('沒有「來源文件沒有電號」例外開關，電號欄必填且提示自訂唯一代號',()=>{
  setup();
  expect(screen.queryByText(/來源文件沒有電號/)).toBeNull();
  expect(screen.queryByTestId('newsite-noMeterReason')).toBeNull();
  expect(screen.getByText(/無正式電號之特殊案場請自訂唯一英數代號（例：NO-METER-01）/)).toBeTruthy();
  expect((screen.getByTestId('newsite-customerNumber') as HTMLInputElement).required).toBe(true);
});

it.each([['空白',''],['全空白','   '],['純符號','-- /'],['純中文','無電號特殊案場']])('%s電號在送出前被擋',(_,v)=>{
  setup();typeMeter(v);fireEvent.click(screen.getByTestId('newsite-save'));
  expect(energyHttp.post).not.toHaveBeenCalled();
  expect(screen.getByText('請輸入含英數字元的有效電號或唯一代號（例如 NO-METER-01）')).toBeTruthy();
});

it('自訂英數唯一代號可以送出，不帶例外旗標',async()=>{
  setup();typeMeter(' NO-METER-01 ');vi.mocked(energyHttp.post).mockResolvedValue({data:{id:9}} as any);
  fireEvent.click(screen.getByTestId('newsite-save'));
  await waitFor(()=>expect(energyHttp.post).toHaveBeenCalledWith('/test/stations',{name:'新案場',customerNumber:'NO-METER-01'}));
});

it('explains duplicate meter and retains entered fields',async()=>{setup();typeMeter('20-72-7017-93-7');vi.mocked(energyHttp.post).mockRejectedValue({response:{status:409,data:{code:'station_meter_duplicate'}}});fireEvent.click(screen.getByTestId('newsite-save'));await screen.findByText('這個電號（或自訂代號）已登記於現有案場，請搜尋原案場，或改用其他不重複的代號。');expect((screen.getByTestId('newsite-customerNumber') as HTMLInputElement).value).toBe('20-72-7017-93-7');});
