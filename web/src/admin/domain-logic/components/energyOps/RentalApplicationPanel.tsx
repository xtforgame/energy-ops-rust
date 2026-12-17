import * as React from 'react';
import {Alert,Autocomplete,Box,Button,MenuItem,Stack,TextField,Typography} from '@mui/material';
import {energyHttp} from '@/api/energy';
import {rentalFieldName,rentalEditable,type RentalApplication} from './rentalFormFields';
import {changedValues,classifyRentSource,money,valueState} from './fieldTiers';
import {EditableFieldGroup,FieldList,PendingList,fieldDomId,focusFieldLater,openField, editingFieldKeys, type FieldEditScope, type PendingItem,type TierRow} from './FieldTierViews';
import {stationRoute} from './routes';
type Case={paymentGroupPreview?:any;paymentGroup?:unknown;adjustment?:{original:string;delta:number;reason:string;at:string;by:number};historicalPayment?:{applicationNumber:string;paymentDate:string};agencyProject?:string;ownerDetails?:{parcel:string;owner:string;payee:string;area:string;amount:string;approvedRent?:string;adjustment?:string;priorAdjustment?:string}[];efTask?:{state:string;stage?:string;receipt?:string};availableVoucherAttachments?:{id:number;originalFilename:string}[];voucherAttachments?:{id:number;originalFilename:string}[];handoff?:{state:string;reason?:string;components?:number};payee?:string;paymentDeadline?:string;formulaSummary?:string;stationId:number;ruleId?:number;periodStart:string;periodEnd:string;grossRent:string|null;baseRent?:string|null;tax?:string|null;taxMode?:string|null;application?:RentalApplication;invoiceTiming?:string};
/** ③ 申請資料：依 EF 租金付款單順序；收款人、金額、幣別、小計、費用說明是計算結果，放首屏與計算說明，不做成輸入框。 */
const appKeys=['companyName','contractOption','summary','paymentMethod','paymentDate','voucherStatus','companyCode','department','applicant','applicationDate'];

const timingLabels:Record<string,string>={unknown:'待確認',before:'先附發票',later:'發票後補'};
const stateText=(a:RentalApplication)=>a.stale?'來源已變更，需重新確認':a.state==='dataConfirmed'?'已確認資料':a.state==='confirmed_for_handoff'?'已確認，待交接':(a.draftRevision??0)>0?'草稿已儲存':'尚未確認';
export default function RentalApplicationPanel({base,r,onSaved,onDirty}:{base:string;r:Case;onSaved:(r:any)=>void;onDirty:(dirty:boolean)=>void}){
 const [uploaded,setUploaded]=React.useState<{id:number;originalFilename:string}[]>([]);
 const editableKeys=[...rentalEditable,'companyName'].filter(k=>!r.agencyProject||!['companyCode','companyName','summary','voucherStatus'].includes(k));
 const initial=()=>Object.fromEntries(editableKeys.map(k=>[k,r.application?.fields?.[k]??'']));
 const [voucherDueDate,setVoucherDueDate]=React.useState(r.application?.voucherDueDate??'');
 const [values,setValues]=React.useState<Record<string,string>>(initial),[timing,setTiming]=React.useState(r.application?.invoiceTiming??'unknown'),[ids,setIds]=React.useState<number[]>(r.application?.voucherAttachmentIds??[]),[busy,setBusy]=React.useState(false),[error,setError]=React.useState(''),[editing,setEditing]=React.useState<FieldEditScope>(null);
 const payable=r.paymentGroup?r.paymentGroupPreview:r;
 const [delta,setDelta]=React.useState(''),[reason,setReason]=React.useState('');
 const reset=()=>{setDelta(String(payable?.adjustment?.delta??''));setReason(payable?.adjustment?.reason??'');setVoucherDueDate(r.application?.voucherDueDate??'');setValues(initial());setTiming(r.application?.invoiceTiming??'unknown');setIds(r.application?.voucherAttachmentIds??[]);setEditing(null);onDirty(false);};
 React.useEffect(reset,[r.application]);
 if(!r.application)return null;
 const a=r.application;
 const canEdit=a.canEdit!==false;
 const touch=()=>onDirty(true);
 const startEdit=(focusKey?:string)=>{setEditing(scope=>openField(scope,focusKey));if(focusKey)focusFieldLater(fieldDomId('rent',focusKey));};
 const save=async(action:'save'|'confirm')=>{setBusy(true);setError('');try{
  const changed=delta!==String(payable?.adjustment?.delta??'')||reason!==(payable?.adjustment?.reason??'');
  if(changed&&delta&&(!Number.isSafeInteger(Number(delta))||!Number(delta)||!reason.trim())){setError('尾差請填非零整數並說明原因，清空差額可撤銷。');return;}
  const voucherAttachmentIds=ids;
  if(voucherAttachmentIds.some(id=>!Number.isSafeInteger(id)||id<=0))throw Error('invalidIds');
  // 只送本期改過的欄（清空送 null＝回到案場預設或系統值）；沒改的案場預設不會被存成本期草稿。
  const fields=Object.fromEntries(Object.entries(changedValues(initial(),values)).map(([k,v])=>[k,v===''?null:v]));
  const {data}=await energyHttp.post(`${base}/stations/${r.stationId}/rent-payment/application`,{ruleId:r.ruleId??null,periodStart:r.periodStart,periodEnd:r.periodEnd,sourceRevision:a.sourceRevision,draftRevision:a.draftRevision,fields,invoiceTiming:timing,voucherDueDate:voucherDueDate||null,voucherAttachmentIds,action,...(changed?{adjustment:delta?{delta:Number(delta),reason}:null}:{})});onSaved(data);
 }catch(e:any){setError(e?.response?.status===409?'來源或草稿已更新，請重新開啟表單，避免覆蓋他人修改。':e?.response?.status===403?'目前帳號沒有租金覆核權限。':'未儲存，請核對計算缺項、選取的附件與權限。');}finally{setBusy(false);}};
 const missing=new Set(a.missingFields??[]);
 const rows:TierRow[]=appKeys.map(k=>({key:k,label:rentalFieldName(k),value:a.fields[k],state:valueState(a.fields[k],{required:missing.has(k)}),source:a.fields[k]==null||a.fields[k]===''?(a.fieldSources?.[k]==='stationDefault'?'stationDefault':undefined):classifyRentSource(a.fieldSources?.[k]),wide:k==='summary',input:k==='paymentDate'||k==='applicationDate'?'date':k==='summary'?'multiline':'text'}));
 const pending:PendingItem[]=[...(a.missingFields??[]).map(k=>({key:k,label:rentalFieldName(k),...(canEdit&&appKeys.includes(k)&&editableKeys.includes(k)?{actionLabel:'填寫',onAction:()=>startEdit(k)}:{reason:'需由承辦補上'})})),...(a.confirmationBlockers??[]).map((b,i)=>({key:`blocker-${i}`,label:b,reason:'確認前須處理'}))];
const fileName=(id:number)=>uploaded.find(x=>x.id===id)?.originalFilename??r.voucherAttachments?.find(x=>x.id===id)?.originalFilename??r.availableVoucherAttachments?.find(x=>x.id===id)?.originalFilename??'已關聯附件（檔名暫無法讀取）';
 const arrangeRows:TierRow[]=[
  {key:'invoiceTiming',label:'發票方式',value:timingLabels[timing]??timing,state:timing==='unknown'?'uncertain':'filled'},
  {key:'voucherDueDate',label:'發票／收據後補期限',value:voucherDueDate||null,state:valueState(voucherDueDate,{notApplicable:timing==='before'})},
  {key:'vouchers',label:'已選發票／收據',value:ids.length?ids.map(fileName).join('、'):timing==='later'?'尚未收到（發票後補）':null,state:ids.length||timing==='later'?'filled':'notProvided',wide:true},
 ];
 const amountText=r.grossRent==null?'待補（本期尚未結算）':`${money(r.grossRent)} 元`;
 const breakdown=r.grossRent!=null&&r.baseRent!=null&&r.tax!=null?`${r.taxMode==='included'?'含稅租金':'租金'} ${money(r.baseRent)} ＋ ${r.taxMode==='included'?'內含稅額':'稅額'} ${money(r.tax)}`:'';
 const next=r.historicalPayment?'本期已有付款單，僅供核對，不會再送 EF。':a.state==='dataConfirmed'&&!a.stale?(missing.size?`租金金額已確認；補齊${[...missing].map(rentalFieldName).join('、')}後才能交接 EF。`:'租金金額與申請資料已確認。'):missing.size?(canEdit?'先補齊下方缺項，可先存草稿。':'尚有缺項；你目前只能檢視。'):a.canReview?'核對後按「確認本期租金」。':canEdit?'資料已齊；請租金審核人員確認。':'你目前只能檢視。';
 const stationDefaults=`#${stationRoute(r.stationId)}?focus=easyflow-defaults`;
 return <Box sx={{my:2}} data-testid="rent-application">
 <Stack spacing={1} sx={{mb:2}}>
  {payable?.adjustment&&<Alert severity="info">原額 {payable?.adjustment.original} 元 · 尾差 {payable?.adjustment.delta} 元 · {payable?.adjustment.reason} · 覆核人 #{payable?.adjustment.by} · {new Date(payable?.adjustment.at).toLocaleString()}</Alert>}
  {canEdit&&a.canReview&&(!r.paymentGroup||payable?.representativeStationId===r.stationId)&&!r.agencyProject&&!r.historicalPayment&&r.grossRent!=null&&<Stack gap={1}>
   <TextField label={r.paymentGroup?'合併付款尾差（元）':'本期含稅尾差（元，可正可負）'} type="number" value={delta} disabled={busy} onChange={e=>{setDelta(e.target.value);touch();}}/>
   {(delta||payable?.adjustment)&&<><TextField label="尾差原因" disabled={busy} value={reason} onChange={e=>{setReason(e.target.value);touch();}}/><Typography>調整後 {money(String(Number(payable?.adjustment?.original??payable?.grossRent)+Number(delta)))} 元，僅適用本期</Typography></>}
  </Stack>}
  {r.agencyProject&&<>
  <Alert severity="info">恩富支付雲豹 · {r.agencyProject}。請先在 ERP 開立含稅 {money(r.grossRent)} 元的發票，核對後附上 PDF。系統會另附全案地主租金計算表。</Alert>
  <details><summary>核對全案地主（{r.ownerDetails?.length} 筆）</summary>
  {r.ownerDetails?.map(o=><div key={o.parcel}>{o.parcel}　地主 {o.owner} → 收款 {o.payee}　{o.area} 公頃　{o.approvedRent&&("核定 "+o.approvedRent+" 元　")}{!!(Number(o.adjustment)||Number(o.priorAdjustment))&&("本期差額 "+o.adjustment+"／前期差額 "+o.priorAdjustment+"　")}合計 {o.amount} 元</div>)}</details></>}
  {canEdit&&(r.agencyProject||editing==='all')&&<><Button component="label" disabled={busy}>{r.agencyProject?"上傳本期 ERP 發票 PDF":"上傳本期發票／收據 PDF"}<input hidden type="file" accept="application/pdf" onChange={async e=>{
    const file=e.target.files?.[0];e.target.value='';if(!file)return;
    setBusy(true);setError('');
    try{const form=new FormData();form.append('file',file);
     const {data}=await energyHttp.post(base+'/stations/'+r.stationId+'/rent-invoice',form);
     setUploaded(prev=>[{id:data.id,originalFilename:file.name},...prev]);setIds(prev=>r.agencyProject?[data.id]:[...prev,data.id]);setTiming('before');touch();
    }catch{setError('發票未上傳，請確認 PDF 檔案與上傳權限。')}finally{setBusy(false);}
   }}/></Button>
  {r.agencyProject&&<TextField select label="本期 ERP 發票" value={ids[0]??''} disabled={busy} onChange={e=>{setIds(e.target.value?[Number(e.target.value)]:[]);touch();}}>
    <MenuItem value="">待上傳</MenuItem>{[...new Map([...uploaded,...r.availableVoucherAttachments??[]].map(x=>[x.id,x])).values()].map(x=><MenuItem key={x.id} value={x.id}>{x.originalFilename} #{x.id}</MenuItem>)}
  </TextField>}</>}
  {ids.map(id=><a key={id} href={base+'/attachments/'+id+'/download'}>下載憑證 · {fileName(id)}</a>)}
  {uploaded.length>0&&canEdit&&<Typography variant="caption">PDF 已存入案場，請儲存申請草稿或確認本期租金，將所選憑證關聯至本期。</Typography>}
 </Stack>
 {/* ① 工作結果 */}
 <Box component="section" aria-label="本期租金" data-testid="rent-result" sx={{mb:2}}>
  <Typography variant="body2" color="text.secondary">{r.periodStart&&r.periodEnd?`${r.periodStart} ～ ${r.periodEnd}`:'計算期間待確認'}・受款對象 {r.payee||'待確認'}</Typography>
  <Stack direction={{xs:'column',sm:'row'}} spacing={{xs:.5,sm:2}} alignItems={{sm:'baseline'}}><Typography variant="caption" color="text.secondary">應付租金（含稅，TWD）</Typography><Typography data-testid="rent-amount" sx={{fontSize:28,fontWeight:700,color:r.grossRent==null?'warning.dark':'text.primary'}}>{amountText}</Typography></Stack>
  {breakdown&&<Typography variant="body2" data-testid="rent-breakdown">{breakdown}</Typography>}
  <Typography variant="body2" sx={{mt:1}}><b>{stateText(a)}</b>：{next}</Typography>
 </Box>
 {error&&<Alert severity="error" sx={{mb:2}}>{error}</Alert>}{a.stale&&<Alert severity="warning" sx={{mb:2}}>來源或規則已改變，先前確認已失效；請重新核對。</Alert>}
 {!r.historicalPayment&&a.state==='dataConfirmed'&&<Alert severity="success" sx={{mb:2}}>已由租金審核人員確認資料；EF 交接結果請看下方狀態，主管核准前不代表已付款。</Alert>}
 {!r.historicalPayment&&r.handoff?.state==='waiting'&&<Alert severity="warning" sx={{mb:2}}>本期交接尚未建立：{r.handoff.reason}</Alert>}
 {!r.historicalPayment&&r.handoff?.state==='queued'&&<Alert severity="info" sx={{mb:2}}>本期 {r.handoff.components??1} 筆租金已合成一張 EF 交接任務；確認後系統會自動開啟 EF 並填入，無須下載 CSV。</Alert>}
 {r.efTask&&!(r.historicalPayment&&r.efTask.state==='needs_attention')&&<Alert severity={r.efTask.state==='needs_attention'?'warning':'info'} sx={{mb:2}}>{({submitted:'已送出 EF，待主管審核。',submitting:'正在送出 EF，請勿重複操作。',submission_unknown:'EF 送出結果未確認；請查核 EF，系統不會自動重送。',queued:'已排入自動填表，請稍候。',claimed:({login:'正在開啟並登入 EF',fields:'正在填寫 EF 表單與明細',attachments:'正在準備、上傳及核對附件',verified:'附件已核對，正在檢查傳送條件'} as Record<string,string>)[r.efTask.stage??'']??'正在登入並填寫 EF。',awaiting_manual_submit:'EF 已填好，請查看自動開啟的 EF 視窗；尚未儲存、未送出。',needs_attention:'自動填表需要協助，請通知管理人員。'} as Record<string,string>)[r.efTask.state]??'本次填表已結束；未代為送出。'}{r.efTask.state==='submitted'&&r.efTask.receipt&&<>　EF 單號 {r.efTask.receipt}</>}</Alert>}
 {/* ② 還缺什麼 */}
 {!r.historicalPayment&&<Typography variant="body2" sx={{mb:1}}>指定付款日可由財務修改；系統預設為原信收件日加10個日曆天，沒有原信收件日期則留待補。</Typography>}
 <PendingList items={pending} editingKeys={editingFieldKeys(rows,editableKeys,canEdit?editing:null)} doneText={r.historicalPayment?"已保留原付款紀錄。":"交接必填資料已齊；審核及 EF 處理進度以上方狀態為準。"}/>
 {/* ③ 已帶入、可修正（只影響本期） */}
 <EditableFieldGroup title="申請資料" testId="rent-application-fields" idPrefix="rent" rows={rows} editableKeys={editableKeys} canEdit={canEdit} editing={editing} disabled={busy}
  onStartEdit={()=>startEdit()} onCancel={reset} values={values} onChange={(k,v)=>{setValues(x=>({...x,[k]:v}));touch();}} editLabel="修改本期申請"
  note={canEdit?<>欄名旁的小字是來源。「修改本期申請」只改這一期；清空本期修改會回到案場預設。之後各期的預設在案場頁「EasyFlow 預設」修改。<Button size="small" href={stationDefaults}>前往案場預設</Button></>:undefined}/>
 {/* 付款與憑證安排 */}
 <Box component="section" aria-label="付款與憑證安排" data-testid="rent-arrangement" sx={{mb:2}}>
  <Typography component="h3" fontWeight={700} sx={{fontSize:16,mb:1}}>付款與憑證安排</Typography>
  {editing!=='all'&&<FieldList rows={arrangeRows}/>}
  {editing==='all'&&<Box sx={{display:'grid',gridTemplateColumns:{xs:'1fr',md:'1fr 1fr'},columnGap:3,rowGap:2}}>
   <TextField variant="standard" fullWidth size="small" select label="發票方式" helperText="儲存草稿後生效" value={timing} disabled={busy||!!r.agencyProject} onChange={e=>{setTiming(e.target.value as typeof timing);touch();}}><MenuItem value="unknown">待確認</MenuItem><MenuItem value="before">先附發票</MenuItem><MenuItem value="later">發票後補</MenuItem></TextField>
   <TextField variant="standard" fullWidth size="small" type="date" label="發票／收據後補期限" slotProps={{inputLabel:{shrink:true}}} helperText="依承辦確認日期設定；未設定不猜催收期限。" value={voucherDueDate} disabled={busy} onChange={e=>{setVoucherDueDate(e.target.value);touch();}}/>
   <Autocomplete multiple disabled={busy||!!r.agencyProject} sx={{gridColumn:'1 / -1'}} options={[...new Map([...(r.availableVoucherAttachments??[]),...(r.voucherAttachments??[]),...ids.map(id=>({id,originalFilename:fileName(id)}))].map(x=>[x.id,x])).values()]} value={ids.map(id=>({id,originalFilename:fileName(id)}))} isOptionEqualToValue={(x,y)=>x.id===y.id} getOptionLabel={x=>x.originalFilename} onChange={(_,v)=>{setIds(v.map(x=>x.id));touch();}} renderInput={p=><TextField {...p} variant="standard" size="small" label="已選發票／收據" helperText="從本案場已上傳附件選擇；發票後補可留空。原始電費單與合約附件由系統另外帶入。"/>}/>
  </Box>}
 </Box>
 {r.formulaSummary&&<Box component="details" sx={{mb:2}}><Box component="summary" sx={{cursor:'pointer',fontWeight:700,py:.5}}>計算說明（費用說明欄內容）</Box><Typography variant="body2" sx={{pt:1,whiteSpace:'pre-wrap'}}>{r.formulaSummary}</Typography></Box>}
 {(canEdit||a.canReview)&&<Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
  {canEdit&&<Button disabled={busy||!r.periodStart||!r.periodEnd} onClick={()=>save('save')}>儲存租金申請草稿</Button>}
  {a.canReview&&<Button disabled={busy||!!r.agencyProject&&ids.length!==1||!r.periodStart||r.grossRent==null||a.canConfirm===false} variant="contained" onClick={()=>save('confirm')}>{r.historicalPayment?'確認本期租金（僅核對）':'確認本期租金並自動填入 EF'}</Button>}
 </Stack>}
 </Box>;
}
