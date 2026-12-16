import * as React from 'react';
import {Alert,Box,Button,Table,TableBody,TableCell,TableHead,TableRow,TextField,Typography} from '@mui/material';
import DownloadIcon from '@mui/icons-material/Download';
import {energyBase,energyHttp} from '@/api/energy';
import {useSelection} from '@/platform/selection/store';
import {EnergyPageFrame} from './shared';
import {CardTable,EmptyState,OutlinedFields,PageHeader,SectionCard,StatCard,StatGrid} from './uiKit';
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
 const station=new URLSearchParams(window.location.hash.split('?')[1]||window.location.search).get('stationId')||'';
 React.useEffect(()=>{setData(null);setFilters({stationId:station,companyId:'',year:'',month:'',paymentState:''});void load(station?new URLSearchParams({stationId:station}).toString():'');return()=>{sequence.current++;};},[load,station]);
 const download=async()=>{const id=sequence.current;try{const r=await energyHttp.get(`${base}/reports.csv${applied?'?'+applied:''}`,{responseType:'blob'});if(id!==sequence.current)return;const url=URL.createObjectURL(r.data);const a=document.createElement('a');a.href=url;a.download='energy-report.csv';a.click();URL.revokeObjectURL(url);}catch{if(id===sequence.current)setError('匯出失敗，請重新查詢');}};
 const change=(key:keyof typeof filters,value:string)=>setFilters(f=>({...f,[key]:value}));
 // 卡 20261216-0757（第 2 批）：統一頁首（匯出在右上）；篩選列圓角外框（原生下拉保留 aria／label，螢幕閱讀器與測試照舊）；
 // 兩張統計卡；明細表白卡＋手機卡片列。
 const COLS=['類型','案場','公司','期間起日','期間迄日','收款對象','發電量 kWh','系統租金','實付金額','付款狀態','缺項說明'];
 // 桌機：短欄（類型、日期、金額、狀態）不換行，案場與收款對象給最小寬，缺項說明限寬；手機卡片列不受影響（CardTable 覆寫）。
 const nw={whiteSpace:{md:'nowrap'}};const num={...nw,fontVariantNumeric:'tabular-nums',textAlign:'right'};
 const CELL_SX:any[]=[nw,{minWidth:{md:120}},{minWidth:{md:90}},{...nw,fontVariantNumeric:'tabular-nums'},{...nw,fontVariantNumeric:'tabular-nums'},{minWidth:{md:120}},num,num,num,nw,{minWidth:{md:220},maxWidth:{md:320}}];
 return <EnergyPageFrame orgId={org} denied={false} loading={false}>
 <PageHeader testId="reports-page-header" title="發電與租金報表" subtitle="依期間起日歸屬年月；缺值不當成零。"
  actions={<Button variant="outlined" startIcon={<DownloadIcon/>} onClick={()=>void download()} disabled={!data||loading||query()!==applied} data-testid="reports-export">匯出 CSV</Button>}/>
 <Alert severity="info" sx={{mb:2}}>依期間起日歸屬年月，跨月週期整筆列入，不按月拆算。發電量只採已儲存的實際發電度數；租金為系統計算額。付款狀態尚未串接付款憑證，未知不等於未付，系統租金不代表實付。</Alert>
 <SectionCard sx={{mb:2}} testId="reports-filters">
 <OutlinedFields>
 <Box sx={{display:'grid',gap:1.5,alignItems:'center',gridTemplateColumns:{xs:'repeat(2, minmax(0, 1fr))',md:'repeat(6, minmax(0, 1fr))'}}}>
 {(['stationId','companyId'] as const).map(k=><TextField key={k} select id={`reports-${k}`} label={k==='stationId'?'案場':'公司'} value={filters[k]} onChange={e=>change(k,e.target.value)} SelectProps={{native:true}} InputLabelProps={{shrink:true}} fullWidth><option value="">全部</option>{(k==='stationId'?data?.stations:data?.companies)?.map(o=><option key={o.id} value={o.id}>{o.name}</option>)}</TextField>)}
 <TextField id="reports-year" label="年度" type="number" value={filters.year} onChange={e=>change('year',e.target.value)} inputProps={{min:1900,max:9999}} fullWidth/>
 <TextField id="reports-month" label="月份" type="number" value={filters.month} onChange={e=>change('month',e.target.value)} inputProps={{min:1,max:12}} fullWidth/>
 <TextField select id="reports-paymentState" label="付款狀態" value={filters.paymentState} onChange={e=>change('paymentState',e.target.value)} SelectProps={{native:true}} InputLabelProps={{shrink:true}} fullWidth><option value="">全部</option><option value="unknown">未知</option><option value="paid">已付</option><option value="unpaid">未付</option></TextField>
 <Button variant="contained" onClick={()=>void load(query())} disabled={loading||!org} data-testid="reports-query" sx={{height:40}}>查詢</Button>
 </Box>
 </OutlinedFields>
 </SectionCard>
 {data&&query()!==applied&&<Alert severity="info">篩選條件已變更，請按「查詢」更新報表後再匯出。</Alert>}
 {error&&<Alert severity="error" sx={{mb:2}}>{error}</Alert>}{loading&&<Typography sx={{mb:2}}>載入中…</Typography>}
 {data&&<><StatGrid testId="reports-summary" min={240}>{(['generationKwh','systemRentAmount'] as const).map(k=><StatCard key={k} testId={`reports-sum-${k}`} label={k==='generationKwh'?'已知發電量合計（kWh）':'已知系統租金合計'} value={data.summary[k].knownTotal??'—'} hint={`缺值 ${data.summary[k].missingCount} 筆；缺值不當成零。`}/>)}</StatGrid>
 <CardTable testId="reports-table" minWidth={1280} labels={COLS}><Table size="small"><TableHead><TableRow>{COLS.map(x=><TableCell key={x} sx={{whiteSpace:{md:'nowrap'}}}>{x}</TableCell>)}</TableRow></TableHead><TableBody>{data.items.map((r,i)=><TableRow key={i} hover data-testid="report-row">{[r.kind==='rent'?'租金':'發電',r.stationName,r.companyName,r.periodStart,r.periodEnd,r.payee,r.generationKwh,r.systemRentAmount??(r.systemRentReferenceAmount?'參考 '+r.systemRentReferenceAmount+'（不計入）':null),r.actualPaidAmount,'未知',(r.issues??[]).join('；')].map((v,j)=><TableCell key={j} sx={CELL_SX[j]}>{v??'—'}</TableCell>)}</TableRow>)}{!data.items.length&&<TableRow><TableCell colSpan={COLS.length}><EmptyState testId="reports-empty" title="此條件沒有資料。"/></TableCell></TableRow>}</TableBody></Table></CardTable></>}
 </EnergyPageFrame>;
}

