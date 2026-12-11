import * as React from 'react';
import { Alert, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Stack, TextField, Typography } from '@mui/material';
import { useNotify } from 'react-admin';
import { energyBase, energyHttp } from '@/api/energy';
import { useSelection } from '@/platform/selection/store';
import { EnergyPageFrame } from './shared';

type Task = { id:number; subject:string; stationName?:string; state:string; attempt:number; updatedAt:string; result?:{pending?:string[];reason?:string;status?:string}; history?:unknown[] };
const labels:Record<string,string>={submitted:'已送出 EF，待主管審核。',submitting:'正在送出 EF，請勿重複操作。',submission_unknown:'EF 送出結果未確認；請查核 EF，系統不會自動重送。',queued:'等待工具取件',claimed:'正在填寫',awaiting_manual_submit:'已填寫，待人工檢查',needs_attention:'需協助',superseded:'來源已更新',closed:'已結束本次交接',cancelled:'已取消'};
const actions:Record<string,string>={retry:'重新排程',close:'結束本次交接',cancel:'取消任務'};
export default function EfTasksPage(){
 const org=useSelection()?.organizationId;const base=energyBase(org);const notify=useNotify();
 const [rows,setRows]=React.useState<Task[]>([]);const [loading,setLoading]=React.useState(false);const [denied,setDenied]=React.useState(false);
 const [selected,setSelected]=React.useState<{row:Task;action:string}|null>(null);const [reason,setReason]=React.useState('');const [checked,setChecked]=React.useState(false);const [saving,setSaving]=React.useState(false);
 const requestId=React.useRef(0);
 const load=React.useCallback(async()=>{if(!org)return;const request=++requestId.current;setLoading(true);try{const r=await energyHttp.get(`${base}/ef-tasks`);if(request!==requestId.current)return;setRows(r.data.items);setDenied(false);}catch(e:any){if(request!==requestId.current)return;setRows([]);setDenied(e?.response?.status===403);notify(e?.response?.data?.error?.code||'無法讀取 EF 任務，請確認後端版本及權限',{type:'error'});}finally{if(request===requestId.current)setLoading(false);}},[org,base,notify]);
 React.useEffect(()=>{setRows([]);setSelected(null);void load();const timer=setInterval(()=>void load(),15000);return()=>{requestId.current++;clearInterval(timer);};},[load]);
 const open=(row:Task,action:string)=>{setSelected({row,action});setChecked(false);setReason('');};
 const resolve=async()=>{if(!selected||!checked||!reason.trim())return;setSaving(true);try{await energyHttp.post(`${base}/ef-tasks/${selected.row.id}/resolve`,{action:selected.action,attempt:selected.row.attempt,expectedState:selected.row.state,reason:reason.trim(),oldFormClosed:checked});setSelected(null);await load();}catch(e:any){notify(e?.response?.data?.error?.code||'任務已變更或來源已更新，請重新整理；舊來源請取消後使用新版',{type:'error'});}finally{setSaving(false);}};
 return <EnergyPageFrame orgId={org} denied={denied} loading={loading}>
  <Stack direction="row" justifyContent="space-between"><Typography variant="h6">EasyFlow 交接任務</Typography><Button onClick={load} disabled={loading}>重新整理</Button></Stack>
  <Alert severity="info" sx={{my:2}}>自動模式會填妥後送出 EF，成功後處理下一張；已送出不代表主管核准或付款。送出結果未確認時不會自動重送，請查核 EF。</Alert>
  {!loading&&!rows.length&&<Typography>目前沒有任務。電費單審核通過或租金資料確認後會自動建立。</Typography>}
  {rows.map(row=><Box key={row.id} sx={{border:1,borderColor:'divider',p:2,mb:2}}>
   <Typography fontWeight="bold">#{row.id} {row.stationName||row.subject} · {labels[row.state]||row.state}</Typography>
   <Typography variant="body2">第 {row.attempt} 次執行 · {row.updatedAt}</Typography>
   {(row.result?.pending||[]).map((p,i)=><Alert severity="warning" key={i} sx={{my:1}}>{p}</Alert>)}
   {row.result?.reason&&<Typography color="error">{row.result.reason}</Typography>}
   <Stack direction="row" spacing={1} mt={1}>
    {row.state==='needs_attention'&&<Button onClick={()=>open(row,'retry')}>確認後重試</Button>}
    {row.state==='awaiting_manual_submit'&&<Button onClick={()=>open(row,'close')}>已檢查，結束交接</Button>}
    {['queued','needs_attention','awaiting_manual_submit'].includes(row.state)&&<Button color="warning" onClick={()=>open(row,'cancel')}>取消任務</Button>}
   </Stack>
   {!!row.history?.length&&<details><summary>處理紀錄（{row.history.length}）</summary><Box component="pre" sx={{whiteSpace:'pre-wrap',wordBreak:'break-word'}}>{JSON.stringify(row.history,null,2)}</Box></details>}
  </Box>)}
  <Dialog open={!!selected} onClose={()=>!saving&&setSelected(null)} fullWidth><DialogTitle>{actions[selected?.action||'']}</DialogTitle><DialogContent>
   <Alert severity="warning">重試前請確認上一張未儲存、未送出，且已關閉。若已在 EF 人工送出，不可重試；請取消並記錄原因。「結束交接」不會替你儲存或送出 EF。</Alert>
   <TextField fullWidth multiline label="處理原因" value={reason} onChange={e=>setReason(e.target.value)} inputProps={{maxLength:500}} sx={{mt:2}}/>
   <FormControlLabel control={<Checkbox checked={checked} onChange={e=>setChecked(e.target.checked)}/>} label="我已核對並關閉舊 EF 表單；本次操作不會重複申請"/>
  </DialogContent><DialogActions><Button disabled={saving} onClick={()=>setSelected(null)}>返回</Button><Button disabled={saving||!checked||!reason.trim()} onClick={resolve}>確認</Button></DialogActions></Dialog>
 </EnergyPageFrame>;
}
