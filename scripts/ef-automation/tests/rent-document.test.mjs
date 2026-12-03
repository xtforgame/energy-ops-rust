import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import {createHash} from 'node:crypto';
import {chromium} from '../../../../ef-field-collector/node_modules/playwright-core/index.mjs';
import {calculationHtml,generateCalculationDocument} from '../rent-calculation-document.mjs';
const task={id:8,payload:{kind:'rent',rental:{grossRent:'12982',stationName:'台南麻豆金聯',periodStart:'2026-10-01',periodEnd:'2026-10-31',application:{state:'dataConfirmed',sourceRevision:'source',draftRevision:'approved'},lines:[{source:'taipower',income:'100000',kwh:'2000',attachmentId:1,page:1}]}}};
const fields={amount:'12982',currency:'TWD',payee:'地主',expenseDescription:'含稅收入 × 8%',paymentDate:'2026-12-10'};
test('calculation document uses approved frozen amount, escapes source and refuses mismatch/stale',()=>{
 const html=calculationHtml(task,fields);assert.ok(html.includes('TWD 12982'));assert.ok(html.includes('含稅收入 × 8%'));assert.ok(html.includes('100000'));
 assert.ok(!calculationHtml(task,{...fields,payee:'<script>bad()</script>'}).includes('<script>'));
 assert.throws(()=>calculationHtml(task,{...fields,amount:'13000'}),/mismatch/);
 assert.throws(()=>calculationHtml({...task,payload:{...task.payload,rental:{...task.payload.rental,application:{state:'dataConfirmed',stale:true}}}},fields),/approved/);
});
test('local Edge produces nonempty attachable PDF with a matching hash',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'rent-document-'));
 try{const file=await generateCalculationDocument(chromium,task,fields,dir);const bytes=await fs.readFile(file.path);assert.equal(bytes.subarray(0,5).toString(),'%PDF-');assert.ok(file.size>1000);assert.equal(createHash('sha256').update(bytes).digest('hex'),file.hash);}finally{await fs.rm(dir,{recursive:true,force:true});}
});
test('group document lists each approved payee amount and notification shares the frozen total',()=>{
 const grouped=structuredClone(task);grouped.payload.rental.components=[{payee:'甲',grossRent:'6000'},{payee:'乙',grossRent:'6982'}];
 const html=calculationHtml(grouped,fields);assert.ok(html.includes('6000'));assert.ok(html.includes('6982'));
 const notice=calculationHtml(grouped,fields,'notice');assert.ok(notice.includes('租金付款通知'));assert.ok(notice.includes('TWD 12982'));assert.ok(notice.includes('2026-12-10'));
});
