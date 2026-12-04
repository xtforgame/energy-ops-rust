import * as React from 'react';
import {Alert,Box,Button,Stack,TextField,Typography} from '@mui/material';
import {energyBase,energyHttp} from '@/api/energy';
import {useSelection} from '@/platform/selection/store';
import {EnergyPageFrame} from './shared';
type Row={kind:string;stationName:string;companyName?:string;periodStart?:string;periodEnd?:string;generationKwh?:string;systemRentAmount?:string;actualPaidAmount?:string;paymentState:string;payee?:string;issues?:string[];systemRentReferenceAmount?:string|null};
type Option={id:number;name:string};
type Summary={knownTotal:string|null;missingCount:number};
type Report={items:Row[];stations:Option[];companies:Option[];summary:{generationKwh:Summary;systemRentAmount:Summary}};
export default function EnergyReportsPage(){
 const org=useSelection()?.organizationId;const base=energyBase(org);
 const [filters,setFilters]=React.useState({stationId:'',companyId:'',year:'',month:'',paymentState:''});
 const [data,setData]=React.useState<Report|null>(null);const [error,setError]=React.useState('');const [loading,setLoading]=React.useState(false);const [applied,setApplied]=React.useState('');
 const sequence=React.useRef(0);
 const query=()=>{const q=new URLSearchParams();Object.entries(filters).forEach(([k,v])=>{if(v)q.set(k,v);});return q.toString();};
 const load=React.useCallback(async(q:string)=>{if(!org)return;const id=++sequence.current;setLoading(true);setError('');setData(null);try{const r=await energyHttp.get(`${base}/reports${q?'?'+q:''}`);if(id===sequence.current){setData(r.data);setApplied(q);}}catch(e:any){if(id===sequence.current)setError(e?.response?.status===403?'無權限讀取報表':'無法讀取報表，請確認篩選條件後重試');}finally{if(id===sequence.current)setLoading(false);}},[base,org]);
 React.useEffect(()=>{setData(null);setFilters({stationId:'',companyId:'',year:'',month:'',paymentState:''});void load('');return()=>{sequence.current++;};},[load]);
 const download=async()=>{const id=sequence.current;try{const r=await energyHttp.get(`${base}/reports.csv${applied?'?'+applied:''}`,{responseType:'blob'});if(id!==sequence.current)return;const url=URL.createObjectURL(r.data);const a=document.createElement('a');a.href=url;a.download='energy-report.csv';a.click();URL.revokeObjectURL(url);}catch{if(id===sequence.current)setError('匯出失敗，請重新查詢');}};
 const change=(key:keyof typeof filters,value:string)=>setFilters(f=>({...f,[key]:value}));
 return <EnergyPageFrame orgId={org} denied={false} loading={false}>
 <Typography variant="h6">發電與租金報表</Typography>
 <Alert severity="info" sx={{my:2}}>依期間起日歸屬年月，跨月週期整筆列入，不按月拆算。發電量只採已儲存的實際發電度數；租金為系統計算額。付款狀態尚未串接付款憑證，未知不等於未付，系統租金不代表實付。</Alert>
 <Stack direction="row" gap={2} flexWrap="wrap" mb={2}>
 {(['stationId','companyId'] as const).map(k=><label key={k}>{k==='stationId'?'案場':'公司'}<select aria-label={k==='stationId'?'案場':'公司'} value={filters[k]} onChange={e=>change(k,e.target.value)}><option value="">全部</option>{(k==='stationId'?data?.stations:data?.companies)?.map(o=><option key={o.id} value={o.id}>{o.name}</option>)}</select></label>)}
 <TextField label="年度" type="number" value={filters.year} onChange={e=>change('year',e.target.value)} inputProps={{min:1900,max:9999}} size="small"/>
 <TextField label="月份" type="number" value={filters.month} onChange={e=>change('month',e.target.value)} inputProps={{min:1,max:12}} size="small"/>
 <label>付款狀態<select aria-label="付款狀態" value={filters.paymentState} onChange={e=>change('paymentState',e.target.value)}><option value="">全部</option><option value="unknown">未知</option><option value="paid">已付</option><option value="unpaid">未付</option></select></label>
 <Button onClick={()=>void load(query())} disabled={loading||!org}>查詢</Button><Button onClick={()=>void download()} disabled={!data||loading}>匯出 CSV</Button>
 </Stack>
 {error&&<Alert severity="error">{error}</Alert>}{loading&&<Typography>載入中…</Typography>}
 {data&&<><Stack direction="row" gap={3}>{(['generationKwh','systemRentAmount'] as const).map(k=><Box key={k}><Typography>{k==='generationKwh'?'已知發電量合計（kWh）':'已知系統租金合計'}</Typography><Typography>{data.summary[k].knownTotal??'—'}</Typography><Typography variant="caption">缺值 {data.summary[k].missingCount} 筆；缺值不當成零。</Typography></Box>)}</Stack>
 <Box sx={{overflowX:'auto',mt:2}}><table><thead><tr>{['類型','案場','公司','期間起日','期間迄日','收款對象','發電量 kWh','系統租金','實付金額','付款狀態','缺項說明'].map(x=><th key={x}>{x}</th>)}</tr></thead><tbody>{data.items.map((r,i)=><tr key={i}>{[r.kind==='rent'?'租金':'發電',r.stationName,r.companyName,r.periodStart,r.periodEnd,r.payee,r.generationKwh,r.systemRentAmount,r.actualPaidAmount,'未知',(r.issues??[]).join('；')].map((v,j)=><td key={j} style={{padding:8}}>{v??'—'}</td>)}</tr>)}</tbody></table></Box>{!data.items.length&&<Typography>此條件沒有資料。</Typography>}</>}
 </EnergyPageFrame>;
}

