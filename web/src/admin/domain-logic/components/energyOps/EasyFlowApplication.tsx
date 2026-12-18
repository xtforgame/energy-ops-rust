import {OriginalFile} from './OriginalFile';
import {applicationFieldRows,paymentFormHtml,paymentFormSections} from './paymentFormFields';
import {makeHandoffPackage} from './handoffPackage';
import * as React from 'react';
import { Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Divider, Stack, Typography, useMediaQuery, useTheme } from '@mui/material';
import { energyHttp } from '@/api/energy';
import { changedValues, classifyBillSource, money, valueState } from './fieldTiers';
import { EditableFieldGroup, FieldList, PendingList, fieldDomId, focusFieldLater, openField, editingFieldKeys, type FieldEditScope, type PendingItem, type TierRow } from './FieldTierViews';
import { stationRoute } from './routes';
type Field={key:string;label:string;value:string|null;source:string;status:string};
type Application={invoiceGroup?:{members?:unknown[]};relatedApplications?:Application[];applicationPurpose?:string;invoiceAttachmentPairing?:{meter?:string;members?:Array<{meter:string;stationName?:string;state:string;message:string;candidates:Array<{attachmentId:number;originalFilename:string}>;parts:Array<{role:string;attachmentId:number}>}>;state:string;message:string;filename:string;parts:Array<{attachmentId:number;pages:number[];role:string}>;candidates:Array<{attachmentId:number;originalFilename:string}>};invoiceSop?:{instructions:string[];receiptDateNote:string}|null;approvalState?:string;efTask?:{state:string;updatedAt?:string;result?:{pending?:string[];stage?:string;submission?:{receipt?:string}}};missingHandoffFields?:string[];sourceRevision?:string;draftRevision?:string;canReview?:boolean;applicationReview?:{state:string;stale?:boolean;reviewedAt?:string};lineItemsReconciled?:boolean;reconciliation?:{lineSum:string;roundedLineSum:string;roundingDifference:string;taxBreakdownReconciled:boolean;message:string}|null;applicationType:string;fields:Field[];pending:Array<{key:string;message:string}>;attachments:Array<{id:number;originalFilename:string;downloadPath?:string}>;paymentLineItems?:Array<{key:string;description:string;amount:string;currency?:string}>;lineItems?:Array<{key:string;description:string;amount:string}>};
const editable=['companyCode','applicant','department','applicationDate','summary','expectedReceiptDate','paymentMethod','paymentTerms','voucherStatus','contractOption'];
/** ③ 申請資料：每欄只出現一次。付款依 EF 付款單順序，開票依開立發票單順序。 */
const paymentKeys=['companyName','contractOption','summary','counterpartyName','paymentMethod','paymentTerms','voucherStatus','companyCode','department','applicant','applicationDate'];
const invoiceKeys=['companyName','counterpartyName','counterpartyTaxId','summary','expectedReceiptDate','companyCode','department','applicant','applicationDate'];
/** ⑤ 原單對照：純顯示。案場、電號、計費期間已在首屏，不再重複。 */
const billKeys=['dueDate','serviceDepartment','buyerTaxId','baseEnergyFee','flowEnergyFee','powerFactorAdjustmentFee','meterReadingDiscount','electricityAdjustmentAmount','taxBeforeAmount','purchaseEnergyFee','businessTax','electricityFeeTotal','meterRentalFee','usageEnergyFee','payableTotal','currentReadingDate','nextReadingDate'];
const numericKeys=new Set(['amount','baseEnergyFee','flowEnergyFee','powerFactorAdjustmentFee','meterReadingDiscount','electricityAdjustmentAmount','taxBeforeAmount','purchaseEnergyFee','businessTax','electricityFeeTotal','meterRentalFee','usageEnergyFee','payableTotal','totalAmount']);
const efLabels:Record<string,string>=Object.fromEntries(paymentFormSections.map(([k,l])=>[k,l]));
const missingReasons:Record<string,string>={
 invoiceGroup:'合併單電號、公司或合計金額尚未核對一致',tiannengAttachmentPair:'天能主單與同電號、同期台電費用清單尚未唯一配對，請看下方附件配對結果',
 companyName:'由案場付款公司（SPV）或案場 EasyFlow 預設帶入，這裡不能逐張修改',
 counterpartyName:'由案場開票對象設定帶入',
 siteName:'電號尚未對到案場',
 amount:'原單金額未辨識，請先在電費單校對欄位補正',
 sourceAttachment:'尚未取得原單附件，請在電費單補上傳',
 nonPositivePayment:'付款總額為零或負數，已停止付款。請核對原單，零元單據僅留存。',
 paymentLineItems:'費用明細與付款總額不符，請核對原單的應付總金額及各項費用',
 applicationType:'單據類型待確認',
};
function download(data:BlobPart,type:string,filename:string){const u=URL.createObjectURL(new Blob([data],{type}));const a=document.createElement('a');a.href=u;a.download=filename;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),1000);}
const esc=(v:string)=>v.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const reviewStateText=(d:Application)=>d.applicationReview?.stale?'原單或主檔已更新，需重新確認':({confirmed_for_handoff:'申請內容已確認',needs_completion:'已確認，但仍缺交接資料',needs_recheck:'需重新確認',prepared:'草稿已儲存，尚未確認'} as Record<string,string>)[d.applicationReview?.state??'']??'尚未確認';
/** 讓別處（例如校對工作台的「⋯」選單）開這份對話框；對話框本體常駐，不跟選單一起卸載。 */
export type PreviewTriggerHandle={open:()=>void};
export default function EasyFlowApplication({base,billId,autoOpen=false,stationId,compact=false,hideTrigger=false,triggerRef}:{base:string;billId:number;autoOpen?:boolean;stationId?:number|null;
 /** 精簡觸發鈕（小、短字）——校對工作台頂部列用；其他呼叫端不傳，樣子不變。 */
 compact?:boolean;
 /** 不畫觸發鈕（由呼叫端自己畫，透過 triggerRef 開）。 */
 hideTrigger?:boolean;
 triggerRef?:React.MutableRefObject<PreviewTriggerHandle|null>;}){
 const theme=useTheme();const phone=useMediaQuery(theme.breakpoints.down('sm'));
 const [values,setValues]=React.useState<Record<string,string>>({}),[saved,setSaved]=React.useState<Record<string,string>>({}),[saving,setSaving]=React.useState(false),[dirty,setDirty]=React.useState(false),[editing,setEditing]=React.useState<FieldEditScope>(null);
 const [open,setOpen]=React.useState(false),[loading,setLoading]=React.useState(false),[data,setData]=React.useState<Application|null>(null),[error,setError]=React.useState(''),[rejected,setRejected]=React.useState<string[]>([]);
 const [purpose,setPurpose]=React.useState("primary");
 const rawEndpoint=`${base}/bills/${billId}/easyflow-application`;
 const endpoint=rawEndpoint+(purpose==="primary"?"":`?purpose=${purpose}`);
 const accept=(d:Application)=>{const v=Object.fromEntries(d.fields.filter(f=>editable.includes(f.key)).map(f=>[f.key,f.value??'']));setData(d);setValues(v);setSaved(v);setDirty(false);setEditing(null);setRejected([]);};
 const load=async()=>{setOpen(true);setLoading(true);setData(null);setError('');try{accept((await energyHttp.get(endpoint)).data);}catch{setError('無法取得申請資料，請重試。');}finally{setLoading(false);}};
 if(triggerRef)triggerRef.current={open:()=>{void load();}};
 React.useEffect(()=>{if(autoOpen)void load();},[autoOpen,billId,base]);
 const startEdit=(focusKey?:string)=>{setEditing(scope=>openField(scope,focusKey));if(focusKey)focusFieldLater(fieldDomId('ef',focusKey));};
 const cancelEdit=()=>{setValues(saved);setDirty(false);setEditing(null);setError('');};
 const save=async(action:'save'|'confirm')=>{if(!data?.sourceRevision)return;setSaving(true);setError('');try{
  // 只送本次有改的欄：沒改的案場預設、系統規則值不會被存成「承辦人填寫」。確認時後端會凍結畫面上全部值。
  accept((await energyHttp.post(rawEndpoint,{...(purpose==="primary"?{}:{purpose}),sourceRevision:data.sourceRevision,draftRevision:data.draftRevision,action,values:changedValues(saved,values)})).data);}catch(e:any){const status=e?.response?.status,body=e?.response?.data;
 const missing=body?.details?.missingFields;
 if(status===422&&body?.code==='application_source_incomplete'&&Array.isArray(missing)){
  const labels=missing.map((k:string)=>(data.applicationType==='payment'?efLabels[k]:undefined)??data.fields.find(f=>f.key===k)?.label??({invoiceGroup:'合併單電號、公司或合計金額尚未核對一致',tiannengAttachmentPair:'天能／台電費用清單配對',sourceAttachment:'原單附件'} as Record<string,string>)[k]??k);
  setRejected(missing);
  setError(`尚未確認申請：${labels.join('、')}尚未取得。其他已帶入資料仍保留，可先儲存草稿。`);
  const first=missing.find((k:string)=>editable.includes(k));if(first)startEdit(first);
 }else if(status===409)setError('原單、主檔或草稿已被更新，請關閉後重新開啟表單核對。');
 else if(status===401)setError('登入已過期，請重新登入；尚未確認本次申請。');
 else if(status===403)setError('目前沒有修改此申請的權限，請確認處理人與審核狀態。');
 else setError(`申請尚未儲存：${status?`HTTP ${status}`:'連線失敗'}${body?.code?`（${body.code}）`:''}。請保留此訊息供管理人員查詢，不必重新上傳單據。`);}finally{setSaving(false);}};
 React.useEffect(()=>{if(!open||!data?.efTask||!['queued','claimed','submitting'].includes(data.efTask.state)||dirty)return;const t=setInterval(()=>{energyHttp.get(endpoint).then(r=>setData(r.data)).catch(()=>setError('狀態暫時無法更新，申請內容已保留。'));},2000);return()=>clearInterval(t);},[open,data?.efTask?.state,dirty,endpoint]);
 const title=data?.applicationType==='invoice'?'開立發票申請單':data?.applicationType==='payment'?'付款申請單':'申請類型待確認';
 const find=(k:string)=>data?.fields.find(f=>f.key===k);
 /** 待補清單、讀值、編輯欄與錯誤訊息共用同一個欄名（付款型別用 EF 付款單上的名稱）。 */
 const labelOf=(k:string)=>(data?.applicationType==='payment'?efLabels[k]:undefined)??find(k)?.label??({invoiceGroup:'合併單電號、公司或合計金額尚未核對一致',tiannengAttachmentPair:'天能／台電費用清單配對',sourceAttachment:'原單附件',applicationType:'申請類型'} as Record<string,string>)[k]??k;
 const formHtml=()=>{if(!data)return "";const rows=applicationFieldRows(data);return `<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><title>${title}</title><style>body{font:16px "Microsoft JhengHei",sans-serif;max-width:900px;margin:40px auto;color:#302440}h1{color:#654389}table{width:100%;border-collapse:collapse}th,td{padding:12px;border:1px solid #ddd;text-align:left}th{width:32%}.pending{background:#fff6dc}li{margin:8px 0}@media print{body{margin:0}}</style><h1>EasyFlow ${title}｜預覽草稿</h1><p>依電費單及案場主檔產生。空白表示尚未取得或未設定；不代表每個空白都必填。申請所需缺項另列於下方；本表為資料快照；實際 EF 送出狀態請查看平台。</p>${paymentFormHtml(data)}<table>${rows}</table>${data.reconciliation?`<p>${esc(data.reconciliation.message)} 明細合計 ${esc(data.reconciliation.lineSum)} 元，整元 ${esc(data.reconciliation.roundedLineSum)} 元，顯示精度差額 ${esc(data.reconciliation.roundingDifference)} 元。</p>`:''}<h2>送交 EasyFlow 前待補</h2><p>${esc((data.missingHandoffFields??[]).map(k=>data.fields.find(f=>f.key===k)?.label??labelOf(k)).join("、")||"申請必填欄位已齊；處理狀態請查看平台。")}</p>${data.invoiceSop?`<h2>天能開票作業</h2><ul>${data.invoiceSop.instructions.map(x=>`<li>${esc(x)}</li>`).join('')}</ul><p>${esc(data.invoiceSop.receiptDateNote)}</p>`:''}${data.invoiceAttachmentPairing?`<h2>附件配對</h2><p>${esc(data.invoiceAttachmentPairing.message)}</p><ul>${data.invoiceAttachmentPairing.parts.map(p=>`<li>附件 #${p.attachmentId} 第 ${p.pages.join('、')} 頁</li>`).join('')}</ul>`:''}<h2>來源附件</h2><ul>${data.attachments.map(a=>`<li>${esc(a.originalFilename)}</li>`).join('')}</ul><h2>待確認事項</h2><ul>${data.pending.map(p=>`<li>${esc(p.message)}</li>`).join('')}</ul></html>`;};
 const exportForm=()=>download(formHtml(),'text/html;charset=utf-8',`EasyFlow-${title}-${billId}.html`);
 const exportPackage=async()=>{if(!data)return;setSaving(true);setError('');try{const result=await makeHandoffPackage(formHtml(),data.attachments.map(a=>({id:a.id,filename:a.originalFilename})),async id=>({bytes:(await energyHttp.get(`${base}/attachments/${id}/download`,{responseType:'arraybuffer'})).data}),[...(data.missingHandoffFields??[]).map(k=>`待補：${data.fields.find(f=>f.key===k)?.label??labelOf(k)}`),...data.pending.map(p=>p.message)]);download(result.bytes as BlobPart,'application/zip',`電費EasyFlow申請附件包-${billId}.zip`);if(result.failures.length)setError(result.failures.join('；'));}catch{setError('附件包下載失敗');}finally{setSaving(false);}};
 const csv=async(format="csv")=>{try{const r=await energyHttp.get(`${endpoint}${endpoint.includes("?")?"&":"?"}format=${format}`,{responseType:'blob'});download(r.data,'text/csv;charset=utf-8',`${format==='ledger'?'electricity-ledger':'easyflow-bill'}-${billId}.csv`);}catch{setError('下載失敗，請重試。');}};
 const canEdit=!!data?.canReview;
 const missing=[...new Set([...(data?.missingHandoffFields??[]),...rejected])];
 const missingSet=new Set(missing);
 const row=(k:string,label?:string):TierRow|null=>{const f=find(k);if(!f)return null;return {key:k,label:label??labelOf(k),value:f.value,state:valueState(f.value,{required:missingSet.has(k),numeric:numericKeys.has(k)}),source:(()=>{const kind=classifyBillSource(f.source);return f.value==null&&kind!=='stationDefault'?undefined:kind;})(),sourceDetail:f.source,wide:k==='summary',input:['applicationDate','expectedReceiptDate'].includes(k)?'date':k==='summary'?'multiline':'text'};};
 const appRows=(data?.applicationType==='invoice'?invoiceKeys:paymentKeys).map(k=>row(k)).filter((r):r is TierRow=>!!r);
 const billRows=billKeys.map(k=>row(k)).filter((r):r is TierRow=>!!r&&!(r.state==='notProvided'&&!numericKeys.has(r.key)));
 const pendingItems:PendingItem[]=missing.map(k=>{const label=labelOf(k);
  if(canEdit&&editable.includes(k)&&appRows.some(r=>r.key===k))return {key:k,label,reason:find(k)?.source?.includes('easyflowDefaults')?'案場預設未設定，可在本次填寫':undefined,actionLabel:'填寫',onAction:()=>startEdit(k)};
  return {key:k,label,reason:missingReasons[k]??(canEdit?undefined:'需由有處理權限的承辦補上'),...(stationId&&['companyName','counterpartyName'].includes(k)?{href:`#${stationRoute(stationId)}?focus=easyflow-defaults`,actionLabel:'到案場設定'}:{})};});
 const site=find('siteName')?.value;
 const amountField=find('amount');
 const items=(data?.paymentLineItems??data?.lineItems)??[];
 const confirmed=data?.applicationReview?.state==='confirmed_for_handoff'&&!data.applicationReview.stale;
 const nextStep=!data?'':missing.length?(canEdit?'先補齊下方缺項，再確認申請內容。':'尚有缺項；你目前只能檢視，請由承辦補齊。'):confirmed?(data.efTask?'已交給自動填表，請看下方填表狀態。':'已確認，等待交接。'):canEdit?'核對下方帶入的資料後，按「確認」。':'你目前只能檢視；由有處理權限的承辦確認。';
 const [mergedPreview,setMergedPreview]=React.useState('');
 React.useEffect(()=>()=>{if(mergedPreview)URL.revokeObjectURL(mergedPreview);},[mergedPreview]);
 const showMerged=async(preview:boolean)=>{setSaving(true);try{const {mergeInvoicePdf}=await import('./invoice-merge.generated.mjs');const bytes=await mergeInvoicePdf(data!.invoiceAttachmentPairing!,async id=>new Uint8Array((await energyHttp.get(`${base}/attachments/${id}/download`,{responseType:'arraybuffer'})).data));if(preview) setMergedPreview(URL.createObjectURL(new Blob([bytes as BlobPart],{type:'application/pdf'})));else download(bytes as BlobPart,'application/pdf',data!.invoiceAttachmentPairing!.filename);}catch{setError('合併附件失敗，請檢查原檔是否可讀；原始文件未變更。');}finally{setSaving(false);}};
 return <><Dialog open={!!mergedPreview} fullWidth maxWidth="lg" onClose={()=>setMergedPreview('')}>
 <DialogTitle>合併開票附件預覽</DialogTitle><DialogContent>{mergedPreview&&<iframe title="合併開票附件預覽" style={{width:'100%',height:'72vh',border:0}} src={mergedPreview}/>}</DialogContent>
 <DialogActions><Button onClick={()=>setMergedPreview('')}>關閉預覽</Button></DialogActions></Dialog>{!hideTrigger&&(compact?<Button size="small" variant="outlined" onClick={load} data-testid="easyflow-prepare" sx={{whiteSpace:'nowrap',flex:'0 0 auto'}}>EasyFlow 申請表</Button>:<Button variant="contained" onClick={load} data-testid="easyflow-prepare">預覽 EasyFlow 申請表</Button>)}<Dialog open={open} onClose={()=>{if(!saving)setOpen(false);}} fullWidth maxWidth="md" fullScreen={phone}><DialogTitle sx={{bgcolor:'#f5f0fa',py:1.5}}><Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1}><span>EasyFlow {title}</span><Chip label={data?.efTask?.state==='submitted'?'已送出 EF・待主管審核':'申請資料預覽'} size="small"/></Stack></DialogTitle><DialogContent sx={{bgcolor:'#fff',pt:'16px !important'}}>{loading&&<Typography>正在查詢案場並準備表單…</Typography>}{error&&<Alert severity="error" sx={{mb:2}}>{error}</Alert>}{data&&<>
 <Stack direction="row" spacing={1} sx={{mb:2}}>
 {(purpose!=="primary"||!!data.relatedApplications?.length)&&<>
 <Button onClick={async()=>{setPurpose("primary");accept((await energyHttp.get(rawEndpoint)).data);}}>開立發票申請</Button>
 <Button onClick={async()=>{setPurpose("payment");accept((await energyHttp.get(rawEndpoint+'?purpose=payment')).data);}}>同張單據的費用付款申請</Button>
 </>}
 </Stack>
 {/* ① 工作結果：對象、期間、金額與分項、狀態、下一步 */}
 <Box component="section" aria-label="本次申請" data-testid="ef-result" sx={{mb:2}}>
  {site?<Typography fontWeight={700} sx={{fontSize:18}}>{find('siteCode')?.value?`${find('siteCode')?.value} `:''}{site}</Typography>:<Alert severity="warning" sx={{mb:1}}>尚未對到案場，請先匯入案場主檔或確認電號。</Alert>}
  <Typography variant="body2" color="text.secondary">電號 {find('customerNumber')?.value??'未提供'}・計費期間 {find('billingPeriodStart')?.value??'未提供'} ～ {find('billingPeriodEnd')?.value??'未提供'}</Typography>
  <Stack direction={{xs:'column',sm:'row'}} spacing={{xs:.5,sm:2}} alignItems={{sm:'baseline'}} sx={{mt:1}}>
   <Typography variant="caption" color="text.secondary">{amountField?.label??'金額'}</Typography>
   <Typography data-testid="ef-amount" sx={{fontSize:28,fontWeight:700,color:amountField?.value==null?'warning.dark':'text.primary'}}>{amountField?.value==null?'待補':`${money(amountField.value)} ${find('currency')?.value??'TWD'}`}</Typography>
  </Stack>
  {data.applicationType==='payment'&&items.length>0&&<Typography variant="body2" data-testid="ef-line-items" sx={{overflowWrap:'anywhere'}}>{items.map(l=>`${l.description} ${money(l.amount)}`).join(' ＋ ')}</Typography>}
  {data.applicationType==='invoice'&&<Typography variant="body2" color="text.secondary">開立金額使用「購電電費（未稅）」，不使用扣除電表租費後的應付總金額。</Typography>}
  <Typography variant="body2" sx={{mt:1}}><b>{reviewStateText(data)}</b>：{nextStep}</Typography>
 </Box>
 {data.invoiceSop&&<Alert severity="info" data-testid="tianneng-invoice-sop" sx={{mb:2}}><Typography fontWeight={700}>天能開票作業</Typography>{data.invoiceSop.instructions.map((text,i)=><Typography key={i} variant="body2" sx={{mt:.5}}>{text}</Typography>)}<Typography sx={{mt:1}}>{data.invoiceSop.receiptDateNote}</Typography></Alert>}
 {data.efTask&&<Alert data-testid="ef-fill-status" severity={data.efTask.state==='needs_attention'?'warning':'info'} sx={{mb:2}}>{({submitted:'已送出 EF，待主管審核。',submitting:'正在送出 EF，請勿重複操作。',submission_unknown:'EF 送出結果未確認；請查核 EF，系統不會自動重送。',queued:data.efTask.updatedAt&&Date.now()-Date.parse(data.efTask.updatedAt)>60000?'等待超過一分鐘，請查看 EasyFlow 交接及執行主機狀態，無須重送。':'已排入自動填表，系統將在自動填表電腦開啟 EF；不用下載檔案或另開工具。',claimed:({login:'正在開啟並登入 EF',fields:'正在填寫 EF 表單與明細',attachments:'正在準備、上傳及核對附件',verified:'附件已核對，正在檢查傳送條件'} as Record<string,string>)[data.efTask.result?.stage??'']??'正在登入並填寫 EF，請稍候。',awaiting_manual_submit:'EF 已填好，請查看自動開啟的 EF 視窗。尚未儲存、未送出。',needs_attention:'自動填表需要協助，已填內容與原因已保留，請通知管理人員。',superseded:'內容已更新，請重新確認本次申請。',closed:'本次填表檢查已結束；未代為送出。',cancelled:'本次自動填表已取消。'} as Record<string,string>)[data.efTask.state]??data.efTask.state}{data.efTask.state==='submitted'&&data.efTask.result?.submission?.receipt&&<>　EF 單號 {data.efTask.result.submission.receipt}</>}</Alert>}
 {data.applicationReview?.stale&&<Alert severity="warning" sx={{mb:2}}>原單或主檔已更新，先前確認已失效，請重新核對。</Alert>}
 {confirmed&&<Alert severity="success" sx={{mb:2}}>申請內容已確認；EF 處理進度以上方狀態為準，送出後仍須主管審核。</Alert>}
 {/* ② 還缺什麼 */}
 <PendingList items={pendingItems} editingKeys={editingFieldKeys(appRows,editable,canEdit?editing:null)} doneText="交接必填資料已齊；審核及 EF 處理進度以上方狀態為準。"/>
 {/* ③ 已帶入、可修正（只影響本次） */}
 <EditableFieldGroup title="申請資料" testId="ef-application-fields" idPrefix="ef" rows={appRows} editableKeys={editable} canEdit={canEdit} editing={editing} disabled={saving}
  onStartEdit={()=>startEdit()} onCancel={cancelEdit} values={values} onChange={(k,v)=>{setValues(x=>({...x,[k]:v}));setDirty(true);}}
  note={canEdit?<>欄名旁的小字是來源。「修改本次申請」只改這張單；之後每張都帶入的值在案場頁「EasyFlow 預設」修改。{stationId?<Button size="small" href={`#${stationRoute(stationId)}?focus=easyflow-defaults`}>前往案場預設</Button>:null}</>:undefined}/>
 <Divider sx={{mb:2}}/>
 {/* ⑤ 原單對照：純顯示 */}
 {data.reconciliation&&<Alert severity={data.lineItemsReconciled?'success':'warning'} sx={{mb:2}}>{data.reconciliation.message}<br/>明細合計 {data.reconciliation.lineSum} 元 → 整元 {data.reconciliation.roundedLineSum} 元（顯示精度差額 {data.reconciliation.roundingDifference} 元）；稅前金額＋營業稅核對：{data.reconciliation.taxBreakdownReconciled?'相符':'待確認'}。</Alert>}
 {data.applicationType!=='payment'&&!!data.lineItems?.length&&<Box sx={{mb:2}}>{data.lineItems.map(l=><Stack key={l.key} direction="row" justifyContent="space-between"><Typography>{l.description}</Typography><Typography>{l.amount} TWD</Typography></Stack>)}</Box>}
 <Box component="details" sx={{mb:2}} data-testid="ef-bill-fields"><Box component="summary" sx={{cursor:'pointer',fontWeight:700,py:.5}}>原單金額與日期（{billRows.length} 項，僅供核對）</Box><Box sx={{pt:1.5}}><FieldList rows={billRows}/></Box></Box>
 {data.invoiceAttachmentPairing&&<Alert data-testid="invoice-attachment-pairing" severity={data.invoiceAttachmentPairing.state==='matched'?'success':'warning'} sx={{mb:2}}>{data.invoiceAttachmentPairing.message}{data.invoiceAttachmentPairing.parts.map((p,i)=><Typography key={i} variant="body2">{p.role==='tiannengBill'?'天能主單':'台電費用清單'}：附件 #{p.attachmentId}，第 {p.pages.join('、')} 頁</Typography>)}{data.invoiceAttachmentPairing.members?.map(row=><Typography key={row.meter} variant="body2">{row.stationName} · {row.meter}　{row.state==='matched'?'已配對清單 #'+row.parts.find(p=>p.role==='taipowerFeeList')?.attachmentId:row.message}</Typography>)}{(data.invoiceAttachmentPairing.members??[data.invoiceAttachmentPairing]).filter(row=>row.state==='ambiguous').flatMap(row=>row.candidates.map(p=><Typography key={row.meter+"-"+p.attachmentId}>{row.meter}　<OriginalFile name={p.originalFilename} url={`${base}/attachments/${p.attachmentId}/download`}/>（#{p.attachmentId}）{data.canReview&&(!data.efTask||['needs_attention','cancelled','superseded'].includes(data.efTask.state))&&<Button disabled={saving||dirty} onClick={async()=>{
 if(!window.confirm('已核對電號、案場和月份，採用「'+p.originalFilename+'」？此步只儲存配對。'))return;
 setSaving(true);setError('');
 try{accept((await energyHttp.post(rawEndpoint,{action:'selectFee',meter:row.meter,attachmentId:p.attachmentId,sourceRevision:data.sourceRevision,draftRevision:data.draftRevision,values:{}})).data);}
 catch{setError('配對未儲存，請重新開啟並確認附件及申請狀態。');}finally{setSaving(false);}
}}>核對後採用</Button>}</Typography>))}{data.invoiceAttachmentPairing.state==='matched'&&<><Button disabled={saving} onClick={()=>showMerged(true)}>預覽合併開票附件</Button><Button disabled={saving} onClick={()=>showMerged(false)}>下載合併開票附件</Button></>}</Alert>}
 <Box component="section" aria-label="來源附件" sx={{mb:2}}><Typography fontWeight={700} sx={{fontSize:16}}>來源附件</Typography>{data.attachments.length?data.attachments.map(a=><Stack key={a.id} direction="row" alignItems="center" spacing={1} sx={{overflowWrap:'anywhere'}}><Typography variant="body2"><OriginalFile name={a.originalFilename} url={a.downloadPath}/></Typography>{a.downloadPath&&<Button size="small" onClick={async()=>{try{const r=await energyHttp.get(a.downloadPath!,{responseType:'blob'});download(r.data,'application/octet-stream',a.originalFilename);}catch{setError('原單下載失敗，請確認附件權限。');}}}>下載原單</Button>}</Stack>):<Typography variant="body2" color="warning.dark">尚未取得來源附件</Typography>}</Box>
 <Box component="details" sx={{mb:2}}><Box component="summary" sx={{cursor:'pointer',color:'#795300'}}>待確認事項（{data.pending.length}）與欄位來源</Box><Stack spacing={1} sx={{mt:1}}>{data.pending.map(p=><Alert severity="warning" key={p.key}>{p.message}</Alert>)}</Stack>{data.fields.map(f=><Typography key={f.key} variant="caption" component="div">{f.label}：{f.source}</Typography>)}</Box>
 <Box component="details" sx={{mb:2}}><Box component="summary">另存表單或報表（選用，不影響自動填表）</Box><Stack direction="row" flexWrap="wrap"><Button disabled={dirty||saving} onClick={()=>csv()}>下載 Excel 用 CSV</Button><Button disabled={dirty||saving} onClick={()=>csv("ledger")}>下載電費紀錄列</Button><Button disabled={dirty||saving} variant="outlined" onClick={exportForm}>下載可閱讀表單</Button><Button disabled={dirty||saving} onClick={exportPackage}>下載申請附件 ZIP</Button></Stack></Box>
 </>}</DialogContent><DialogActions sx={{flexWrap:'wrap',gap:1}}>{dirty&&<Typography variant="body2" color="warning.dark" sx={{mr:'auto',pl:1}}>有未儲存的修改</Typography>}<Button disabled={saving} onClick={()=>setOpen(false)}>關閉</Button>{data&&<>{data.canReview&&<><Button disabled={saving||(!dirty&&confirmed)} onClick={()=>save('save')}>儲存申請草稿</Button><Button disabled={saving||!!data.efTask&&['queued','claimed','submitting','submitted','submission_unknown','awaiting_manual_submit'].includes(data.efTask.state)&&!dirty&&!data.applicationReview?.stale} variant="contained" onClick={()=>save('confirm')}>{(!dirty&&({queued:'等待自動填表',claimed:'填表中',submitting:'傳送中',submitted:'已傳送',submission_unknown:'請核對傳送結果'} as Record<string,string>)[data.efTask?.state??''])||(data.approvalState==='approved'?'儲存補正並重試 EF':'確認申請內容（未送 EF）')}</Button></>}</>}</DialogActions></Dialog></>;
}
