import {rentalLabels} from './rentalFormFields';
import {rentCalculationDescription} from './rentPreviewFields';
// Same saved case and calculated fields used by the rental preview. No second calculation.
export function rentalCsv(r:any):string {
 const a=r.application??{};
 const components:any[]=r.components?.length?r.components:[r];
 const description=r.combinedPaymentLine?rentCalculationDescription(r):components.map(c=>`${components.length>1?`${c.payee}：`:''}${rentCalculationDescription(c)}`).join('\n');
 const fields:Record<string,unknown>={...a.fields,amount:r.grossRent??null,subtotal:r.grossRent??null,payee:r.payee??null,currency:'TWD',expenseDescription:description,paymentDeadline:components.map(c=>c.paymentDeadline).filter(Boolean).join('；')||null};
 const refs=new Map<number,any>();
 const add=(id:number,role:string,name?:string)=>{if(!Number.isSafeInteger(id)||id<1)return;const old=refs.get(id);refs.set(id,{id,originalFilename:old?.originalFilename??name??null,roles:[...new Set([...(old?.roles??[]),role])]});};
 for(const f of r.sourceAttachments??[])add(f.id,'source',f.originalFilename);
 for(const l of r.lines??[])add(l.attachmentId,'source');
 for(const id of r.leaseEvidence?.attachmentIds??[])add(id,'lease');
 for(const id of a.voucherAttachmentIds??[])add(id,'voucher');
 const rows=Object.entries(rentalLabels).map(([k,label])=>[k,label,fields[k]??'',fields[k]==null?'待確認':'已取得（草稿）','platform.rentPayment']);
 const extra:Record<string,unknown>={schemaVersion:1,applicationType:'payment',applicationKind:'rent',stationId:r.stationId,ruleId:r.ruleId,periodStart:r.periodStart,periodEnd:r.periodEnd,sourceRevision:a.sourceRevision,draftRevision:a.draftRevision,state:a.state,stale:a.stale??false,counterpartyName:fields.payee,paymentTerms:'請安排於指定時間付款',attachments:[...refs.values()],paymentLineItems:(r.combinedPaymentLine?[r]:components).filter(c=>c.grossRent!=null).map(c=>({description:(components.length>1?String(c.payee)+'｜':'')+(c.application?.fields?.summary||fields.summary||''),currency:'TWD',amount:String(c.grossRent)})),pending:[...(r.issues??[]),...(r.requirements??[]),...(a.missingFields??[])].map(message=>({message})),attachmentRequirements:r.agencyProject?['全案地主租金計算表','ERP 發票']:['租金計算表','合約租金頁面','佐證電費單','發票或收據（依案件）']};
 for(const [k,v] of Object.entries(extra))rows.push([k,k==='applicationKind'?'申請用途':k,typeof v==='object'?JSON.stringify(v):v??'','草稿，未送出','platform.rentPayment']);
 const cell=(v:unknown)=>{let s=String(v??'');if(/^[\s]*[=+@-]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"';};
 return '\ufeff欄位鍵,欄位名稱,值,狀態,資料來源\r\n'+rows.map(row=>row.map(cell).join(',')).join('\r\n')+'\r\n';
}
