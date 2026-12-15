// node reconcile-school-rent.mjs SNAPSHOT PDF_DIRECTORY OUTPUT
// 僅產生供 import-rent-package.mjs 預檢的增量資料，不連線或寫入資料庫。
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {planEntry} from './import-rent-package.mjs';

const [snapshot,dir,out]=process.argv.slice(2);
if(!out)throw Error('需要 12/14 案場快照、原件目錄、輸出檔名');
const terms=JSON.parse(fs.readFileSync(new URL('./school-terms-20261215.json',import.meta.url),'utf8'));
const sites=JSON.parse(fs.readFileSync(snapshot,'utf8').replace(/^\uFEFF/,''));
const stations=sites.map(s=>({...s,customerNumber:s.meter}));
const files=fs.readdirSync(dir).filter(f=>/^(?:[5-9]|1[012])(?:\.|-\d).*\.pdf$/i.test(f));
const hashes=new Set(files.map(f=>createHash('sha256').update(fs.readFileSync(path.join(dir,f))).digest('hex')));
const items=[];
for(const t of terms){
 const code=t.project;
 assert(hashes.has(t.pdfSha256),code+' 原件不符');
 const hits=sites.flatMap(s=>s.rules.filter(r=>r.rule.sourceProjectCode===code).map(r=>[s,r]));
 assert.equal(hits.length,1,code);
 const [s,r]=hits[0], a=r.rule;
 assert.equal(s.company,t.id===12?'辰宇能源':t.company);
 assert.equal(a.sourceKey,'asset-rent:'+code);
 assert.equal(a.calculationType,'annualReference');
 assert.equal(a.basis,'gross');
 assert.equal(Number(a.cycleMonths),12);
 assert.equal(Number(a.annualRent),t.annualBase);
 assert.equal(Number(a.percent),t.referenceRatePercent);
 assert.equal(a.status,'pending');
 assert(!a.schoolAgreement && !a.tierSchedule && !a.annualAdjustmentMethod && a.tolerancePercent==null);
 assert.equal(a.paymentDeadline??'',t.id===12?'計算週期：台電核發12期電費單':'');
 const before=JSON.parse(JSON.stringify(a,(k,v)=>['stationId','leaseEvidence'].includes(k)?undefined:v));
 const after={...before,schoolAgreement:t};
 if(t.id!==9){
   after.paymentDeadline=[a.paymentDeadline,t.due].filter(Boolean).join('，');
   after.paymentDeadlineSource='租約核對 '+t.id+' 第 '+t.pages+' 頁';
 }
 if(t.tierSchedule){
   assert(a.validFrom==null && a.validTo==null);
   Object.assign(after,{validFrom:t.validFrom,validTo:t.validTo,tierSchedule:t.tierSchedule,
     annualAdjustmentMethod:t.tierSchedule,tolerancePercent:5,
     sourceMissing:a.sourceMissing.filter(k=>!['annualAdjustmentMethod','tolerancePercent'].includes(k))});
 }
 if(t.invoiceEvidence){
   const inv=t.invoiceEvidence;
   assert(hashes.has(inv.sha256));
   assert.equal(inv.net+inv.tax,inv.gross);
   assert.equal(a.payee,'登發國小');
   after.payee=inv.payee;
   // 學校原表的 N/A 不代表長鑫每期都免外加稅，歷史發票僅佐證第 11 期。
   after.taxSourceValue=null;
 }
 const entry={updateOnly:true,requireUnchanged:['sourceProjectCode','percent','annualRent','basis','cycleMonths','calculationType','status'],
   canonicalName:s.name,projectCode:code,customerNumber:s.meter,before,after};
 const plan=planEntry(entry,stations,s.rules);
 assert.equal(plan.action,'update');
 assert.equal(planEntry(entry,stations,[{...r,rule:plan.after}]).action,'unchanged');
 items.push(entry);
}
assert.equal(new Set(items.map(e=>e.customerNumber)).size,8);
fs.writeFileSync(out,JSON.stringify({schema:'energy-rent-portable-v1',items},null,2),{flag:'wx'});
console.log({stations:sites.length,updates:items.length});
