import {test} from 'node:test';import assert from 'node:assert/strict';
import {PDFDocument} from '../../mail-intake/node_modules/pdf-lib/cjs/index.js';
import {mergeInvoicePdf} from '../invoice-merge.generated.mjs';
test('extract selected pages in order, dedup repeats, retain source bytes',async()=>{
 const pdf=await PDFDocument.create();for(let n=1;n<=4;n++)pdf.addPage([100+n,200]);const bytes=await pdf.save(),before=Buffer.from(bytes);
 const plan={state:'matched',parts:[{attachmentId:1,pages:[2],role:'tiannengBill'},{attachmentId:1,pages:[3,4],role:'taipowerFeeList'}]};
 const result=await mergeInvoicePdf(plan,async()=>bytes);const merged=await PDFDocument.load(result);assert.deepEqual(merged.getPages().map(p=>p.getWidth()),[102,103,104]);assert.deepEqual(Buffer.from(bytes),before);
 await assert.rejects(mergeInvoicePdf({...plan,state:'ambiguous'},async()=>bytes));
 await assert.rejects(mergeInvoicePdf({...plan,parts:[plan.parts[0],{...plan.parts[1],pages:[5]}]},async()=>bytes));
});


test('one main and three independent lists are complete and reproducible',async()=>{
 const files=new Map();
 for(let id=1;id<=4;id++){const doc=await PDFDocument.create();doc.addPage([100+id,200]);files.set(id,await doc.save());}
 const parts=[1,2,3,4].map(attachmentId=>({attachmentId,pages:[1],role:attachmentId===1?'tiannengBill':'taipowerFeeList'}));
 const p={state:'matched',parts,members:parts.slice(1).map(f=>({state:'matched',parts:[parts[0],f]}))};
 const run=plan=>mergeInvoicePdf(plan,id=>files.get(id));
 const bytes=await run(p);
 assert.deepEqual((await PDFDocument.load(bytes)).getPages().map(page=>page.getWidth()),[101,102,103,104]);
 assert.deepEqual(bytes,await run(p));
 await assert.rejects(run({...p,parts:parts.slice(0,3)}),/incomplete_invoice_group/);
 await assert.rejects(run({...p,parts:[...parts,parts[1]]}),/duplicate_page/);
});
