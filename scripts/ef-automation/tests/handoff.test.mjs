import test from 'node:test';
import assert from 'node:assert/strict';
import {parseCsv,readApplication,buildPlan} from '../handoff.mjs';
const csv=rows=>'\ufeff欄位鍵,欄位名稱,值,狀態,資料來源\r\n'+rows.map(r=>[r[0],r[0],r[1],'已取得（草稿）','test'].map(x=>'"'+x.replaceAll('"','""')+'"').join(',')).join('\r\n');
test('CSV retains leading zeros, Chinese, commas, quoted newlines, guarded negative amount',()=>{
 const a=readApplication(csv([['applicationType','invoice'],['companyCode','002'],['summary','中文,說明\n第二行"引號"'],['amount',"'-132"],['attachments','[]'],['paymentLineItems','[]']]));
 assert.equal(a.fields.companyCode,'002');assert.equal(a.fields.summary,'中文,說明\n第二行"引號"');assert.equal(a.fields.amount,'-132');
});
test('reject malformed CSV, repeated keys and unknown form type',()=>{
 assert.throws(()=>parseCsv('"broken'),/CSV/);
 assert.throws(()=>readApplication(csv([['amount','1'],['amount','2']])),/重複/);
 assert.throws(()=>buildPlan(readApplication(csv([['applicationType','unknown']]))),/類型/);
});
test('invoice fields map to observed controls; payment unknowns block rather than guess',()=>{
 const i=buildPlan(readApplication(csv([['applicationType','invoice'],['companyCode','002'],['summary','說明'],['amount','16874'],['counterpartyName','台電'],['attachments','[]']])));
 assert.ok(i.operations.some(o=>o.key==='amount'&&o.selector.endsWith('odmfa012010_txt')));
 const p=buildPlan(readApplication(csv([['applicationType','payment'],['summary','付款摘要'],['amount','132'],['paymentLineItems',JSON.stringify([{description:'租費',amount:'132',currency:'TWD'}])],['attachments','[]']])));
 assert.ok(p.unmapped.some(x=>x.key==='summary'));assert.equal(p.lines.length,1);assert.equal(p.canRunLive,false);
});


test('attachments require matching hash and cannot escape task directory',async()=>{
 const fs=await import('node:fs/promises'),os=await import('node:os'),path=await import('node:path');
 const {createHash}=await import('node:crypto');const {checkAttachments}=await import('../handoff.mjs');
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ef-attachment-'));
 try{await fs.writeFile(path.join(dir,'a.pdf'),'PDF');const hash=createHash('sha256').update('PDF').digest('hex');
 const plan={attachments:[{id:1}]};const manifest={files:[{id:1,path:'a.pdf',sha256:hash}]};
 assert.equal((await checkAttachments(plan,manifest,dir))[0].status,'verified');
 await fs.writeFile(path.join(dir,'a.pdf'),'changed');assert.equal((await checkAttachments(plan,manifest,dir))[0].status,'invalid');
 assert.equal((await checkAttachments(plan,{files:[]},dir))[0].status,'missing_manifest');
 manifest.files[0].path='../outside.pdf';assert.equal((await checkAttachments(plan,manifest,dir))[0].status,'invalid');
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});


test('rental exporter feeds payment plan with formula, recipient, cycle and scheduled-payment choice',async()=>{
 const {rentalCsv}=await import('../rental-csv.generated.mjs');
 const text=rentalCsv({grossRent:'12982',payee:'力寶股份有限公司',periodStart:'2026-10-01',periodEnd:'2026-10-31',formulaSummary:'收入 × 8%',lines:[],application:{sourceRevision:'source-v1',fields:{companyCode:'002',summary:'支付租金',contractOption:'一般付款 > 有合約／簽呈',paymentDate:'2026-11-20',paymentMethod:'匯款（請附存摺影本）',voucherStatus:'無，發票後補'}}});
 const a=readApplication(text),p=buildPlan(a);
 assert.equal(a.fields.amount,'12982');assert.equal(a.fields.counterpartyName,'力寶股份有限公司');assert.equal(a.fields.periodStart,'2026-10-01');assert.equal(a.fields.sourceRevision,'source-v1');
 assert.equal(p.accountRole,'payment-account');assert.equal(p.lines[0].amount,'12982');
 assert.ok(p.operations.some(o=>o.key==='contractOption'&&o.selector.endsWith('010_ctrolRadio0')));
 assert.ok(p.operations.some(o=>o.key==='paymentTerms'&&o.selector.endsWith('022_ctrolRadio1')));
 assert.ok(p.unmapped.some(o=>o.key==='paymentDate'));assert.equal(p.canRunLive,false);
});
