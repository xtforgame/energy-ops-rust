import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';

export function parseCsv(text){
 text=text.replace(/^\ufeff/,'');const rows=[];let row=[],cell='',quoted=false,closed=false;
 for(let i=0;i<text.length;i++){
  const c=text[i];
  if(quoted){if(c==='"'){if(text[i+1]==='"'){cell+='"';i++;}else{quoted=false;closed=true;}}else cell+=c;continue;}
  if(c==='"'){if(cell||closed)throw Error('CSV 引號格式錯誤');quoted=true;}
  else if(c===','){row.push(cell);cell='';closed=false;}
  else if(c==='\r'||c==='\n'){if(c==='\r'&&text[i+1]==='\n')i++;row.push(cell);rows.push(row);row=[];cell='';closed=false;}
  else {if(closed)throw Error('CSV 引號後有多餘字元');cell+=c;}
 }
 if(quoted)throw Error('CSV 引號未結束');if(cell||closed||row.length){row.push(cell);rows.push(row);}return rows;
}
export function readApplication(csv){
 const rows=parseCsv(csv);if(rows.shift()?.join(',')!=='欄位鍵,欄位名稱,值,狀態,資料來源')throw Error('不是平台申請 CSV 格式');
 const fields={},labels={},sources={};
 for(const r of rows){if(r.length!==5)throw Error('CSV 欄數不符');const [key,label,raw,status,source]=r;if(Object.hasOwn(fields,key))throw Error('重複欄位鍵 '+key);
  // Platform adds one apostrophe for Excel formula protection. Remove exactly that guard.
  fields[key]=/^'[\s]*[=+\-@]/.test(raw)?raw.slice(1):raw;labels[key]=label;sources[key]={status,source};
 }
 const structured={};for(const key of ['attachments','pending','paymentLineItems','lineItems','reconciliation']){
  if(fields[key]){try{structured[key]=JSON.parse(fields[key]);}catch{throw Error('CSV JSON 格式錯誤：'+key);}}
 }
 for(const key of ['attachments','pending','paymentLineItems','lineItems'])if(structured[key]!=null&&!Array.isArray(structured[key]))throw Error('CSV 清單格式錯誤：'+key);
 return {fields,labels,sources,...structured,csvSha256:createHash('sha256').update(csv).digest('hex')};
}
const prefix='#MasterPage_MasterPageContent_';
const common={companyCode:'003',applicationDate:'004',department:'005',applicant:'006'};
const invoice={counterpartyName:'008',amount:'010',summary:'011',expectedReceiptDate:'012',counterpartyTaxId:'020'};
const radios={
 contractOption:['010',{'有合約/簽呈':0,'有合約／簽呈':0,'有合約':0,'一般付款 > 有合約/簽呈':0,'一般付款 > 有合約／簽呈':0,'一般付款／有合約簽呈':0,'一般付款 > 有合約簽呈':0,'無合約':1,'沒有':1,'有':0}],
 paymentMethod:['020',{'現金':0,'匯款':1,'匯款(請附存摺影本)':1,'匯款（請附存摺影本）':1,'支票':2,'自動扣款':3,'預支報銷':4}],
 paymentTerms:['022',{'依公司正常請款規定':0,'請安排於指定時間付款':1}],
};
export function buildPlan(a){
 const type=a.fields.applicationType;if(!['invoice','payment'].includes(type))throw Error('申請類型尚未確認');
 const operations=[],unmapped=[];const ids={...common,...(type==='invoice'?invoice:{})};
 for(const [key,suffix] of Object.entries(ids))if(a.fields[key])operations.push({key,label:a.labels[key],value:a.fields[key],kind:'text',selector:prefix+(type==='invoice'?'odmfa012':'odmfa002a')+suffix+'_txt'});
 if(type==='payment')for(const [key,[suffix,values]] of Object.entries(radios)){
  const value=a.fields[key];if(!value)continue;
  if(Object.hasOwn(values,value))operations.push({key,label:a.labels[key],value,kind:'radio',selector:prefix+'odmfa002a'+suffix+'_ctrolRadio'+values[value]});
  else unmapped.push({key,value,reason:'選項文字尚未建立精確對照'});
 }
 if(type==='payment'&&a.fields.voucherStatus){const v=a.fields.voucherStatus;const index=/^無[，,、]?\s*(後補|候補|發票後補)$/.test(v)?0:/^有[，,、]/.test(v)?1:null;
  if(index!==null)operations.push({key:'voucherStatus',value:v,kind:'radio',selector:prefix+'odmfa002a027_ctrolRadio'+index});
  // Choosing "有" is not enough: its accompanying text control is still unidentified.
  if(index!==0)unmapped.push({key:'voucherStatus',value:v,reason:'憑證補充文字定位待確認'});
 }
 if(type==='invoice')operations.push({key:'invoiceAction',value:'開立發票',kind:'radio',selector:prefix+'odmfa012007_ctrolRadio0'});
 const used=new Set(operations.map(x=>x.key));
 const required=type==='invoice'?['companyCode','applicationDate','department','applicant','counterpartyName','amount','summary','expectedReceiptDate']:['companyCode','applicationDate','department','applicant','summary','counterpartyName','amount','contractOption','paymentMethod','paymentTerms','voucherStatus'];
 for(const key of required)if(a.fields[key]&&!used.has(key)&&!unmapped.some(x=>x.key===key))unmapped.push({key,value:a.fields[key],reason:'採集資料尚未確認此欄位定位'});
 if(a.fields.applicationKind==='rent')required.push('expenseDescription','paymentDate');
 const missing=required.filter(k=>!a.fields[k]);
 for(const key of ['expenseDescription','paymentDate'])if(a.fields.applicationKind==='rent'&&a.fields[key])unmapped.push({key,value:a.fields[key],reason:'採集資料尚未確認此欄位定位'});
 if(a.fields.applicationKind==='rent')operations.push({key:'expenseType',value:'一般付款',kind:'radio',selector:prefix+'odmfa002a030_ctrolRadio0'});
 const lines=a.paymentLineItems??[];
 const invalid=[];for(const [i,l] of lines.entries())if(!l.description||!/^\d+(\.\d+)?$/.test(String(l.amount))||!['TWD','USD','EUR'].includes(l.currency??'TWD'))invalid.push('費用分項 '+(i+1)+' 格式不符');
 return {version:1,type,accountRole:type==='invoice'?'invoice-account':'payment-account',formPath:type==='invoice'?'/efnet/src/FRM/ODMSS002/ODMSS002.aspx':'/efnet/src/FRM/ODMSS001/ODMSS001.aspx',csvSha256:a.csvSha256,fields:a.fields,labels:a.labels,operations,unmapped,missing,invalid,lines,attachments:a.attachments??[],pending:a.pending??[],canRunLive:false,limitations:['尚未驗證真實 EF 控制項、選人／廠商查詢、附件入口與明細新增回傳','CSV 本身不證明平台審核已通過或版本仍有效；正式任務須回平台確認']};
}
export async function checkAttachments(plan,manifest,root){
 const result=[];const base=await fs.realpath(root);
 for(const attachment of plan.attachments){
  const record=manifest.files?.find(f=>String(f.id)===String(attachment.id));
  if(!record){result.push({id:attachment.id,status:'missing_manifest'});continue;}
  try{
   const file=await fs.realpath(path.resolve(base,record.path));const rel=path.relative(base,file);
   if(rel==='..'||rel.startsWith('..'+path.sep)||path.isAbsolute(rel))throw Error('path_escape');
   const bytes=await fs.readFile(file);const hash=createHash('sha256').update(bytes).digest('hex');
   if(hash!==record.sha256||!bytes.length)throw Error('content_mismatch');
   result.push({id:attachment.id,path:file,sha256:hash,bytes:bytes.length,status:'verified'});
  }catch(e){result.push({id:attachment.id,status:'invalid',reason:e.code||e.message});}
 }
 return result;
}
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function reportHtml(plan,checks=[]){return `<!doctype html><meta charset="utf-8"><title>EF 資料對照驗證</title><style>body{font:16px sans-serif;margin:30px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ccc;padding:8px;white-space:pre-wrap}.warn{background:#fff2cc}</style><h1>${plan.type==='invoice'?'開立發票':'付款'}：CSV → EF 欄位對照</h1><p>本地資料驗證，不代表真實 EF 已可填寫。未儲存、未送出。</p><table><tr><th>平台欄位</th><th>工具讀取值</th><th>EF 定位</th></tr>${Object.entries(plan.fields).filter(([k])=>!['attachments','pending','lineItems','paymentLineItems','reconciliation'].includes(k)).map(([k,v])=>{const o=plan.operations.find(x=>x.key===k);return `<tr class="${o?'':'warn'}"><td>${esc(plan.labels[k]||k)} (${esc(k)})</td><td>${esc(v)}</td><td>${esc(o?.selector??(plan.unmapped.find(x=>x.key===k)?.reason||'保留資料／未設定填寫目標'))}</td></tr>`;}).join('')}</table><h2>費用分項</h2><pre>${esc(JSON.stringify(plan.lines,null,2))}</pre><h2>附件檢查</h2><pre>${esc(JSON.stringify(checks,null,2))}</pre><h2>尚缺欄位與限制</h2><pre>${esc(JSON.stringify({missing:plan.missing,unmapped:plan.unmapped,invalid:plan.invalid,limitations:plan.limitations},null,2))}</pre>`;}
