import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
const escape=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function calculationHtml(task,fields){
 const r=task.payload?.rental;
 if(task.payload?.kind!=='rent'||r?.application?.state!=='dataConfirmed'||r.application.stale)throw Error('rent_not_approved');
 if(r.grossRent==null||String(r.grossRent)!==fields.amount)throw Error('rent_document_amount_mismatch');
 const rows=[['案場',r.stationName],['付款對象',fields.counterpartyName||fields.payee],['計算期間',`${r.periodStart||''} ～ ${r.periodEnd||''}`],['租金總額',`${fields.currency} ${fields.amount}`],['計算方式',fields.expenseDescription],['指定付款日期',fields.paymentDate],['合約付款期限',fields.paymentDeadline],['規則來源',r.ruleSource],['規則版本',r.ruleVersion],['來源版本',r.application.sourceRevision],['審核版本',r.application.draftRevision]];
 return `<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><title>租金計算表</title><style>body{font:14px/1.6 "Microsoft JhengHei",sans-serif;color:#222}table{border-collapse:collapse;width:100%;margin:16px 0}th,td{border:1px solid #bbb;padding:8px;text-align:left;white-space:pre-wrap;overflow-wrap:anywhere}h1{font-size:24px}tr{break-inside:avoid}</style><h1>租金計算表</h1><p>平台已確認資料快照；任務 ${escape(task.id)}。未在 EasyFlow 儲存或送出。</p><table>${rows.map(([k,v])=>`<tr><th>${escape(k)}</th><td>${escape(v)}</td></tr>`).join('')}</table><h2>計算來源明細</h2><table><tr><th>來源</th><th>期間</th><th>收入</th><th>度數</th><th>附件／頁碼</th></tr>${(r.lines||[]).map(l=>`<tr><td>${escape(l.source)}</td><td>${escape(l.start)} ～ ${escape(l.end)}</td><td>${escape(l.income)}</td><td>${escape(l.kwh)}</td><td>${escape(l.attachmentId)}／${escape(l.page)}</td></tr>`).join('')}</table><p>本表使用平台已核定金額，不重新計算，也不替代租約或原始電費單。</p></html>`;
}
export async function generateCalculationDocument(chromium,task,fields,folder){
 const html=calculationHtml(task,fields);
 const browser=await chromium.launch({channel:'msedge',headless:true});
 let bytes;
 try{const context=await browser.newContext();await context.route('**/*',r=>r.abort());const page=await context.newPage();await page.setContent(html);bytes=await page.pdf({format:'A4',printBackground:true,margin:{top:'15mm',bottom:'15mm',left:'15mm',right:'15mm'}});}finally{await browser.close();}
 if(!bytes.subarray(0,5).equals(Buffer.from('%PDF-')))throw Error('invalid_calculation_pdf');
 await fs.mkdir(folder,{recursive:true});
 const name=`租金計算表-任務${task.id}.pdf`,file=path.join(folder,name);await fs.writeFile(file,bytes);
 return {path:file,name,hash:createHash('sha256').update(bytes).digest('hex'),size:bytes.length,role:'calculation'};
}
