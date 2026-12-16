import {useState} from 'react';
import {Alert,Box,Button,MenuItem,Stack,TextField,Typography} from '@mui/material';
import {energyHttp} from '@/api/energy';

type Line={parcel:string;owner:string;payee:string;area:string;approvedRent?:string;adjustment?:string;priorAdjustment?:string;amount?:string};
type Change={effectiveFrom?:string;owner?:string;payee?:string;kind?:string;reason:string;periodStart?:string;periodEnd?:string;owners?:Line[];grossRent?:string;at:string};
type Entry={id:number;version:number;rule:{payee?:string|null;sourceProjectCode?:string;recipientHistory?:Change[]}};
const projects:Record<string,string>={'111BNF0001':'蚵寮','111BNF0002':'三寮灣 S1','112BNF0003':'三寮灣 S2'};
export default function RentRecipients({entry,endpoint,canManage,reload}:{entry:Entry;endpoint:string;canManage:boolean;reload:()=>Promise<void>}){
 const {rule}=entry, history=rule.recipientHistory??[],code=rule.sourceProjectCode??'',project=projects[code];
 const [open,setOpen]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [owner,setOwner]=useState(''),[payee,setPayee]=useState(''),[kind,setKind]=useState('individual');
 const [reason,setReason]=useState(''),[start,setStart]=useState(''),[end,setEnd]=useState(''),[sheet,setSheet]=useState('');
 const latest=history[history.length-1];
 async function save(){
  setBusy(true);setError('');
  try{
   const owners=sheet.trim().split(/\r?\n/).map(line=>{
    const [parcel,owner,payee,area,approvedRent,adjustment,priorAdjustment,...extra]=line.split('\t').map(x=>x.trim());
    if(project&&(!parcel||!owner||!payee||!area||extra.length))throw Error('請從 Excel 複製四至七欄明細，不含標題列。');
    const number=(v?:string)=>v?.replace(/,/g,'');
    return {parcel,owner,payee,area:number(area),approvedRent:number(approvedRent),adjustment:number(adjustment),priorAdjustment:number(priorAdjustment)};
   });
   await energyHttp.post(endpoint,{id:entry.id,expectedVersion:entry.version,recipientChange:project?{periodStart:start,periodEnd:end,owners,reason}:{owner,payee,kind,effectiveFrom:start,reason}});
   await reload();setOpen(false);setStart('');setEnd('');setReason('');setSheet('');setOwner('');setPayee('');
  }catch(e:any){setError(e.response?.status===409?'請重新載入規則，三寮灣請至對應專案操作。':e.response?.data?.details?.message??(e.response?'未儲存，請核對生效日期、必填欄、完整年度及重複地號。':e.message));}
  finally{setBusy(false);}
 }
 return <Box sx={{my:1}}>
 {project&&<Typography>{project}（{code}） · 恩富付雲豹，年租每公頃 30 萬元，全案加 5%。</Typography>}
 {!!history.length&&<details><summary>收款異動紀錄（{history.length}）</summary>{[...history].reverse().map(h=><Box key={h.at} sx={{mb:1}}>
 {h.owners?<details><summary>{h.periodStart} ～ {h.periodEnd} · {h.owners.length} 筆 · 含稅 {h.grossRent} 元</summary>{h.owners.map(o=><div key={o.parcel}>{o.parcel}　地主 {o.owner} → 收款 {o.payee}　{o.area} 公頃　{o.amount} 元</div>)}</details>:<div>{h.effectiveFrom} 起 · 地主 {h.owner} → 收款 {h.payee}</div>}
 <small>{h.reason} · {new Date(h.at).toLocaleString()}</small></Box>)}</details>}
 {canManage&&<Button onClick={()=>setOpen(!open)}>{open?'收合':project?'建立本期全案地主明細':'新增／變更收款人'}</Button>}
 {open&&<Stack spacing={2} sx={{mt:1}}>
 <Alert severity="info">{project?'從土地所有權人清單核對全案。沿用上期時請檢查繼承或代收異動。同一期再存會保留歷次明細。':'以計算期末日適用的最新異動為準。原合約與歷史紀錄保留。'}</Alert>
 <TextField required type="date" label={project?'租期起日':'生效日'} slotProps={{inputLabel:{shrink:true}}} value={start} onChange={e=>setStart(e.target.value)}/>
 {project?<><TextField required type="date" label="租期迄日（完整一年）" slotProps={{inputLabel:{shrink:true}}} value={end} onChange={e=>setEnd(e.target.value)}/>
 {latest?.owners&&<Button onClick={()=>setSheet(latest.owners!.map(o=>[o.parcel,o.owner,o.payee,o.area,o.approvedRent,o.adjustment,o.priorAdjustment].join('\t')).join('\n'))}>帶入上次明細</Button>}
 <TextField multiline minRows={4} required label="貼上全案地主明細" helperText="Excel 四欄依序為地號／持分識別、現地主、實際收款人、租用公頃數。每列識別須唯一。可再貼上核定年租、本期差額、前期差額（整數元，可負）。平方公尺請先除以 10,000。" value={sheet} onChange={e=>setSheet(e.target.value)}/></>:<>
 <TextField required label="目前土地所有權人" value={owner} onChange={e=>setOwner(e.target.value)}/>
 <TextField required label="實際收款人" value={payee} onChange={e=>setPayee(e.target.value)}/>
 <TextField select label="收款人類型" value={kind} onChange={e=>setKind(e.target.value)}><MenuItem value="individual">個人</MenuItem><MenuItem value="company">公司</MenuItem></TextField></>}
 <TextField required label="異動原因或依據" value={reason} onChange={e=>setReason(e.target.value)}/>
 {error&&<Alert severity="error">{error}</Alert>}
 <Button variant="contained" disabled={busy||!reason.trim()||!start||(project?(!sheet.trim()||!end):(!payee.trim()||!owner.trim()))} onClick={save}>儲存並保留歷史紀錄</Button></Stack>}
 </Box>
}
