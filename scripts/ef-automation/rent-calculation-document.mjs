import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
const escape=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function calculationHtml(task,fields,kind='calculation'){
 const r=task.payload?.rental;
 if(task.payload?.kind!=='rent'||r?.application?.state!=='dataConfirmed'||r.application.stale)throw Error('rent_not_approved');
 if(r.grossRent==null||String(r.grossRent)!==fields.amount)throw Error('rent_document_amount_mismatch');
 const historical=r.historicalPayment?.recorded;
 const title=historical?(kind==='notice'?'租金付款通知（歷史核對）':'租金計算表（歷史核對）'):kind==='notice'?'租金付款通知（待承辦確認）':'租金計算表';
 const owners=r.agencyProject?'<h2>全案地主租金明細 · '+escape(r.agencyProject)+'</h2><table><thead><tr><th>地號／持分</th><th>土地所有權人</th><th>實際收款人</th><th>公頃</th><th>核定年租</th><th>本期差額</th><th>前期差額</th><th>租金（元）</th></tr></thead><tbody>'+r.ownerDetails.map(o=>'<tr>'+[o.parcel,o.owner,o.payee,o.area,o.approvedRent??"依面積",o.adjustment??0,o.priorAdjustment??0,o.amount].map(x=>'<td>'+escape(x)+'</td>').join('')+'</tr>').join('')+'</tbody></table><p>全案租金 '+escape(r.baseRent)+' 元，營業稅 5% 共 '+escape(r.tax)+' 元，含稅 '+escape(r.grossRent)+' 元。</p>':'';
 const components=(r.components||[]).map(c=>'<tr><td>'+escape(r.combinedPaymentLine?c.stationName:c.payee)+'</td><td>'+escape(r.paymentGroup?.calculation==='fixedGroupOnce'?'併入整組，不另付':c.grossRent)+'</td><td>'+escape(c.formulaSummary||c.ruleSource||'詳見上方費用說明')+'</td></tr>').join('');
 const details=(r.monthlyBreakdown??[]).map(m=>'<p>'+escape([m.month,m.meter,m.income,'×',m.percent,'% =',m.raw,'→',m.base].join(' '))+'</p>').join('');
 const totals=(r.monthlyTotals??[]).map(m=>'<p>'+escape(m.month)+' 小計 '+escape(m.base)+(m.tax==null?'':' 稅額 '+escape(m.tax))+'</p>').join('');
 const subtitle=historical?'歷史已付款，僅供核對，請勿再次請款。原付款單號 '+escape(r.historicalPayment.applicationNumber)+'，付款日 '+escape(r.historicalPayment.paymentDate):'平台已確認資料快照；任務 '+escape(task.id)+'。本文件為核定資料快照；EF 送出及主管審核結果請查看平台。';
 const rows=[['案場',r.stationName],['付款對象',fields.counterpartyName||fields.payee],['計算期間',`${r.periodStart||''} ～ ${r.periodEnd||''}`],['租金總額',`${fields.currency} ${fields.amount}`],['計算方式',fields.expenseDescription],['指定付款日期',fields.paymentDate],['合約付款期限',fields.paymentDeadline],['規則來源',r.ruleSource],['規則版本',r.ruleVersion],['來源版本',r.application.sourceRevision],['審核版本',r.application.draftRevision]];
 return `<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><title>${title}</title><style>body{font:13px/1.45 "Microsoft JhengHei",sans-serif;color:#222}table{border-collapse:collapse;width:100%;margin:16px 0}th,td{border:1px solid #bbb;padding:6px;text-align:left;white-space:pre-wrap;overflow-wrap:anywhere}h1{font-size:24px}tr{break-inside:avoid}h2,thead{break-after:avoid}table:first-of-type th{width:112px}h1{margin:4px 0}h2{font-size:17px}</style><h1>${title}</h1><p>${subtitle}</p><table>${rows.map(([k,v])=>`<tr><th>${escape(k)}</th><td>${escape(v)}</td></tr>`).join('')}</table><p>${escape(r.formulaSummary)}</p>${details}${totals}${components?`<h2>${r.combinedPaymentLine?"各案試算（整組僅付上方總額一次）":"各付款對象金額"}</h2><table><tr><th>${r.combinedPaymentLine?'案場':'收款對象'}</th><th>${r.combinedPaymentLine?'個案試算':'應付金額'}</th><th>公式／來源</th></tr>${components}</table>`:""}${owners||`<h2>計算來源明細</h2><table><tr><th>來源</th><th>期間</th><th>收入</th><th>度數</th><th>附件／頁碼</th></tr>${(r.lines||[]).map(l=>`<tr><td>${escape(({transfer:'轉供',taipower:'台電'})[l.source]??l.source)}</td><td>${escape(l.start)} ～ ${escape(l.end)}</td><td>${escape(l.income)}</td><td>${escape(l.kwh)}</td><td>${escape(l.attachmentId)}／${escape(l.page)}</td></tr>`).join('')}</table>`}<p>本表使用平台已核定金額，不重新計算，也不替代租約或原始電費單。</p></html>`;
}
export async function generateCalculationDocument(chromium,task,fields,folder,kind='calculation'){
 const html=calculationHtml(task,fields,kind);
 const browser=await chromium.launch({channel:'msedge',headless:true});
 let bytes;
 try{const context=await browser.newContext();await context.route('**/*',r=>r.abort());const page=await context.newPage();await page.setContent(html);bytes=await page.pdf({format:'A4',printBackground:true,margin:{top:'15mm',bottom:'15mm',left:'15mm',right:'15mm'}});}finally{await browser.close();}
 if(!bytes.subarray(0,5).equals(Buffer.from('%PDF-')))throw Error('invalid_calculation_pdf');
 await fs.mkdir(folder,{recursive:true});
 const name=`${kind==="notice"?"租金付款通知":"租金計算表"}-任務${task.id}.pdf`,file=path.join(folder,name);await fs.writeFile(file,bytes);
 return {path:file,name,hash:createHash('sha256').update(bytes).digest('hex'),size:bytes.length,role:kind};
}
