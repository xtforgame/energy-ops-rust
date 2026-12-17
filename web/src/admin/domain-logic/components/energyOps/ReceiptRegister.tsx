import React from 'react';
import {Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography} from '@mui/material';
import {useNavigate} from 'react-router-dom';
import {energyHttp} from '@/api/energy';
import {taiwanToday} from './calendarModel';
import {billRoute,stationRoute} from './routes';

type Bill={id:number;meter:string|null;doc:string;start:string;end:string;received:string|null;approval:string;review:string};
type Station={id:number;name:string;project:string|null;enabled:boolean;meters:string[];expected:string[]|null;events:{start:string;end:string;due:string}[];bills:Bill[]};
const names:Record<string,string>={retailerSale:'天能／售電業',renewableSurplus:'台電有餘電',renewableNoSurplus:'台電無餘電',electricityBill:'台電躉購',consumptionBill:'台電用電',consumptionDevice:'逆變器',consumptionDeviceRental:'逆變器含租費',depositRequest:'保證金'};
const key=(m:string|null)=>(m??'').toUpperCase().replace(/[-\s]/g,'');
export function register(stations:Station[],today:string){
 return stations.flatMap(s=>{
  const meters=new Map<string,string>();
  for(const m of [...s.meters,...s.bills.map(b=>b.meter)])if(m&&!meters.has(key(m)))meters.set(key(m),m);
  if(!meters.size)meters.set('','');
  return [...meters].flatMap(([k,meter])=>{
   const bills=s.bills.filter(b=>key(b.meter)===k||(!b.meter&&meters.size===1));
   const docs=new Set([...(s.expected??[]),...bills.map(b=>b.doc)]);
   if(!docs.size)docs.add('');
   const events=s.enabled?s.events:[];
   const missing=(doc:string)=>events.filter(e=>!bills.some(b=>b.start===e.start&&b.end===e.end&&(!doc||doc===b.doc)));
   // Without a source policy there is a single, station-level expectation.
   const anyDue=events.filter(e=>!s.bills.some(b=>b.start===e.start&&b.end===e.end))[0];
   return [...docs].map(doc=>{
    const list=bills.filter(b=>b.doc===doc);
    const last=list.map(b=>b.received).filter((d):d is string=>!!d).sort().at(-1);
    const due=s.expected?.length?(s.expected.includes(doc)?missing(doc)[0]:undefined):anyDue;
    const days=due?Math.max(0,Math.floor((Date.parse(today)-Date.parse(due.due))/86400000)):0;
    const latest=list[0];
    const status=!s.enabled?'停用':days?'逾期':due?'待收':!latest?'未收單':latest.approval==='approved'?'已審核':latest.approval==='pending'?'審核中':latest.review==='reviewed'?'已校對':'待校對';
    return {sid:s.id,name:s.name,project:s.project,meter,never:!s.bills.length,source:names[doc]||doc||'未指定',last,count:list.length,due,days,status,bill:latest?.id,any:!s.expected?.length};
   });
  });
 }).sort((a,b)=>b.days-a.days||a.name.localeCompare(b.name,'zh-TW'));
}

export function ReceiptRegister({base,refresh}:{base:string;refresh:unknown}){
 const nav=useNavigate();
 const [data,set]=React.useState<Station[]>();
 const [error,fail]=React.useState(false);
 const [filter,choose]=React.useState('全部');
 const [search,query]=React.useState('');
 const [open,show]=React.useState(false);
 const [nonce,bump]=React.useState(0);
 React.useEffect(()=>{
  let active=true;fail(false);set(undefined);
  energyHttp.get(base+'/receipt-register').then(res=>{if(active){if(Array.isArray(res.data))set(res.data);else fail(true);}}).catch(()=>{if(active)fail(true);});
  return ()=>{active=false;};
 },[base,refresh,nonce]);
 const today=taiwanToday();
 const rows=React.useMemo(()=>register(data??[],today),[data,today]);
 const overdue=new Set(rows.filter(r=>r.days).map(r=>r.sid)).size;
 const never=new Set(data?.filter(s=>!s.bills.length).map(s=>s.id)).size;
 const options=['全部','逾期','從未收單','收信日待補','待收','待校對','已校對','審核中','已審核','停用'];
 const filtered=rows.filter(r=>(filter==='全部'||(filter==='從未收單'?r.never:filter==='收信日待補'?r.count&&!r.last:r.status===filter))&&key([r.name,r.project,r.meter,r.source].join('|')).includes(key(search)));
 function launch(f:string){choose(f);query('');show(true);}
 const reload=<Button onClick={()=>bump(n=>n+1)}>重新整理收件</Button>;
 return <Box sx={{border:1,borderColor:'divider',bgcolor:'background.paper',borderRadius:2,p:1.5,mb:2}}>
 <Stack direction="row" alignItems="center" flexWrap="wrap" gap={1}>
 <Typography fontWeight={700}>電費單收件 · {today}</Typography>
 {error?<Alert severity="warning">收件資料讀取失敗</Alert>:data?<><Button color={overdue?'error':'inherit'} variant="outlined" onClick={()=>launch('逾期')}>逾期 {overdue} 案場</Button>
 <Button onClick={()=>launch('從未收單')}>從未收單 {never} 案場</Button>
 <Button onClick={()=>launch('全部')}>收件總表（{data.length} 案場）</Button></>: '讀取中…'}{reload}</Stack>
 <Dialog open={open} onClose={()=>show(false)} maxWidth="lg" fullWidth>
 <DialogTitle>全案場收件總表</DialogTitle>
 <DialogContent>
 <Stack direction="row" flexWrap="wrap" gap={2} my={1}>
 <TextField size="small" label="案場、編號、電號或來源" value={search} onChange={e=>query(e.target.value)}/>
 <TextField select label="處理狀態" size="small" sx={{minWidth:155}} value={filter} onChange={e=>choose(e.target.value)}>{options.map(s=><MenuItem key={s} value={s}>{s}</MenuItem>)}</TextField>
 {reload}</Stack>
 <Typography variant="body2">{new Set(filtered.map(r=>r.sid)).size} 案場 · {filtered.length} 列。收信日採原信日期。應收日採尚未完成的行事曆事件，未指定來源時以全站任一有效單據判定。</Typography>
 {error?<Alert severity="error">無法取得收件紀錄</Alert>:!data?'讀取中…':<Table size="small"><TableHead><TableRow>{['案場','電號','來源','單據數','最後收信','最早待收日','逾期天數','狀態','最近一期'].map(h=><TableCell key={h}>{h}</TableCell>)}</TableRow></TableHead>
 <TableBody>{filtered.map((r,i)=><TableRow key={i}><TableCell><Button onClick={()=>nav(stationRoute(r.sid))}>{r.name}</Button></TableCell><TableCell>{r.meter||'—'}</TableCell>
 <TableCell>{r.source}</TableCell><TableCell>{r.count}</TableCell><TableCell>{r.last||(r.count?'日期待補':'未收單')}</TableCell>
 <TableCell>{r.due?r.due.due+(r.any?'（全站）':''):'—'}</TableCell><TableCell>{r.days||'—'}</TableCell>
 <TableCell><Chip size="small" color={r.days?'error':r.due?'warning':r.status==='已審核'?'success':r.count?'info':'default'} label={r.status}/></TableCell>
 <TableCell>{r.bill?<Button onClick={()=>nav(billRoute(r.bill))}>查看單據</Button>:'—'}</TableCell></TableRow>)}</TableBody></Table>}
 {data&&!filtered.length&&<Alert severity="info">沒有符合條件的紀錄</Alert>}
 </DialogContent><DialogActions><Button onClick={()=>show(false)}>關閉</Button></DialogActions></Dialog></Box>;
}
