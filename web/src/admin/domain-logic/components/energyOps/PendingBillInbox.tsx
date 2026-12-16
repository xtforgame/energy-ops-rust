import * as React from 'react';
import {Alert,Box,Button,Stack,Typography} from '@mui/material';
import {energyHttp,energyBase} from '@/api/energy';
import {useSelection} from '@/platform/selection/store';
import {useNavigate} from 'react-router-dom';
import BillDetailDrawer from './BillDetailDrawer';
import {PageHeader,SectionCard} from './uiKit';

/** 組合頁（我的工作／等我處理）要知道的狀態：載入中、讀取失敗、筆數。三者分開，不能把「讀不到」當成「沒有」。 */
export interface SectionState { loaded: boolean; loading: boolean; error: boolean; count: number }

export const pendingItems=(batches:any[])=>batches.flatMap(b=>(b.items??[]).filter((i:any)=>!i.executionId&&!i.splitDocument&&!['submitted','discarded','duplicate','split','supporting'].includes(i.status)).map((i:any)=>({...i,batchId:b.id})));

/**
 * 新收到、尚未核對的單據。
 * - 獨立使用（沒有 embedded）：照舊自己有標題列、「更新待辦」與空白說明。
 * - 內嵌在「我的工作／等我處理」（卡 20261209-1202 第三輪）：標題與工作台各區同一層級（卡片＋subtitle1＋筆數），
 *   不放自己的重新整理（組合頁頁首那一顆一起刷新，refreshKey 變了就重抓）、沒有資料時不印任何字（整頁空狀態由組合頁決定），
 *   讀取失敗仍留在本區顯示；狀態用 onState 回報。
 */
export default function PendingBillInbox({embedded=false,refreshKey=0,onState}:{embedded?:boolean;refreshKey?:number;onState?:(s:SectionState)=>void}={}){
 const org=useSelection()?.organizationId,base=energyBase(org),navigate=useNavigate();
 const [rows,setRows]=React.useState<any[]>([]),[error,setError]=React.useState(''),[bill,setBill]=React.useState<number|null>(null),[loading,setLoading]=React.useState(false),[loaded,setLoaded]=React.useState(false);
 const generation=React.useRef(0);
 const load=React.useCallback(async()=>{if(!org)return;const request=++generation.current;setLoading(true);try{
  const r=await energyHttp.get(`${base}/ingest-batches?pendingOnly=true`);
  const batches=[];
  // Bound parallel requests; keep every pending batch, not only the first page of examples.
  const pending=((Array.isArray(r.data)?r.data:r.data.items??[]) as any[]).filter(b=>b.pendingCount>0);
  for(let i=0;i<pending.length;i+=4)batches.push(...await Promise.all(pending.slice(i,i+4).map(b=>energyHttp.get(`${base}/ingest-batches/${b.id}`).then(r=>r.data))));
  const items=pendingItems(batches);
  for(let i=0;i<items.length;i+=4)await Promise.all(items.slice(i,i+4).map(async x=>{if(x.billId){try{const r=await energyHttp.get(`${base}/bills/${x.billId}`);x.bill=r.data;}catch(e:any){x.unavailable=true;x.errorMessage=e?.response?.status===404?'原單已移除，請查看收件紀錄。':'這張單暫時無法讀取；不影響其他待辦。';}}}));
  if(request===generation.current){setRows(items);setError('');}
 }catch{if(request===generation.current)setError('新收單據暫時無法讀取，請稍後重新整理。');}finally{if(request===generation.current){setLoading(false);setLoaded(true);}}},[org,base]);
 React.useEffect(()=>{void load();const t=setInterval(()=>{if(bill==null)void load();},15000);return()=>{generation.current++;clearInterval(t);};},[load,bill]);
 // 組合頁按了頁首的重新整理：重抓（第一次載入由上面那個 effect 負責）。
 const first=React.useRef(true);
 React.useEffect(()=>{if(first.current){first.current=false;return;}void load();},[refreshKey]); // eslint-disable-line react-hooks/exhaustive-deps
 React.useEffect(()=>{onState?.({loaded,loading,error:!!error,count:rows.length});},[loaded,loading,error,rows.length]); // eslint-disable-line react-hooks/exhaustive-deps
 const list=rows.map((r,i)=><Stack key={r.id} direction="row" alignItems="center" justifyContent="space-between" gap={1} sx={{flexWrap:'wrap',rowGap:1,...(embedded?{borderTop:i?'1px solid':0,borderColor:'divider',py:1.25}:{borderBottom:'1px solid',borderColor:'divider',py:1.5})}} data-testid="finance-inbox-row"><Box sx={{minWidth:0,flex:'1 1 220px'}}><Typography fontWeight={600} sx={{overflowWrap:'anywhere'}}>{r.bill?.station?.name||r.bill?.stationName||r.originalFilename}</Typography><Typography variant="body2" color="text.secondary" sx={{overflowWrap:'anywhere'}}>{r.bill?.customerNumberRaw||''}　{r.originalFilename}</Typography><Typography variant="caption">{r.errorMessage||(r.status==='extracted'?'已辨識，請核對原單與金額':'正在準備，稍後會自動更新')}</Typography></Box><Button variant="contained" size={embedded?'small':'medium'} sx={{flexShrink:0}} onClick={()=>r.billId&&!r.unavailable?setBill(r.billId):navigate(`/energyIngestConsole/${r.batchId}`)}>{r.billId&&!r.unavailable?'核對這張單':'查看處理情況'}</Button></Stack>);
 const drawer=<BillDetailDrawer open={bill!=null} billId={bill} queue={null} onClose={()=>{setBill(null);void load();}}/>;
 if(embedded){
  if(!rows.length&&!error)return drawer;
  // 卡 20261216-0757：與工作台各區同一張白卡樣式（SectionCard）；列在手機上按鈕整顆換到下一行，不擠字、不爆框。
  return <SectionCard sx={{mb:2}} testId="finance-inbox" title={`新收到的單據・待核對${error?'':`（${rows.length}）`}`}>
   {error&&<Alert severity="warning" data-testid="finance-inbox-error">{error}</Alert>}
   {list}
  {drawer}</SectionCard>;
 }
 return <Box sx={{p:2}} data-testid="finance-inbox"><PageHeader testId="finance-inbox-header" title="新收到的單據・待核對" actions={<Button variant="outlined" onClick={load}>更新待辦</Button>}/>
 <SectionCard>
 {error&&<Alert severity="warning">{error}</Alert>}
 {!rows.length&&!error&&<Typography color="text.secondary">目前沒有新收到、尚未核對的單據。已送審的工作列在下方。</Typography>}
 {list}
 </SectionCard>
 {drawer}
 </Box>;
}
