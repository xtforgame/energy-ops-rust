import React from 'react';
import {Alert,Box,Button,Chip,Dialog,DialogActions,DialogContent,DialogTitle,Stack,TextField,Typography} from '@mui/material';
import {useNavigate} from 'react-router-dom';
import {energyHttp,attachmentDownloadUrl} from '@/api/energy';
import {stationRoute} from './routes';
import {TYPE_LABEL,TYPES_BY_CODE} from './rentRule/groups';
import {taiwanToday} from './calendarModel';

export type Contract={id:number;contractNo:string;stations:{id:number;name:string}[];validFrom:string;validTo:string|null;landowners:{id:number}[];landownerId:number|null;attachmentCount:number;contractType:string|null};
export type Entry={id:number|null;sid:number;station:string;spv:string|null;meter:string|null;project:string|null;plant:string|null;version:number;alias:string|null;rule:Record<string,any>|null};
const unit:Record<string,string>={month:'月',year:'年',cycle:'期',day:'日',quarter:'季'};
const rounding:Record<string,string>={monthlyThenTax:'逐月取整、整期計稅',monthlyTaxThenSum:'逐月取整及計稅',fixedGroupOnce:'整組一次',aggregateThenRound:'合計取整',perReceipt:'逐筆取整',total:'合計取整'};
export function ruleCategory(type:string){
 const code=Object.keys(TYPES_BY_CODE).find(k=>TYPES_BY_CODE[k].includes(type));
 return code?code+' '+TYPE_LABEL[type]:'類別待核對';
}
export function formula(r:NonNullable<Entry['rule']>){
 const label=TYPE_LABEL[r.calculationType]||r.calculationType||'待設定';
 const basis=r.basis==='gross'?'含稅收入':r.basis==='untaxed'?'未稅收入':'收入基礎待確認';
 const amount=r.calculationType==='fixed'? (r.fixedAmount??'—')+' 元／'+(unit[r.fixedUnit]??r.fixedUnit??'—')
 :r.calculationType==='areaRate'?(r.area??'—')+(r.areaUnit??'')+' × '+(r.unitRate??'—')+' 元／'+(r.rateAreaUnit??'')+'／'+(unit[r.ratePeriod]??'—')
 :r.percent!=null?(r.calculationType==='generationTariff'?'度數 × 費率':basis)+' × '+r.percent+'%':r.formulaSummary||'詳見原規則';
 const floor=r.minimumRent!=null?'保底 '+r.minimumRent+' 元／'+(unit[r.minimumUnit]??'—')+(r.minimumBasis==='gross'?'含稅':'未稅'):'';
 return [label,amount,floor,r.annualRent!=null?'年基準 '+r.annualRent+' 元，門檻 '+(r.tolerancePercent??'—')+'%':'',
 r.taxPercent==null?'稅率待確認':(r.taxMode==='included'?'內含':'外加')+r.taxPercent+'%',
 r.cycleMonths?'每 '+r.cycleMonths+' 個月':'週期待確認',rounding[r.paymentGroup?.calculation??r.rounding]||'進位待確認'].filter(Boolean).join(' · ');
}
export function related(e:Entry,c:Contract){
 const r=e.rule;
 return c.stations.some(s=>s.id===e.sid)&&(!r?.contractId||String(r.contractId)===String(c.id))&&(!r?.validTo||r.validTo>=c.validFrom)&&(!c.validTo||!r?.validFrom||r.validFrom<=c.validTo);
}
export function reviewContracts(rows:Contract[]){
 const warnings:{contract:Contract;reason:string}[]=[];
 const tracks=new Map<string,Contract[]>();
 for(const c of rows){
  if(!c.attachmentCount)warnings.push({contract:c,reason:'缺合約原件'});
  if(!c.stations.length)warnings.push({contract:c,reason:'未連結案場'});
  for(const s of c.stations)for(const owner of c.landowners?.length?c.landowners.map(l=>l.id):[c.landownerId]){
   if(owner==null)continue;
   const k=[s.id,owner,c.contractType].join('/');
   const track=tracks.get(k)??[];track.push(c);tracks.set(k,track);
  }
 }
 for(const list of tracks.values()){
  list.sort((a,b)=>a.validFrom.localeCompare(b.validFrom));let prev=list[0];
  for(const c of list.slice(1)){
   const days=prev.validTo?(Date.parse(c.validFrom)-Date.parse(prev.validTo))/86400000:0;
   if(days!==1)warnings.push({contract:c,reason:'與 '+prev.contractNo+(days<1?' 效期重疊':' 間隔 '+(days-1)+' 天')});
   if(prev.validTo&&(!c.validTo||prev.validTo<c.validTo))prev=c;
  }
 }
 return warnings;
}
export function RuleCatalogue<T extends Contract>({base,org,rows,entries,open,manage,reload}:{base:string;org:number;rows:T[];entries:Entry[];open:(c:T)=>void;manage:boolean;reload:()=>void}){
 const navigate=useNavigate();
 const [view,toggle]=React.useState('');
 const [date,day]=React.useState(taiwanToday);
 const [query,find]=React.useState('');
 const [edit,select]=React.useState<Entry[]>([]);
 const [alias,name]=React.useState('');
 const [err,error]=React.useState('');
 const [busy,wait]=React.useState(false);
 const groups=new Map<string,Entry[]>();
 for(const e of entries){
  const r=e.rule;
  if(date&&r&&((r.validFrom&&r.validFrom>date)||(r.validTo&&r.validTo<date)))continue;
  const key=[e.alias||r?.ruleName||'',r?formula(r):'尚無租金規則'].join('|');
  const bucket=groups.get(key)??[];bucket.push(e);groups.set(key,bucket);
 }
 async function save(){
  wait(true);
  try{await energyHttp.post(base+'/rule-catalogue/label',{name:alias,rows:edit.map(({id,version,alias})=>({id,version,alias}))});select([]);reload();}
  catch{error('未儲存，請重新整理並核對權限與版本。');}finally{wait(false);}
 }
 const warnings=reviewContracts(rows);
 return <Box mb={2}>
 <Stack direction="row" gap={1} flexWrap="wrap">
 <Button variant="outlined" onClick={()=>toggle('rules')}>租金規則總覽</Button>
 <Button variant="outlined" onClick={()=>toggle('check')}>合約缺件與效期核對（{warnings.length}）</Button></Stack>
 <Dialog open={!!view} fullWidth maxWidth="md" onClose={()=>toggle('')}>
 <DialogTitle>{view==='rules'?'租金規則與適用案場':'合約核對'}</DialogTitle><DialogContent dividers>
 {view==='rules'?<>
 <Stack direction="row" flexWrap="wrap" gap={1} mb={2}>
 <TextField size="small" type="date" label="規則適用日" InputLabelProps={{shrink:true}} value={date} onChange={e=>day(e.target.value)}/>
 <Button onClick={()=>day('')}>含歷史期間</Button><TextField size="small" label="搜尋規則、案場或 SPV" value={query} onChange={e=>find(e.target.value)}/></Stack>
 <Typography variant="body2">按顯示名稱與計算條件整理。待確認規則另有標示，展開可查合約及原件。未指定合約時只列同案場、效期相交的候選。</Typography>
 {[...groups].map(([k,list])=>{
 const [title,...rest]=k.split('|');
 const category=list[0].rule?ruleCategory(list[0].rule.calculationType):"";
 if(![k,category,...list.map(e=>[e.station,e.spv,e.project,e.plant,e.meter].join(' '))].join(' ').toLowerCase().includes(query.trim().toLowerCase()))return null;
 return <Box key={k} component="details" sx={{borderBottom:1,borderColor:'divider',py:1.5}}>
 <Box component="summary" sx={{cursor:'pointer',fontWeight:600}}>{category&&<Chip size="small" label={category}/>} {title&&title+' · '}{rest.join('|')} （{new Set(list.map(e=>e.sid)).size} 案場）</Box>
 {manage&&list[0].rule&&<Button onClick={()=>{select(list);name(title);error('');}}>變更這組顯示名稱</Button>}
 {list.map(e=><Box key={e.sid+'-'+e.id} mt={1} p={1.5} bgcolor="action.hover">
 <Button onClick={()=>navigate(stationRoute(e.sid))}>{e.station}</Button> {e.spv||'未設定 SPV'}　案場編號 {e.plant||'—'}　專案 {e.project?.startsWith('-')?'編號異常，請核對併網日':e.project||'—'}　電號 {e.meter||'—'}
 {e.rule&&<Typography variant="body2">{e.rule.status==='confirmed'?'已確認':'待確認'} · 第 {e.version} 版 · {e.rule.validFrom||'起日待補'} 至 {e.rule.validTo||'未定'} · 收款人 {e.rule.payee||'待確認'} {e.rule.paymentGroup?.key&&' · 合併組 '+e.rule.paymentGroup.key}</Typography>}
 {e.rule?.leaseEvidence?.attachmentIds?.map((id:number)=><Button key={id} href={attachmentDownloadUrl(id,org)}>規則原件 #{id}</Button>)}
 {rows.filter(c=>related(e,c)).map(c=><Button key={c.id} onClick={()=>{toggle('');open(c);}}>{e.rule?.contractId?'合約':'候選合約'} {c.contractNo}（{c.attachmentCount} 份）</Button>)}
 </Box>)}</Box>;
 })}
 </>:<>
 <Typography>同案場、地主和合約類型的相鄰效期供核對。多份並行合約請核實，系統不自動改寫。</Typography>
 {!warnings.length&&<Alert severity="success">未發現缺件、重疊或空窗</Alert>}
 {warnings.map(({contract,reason},i)=><Box key={i} my={1}><Chip label={reason} color="warning"/> <Button onClick={()=>{toggle('');open(contract as T);}}>{contract.contractNo}　{contract.stations.map(s=>s.name).join('、')}</Button> {contract.validFrom} 至 {contract.validTo||'未定'}</Box>)}</>}
 </DialogContent><DialogActions><Button onClick={()=>toggle('')}>關閉</Button></DialogActions></Dialog>
 <Dialog open={!!edit.length} onClose={()=>!busy&&select([])}><DialogTitle>變更顯示名稱</DialogTitle><DialogContent>
 <Typography>僅套用至這組 {edit.length} 筆。留空恢復預設，原始計算條款和付款紀錄保留。</Typography>
 <TextField fullWidth margin="normal" label="顯示名稱" inputProps={{maxLength:60}} value={alias} onChange={e=>name(e.target.value)}/>{err&&<Alert severity="error">{err}</Alert>}</DialogContent>
 <DialogActions><Button disabled={busy} onClick={()=>select([])}>取消</Button><Button disabled={busy} onClick={save}>儲存名稱</Button></DialogActions></Dialog></Box>;
}
