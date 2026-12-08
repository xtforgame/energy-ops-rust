import * as React from 'react';
import {Alert,Box,Button,Stack,Typography} from '@mui/material';
import {energyHttp,energyBase} from '@/api/energy';
import {useSelection} from '@/platform/selection/store';
import {useNavigate} from 'react-router-dom';
import BillDetailDrawer from './BillDetailDrawer';

export const pendingItems=(batches:any[])=>batches.flatMap(b=>(b.items??[]).filter((i:any)=>!i.executionId&&!i.splitDocument&&!['submitted','discarded','duplicate','split'].includes(i.status)).map((i:any)=>({...i,batchId:b.id})));
export default function PendingBillInbox(){
 const org=useSelection()?.organizationId,base=energyBase(org),navigate=useNavigate();
 const [rows,setRows]=React.useState<any[]>([]),[error,setError]=React.useState(''),[bill,setBill]=React.useState<number|null>(null);
 const generation=React.useRef(0);
 const load=React.useCallback(async()=>{if(!org)return;const request=++generation.current;try{
  const r=await energyHttp.get(`${base}/ingest-batches?pendingOnly=true`);
  const batches=[];
  // Bound parallel requests; keep every pending batch, not only the first page of examples.
  const pending=((Array.isArray(r.data)?r.data:r.data.items??[]) as any[]).filter(b=>b.pendingCount>0);
  for(let i=0;i<pending.length;i+=4)batches.push(...await Promise.all(pending.slice(i,i+4).map(b=>energyHttp.get(`${base}/ingest-batches/${b.id}`).then(r=>r.data))));
  const items=pendingItems(batches);
  for(let i=0;i<items.length;i+=4)await Promise.all(items.slice(i,i+4).map(async x=>{if(x.billId){try{const r=await energyHttp.get(`${base}/bills/${x.billId}`);x.bill=r.data;}catch(e:any){x.unavailable=true;x.errorMessage=e?.response?.status===404?'原單已移除，請查看收件紀錄。':'這張單暫時無法讀取；不影響其他待辦。';}}}));
  if(request===generation.current){setRows(items);setError('');}
 }catch{if(request===generation.current)setError('新收單據暫時無法讀取，請稍後重新整理。');}},[org,base]);
 React.useEffect(()=>{void load();const t=setInterval(()=>{if(bill==null)void load();},15000);return()=>{generation.current++;clearInterval(t);};},[load,bill]);
 return <Box sx={{p:2}} data-testid="finance-inbox"><Stack direction="row" justifyContent="space-between"><Typography variant="h6">新收到的單據・待核對</Typography><Button onClick={load}>更新待辦</Button></Stack>
 {error&&<Alert severity="warning">{error}</Alert>}
 {!rows.length&&!error&&<Typography color="text.secondary">目前沒有新收到、尚未核對的單據。已送審的工作列在下方。</Typography>}
 {rows.map(r=><Stack key={r.id} direction="row" alignItems="center" justifyContent="space-between" sx={{borderBottom:'1px solid #ddd',py:1.5}}><Box><Typography fontWeight={600}>{r.bill?.station?.name||r.bill?.stationName||r.originalFilename}</Typography><Typography variant="body2">{r.bill?.customerNumberRaw||''}　{r.originalFilename}</Typography><Typography variant="caption">{r.errorMessage||(r.status==='extracted'?'已辨識，請核對原單與金額':'正在準備，稍後會自動更新')}</Typography></Box><Button variant="contained" onClick={()=>r.billId&&!r.unavailable?setBill(r.billId):navigate(`/energyIngestConsole/${r.batchId}`)}>{r.billId&&!r.unavailable?'核對這張單':'查看處理情況'}</Button></Stack>)}
 <BillDetailDrawer open={bill!=null} billId={bill} queue={null} onClose={()=>{setBill(null);void load();}}/>
 </Box>;
}
