import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import {createHash} from 'node:crypto';
import {PDFDocument,degrees} from 'pdf-lib';
import {archiveFile,classifyArchive} from './share-archive.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const bill={stationId:2,station:{name:'三鎮埤'},docType:'renewableSurplus',reviewStatus:'reviewed',billingPeriodEnd:'2026-10-30',noticeYearMonth:'115年11月'};
const application={fields:[{key:'companyName',value:'京承能源股份有限公司'}]};
const config={layout:'finance',dateField:'noticeYearMonth',yearFormat:'gregorian',taipowerFolderLabel:'Lynn(京承辰宇)',companyAliases:{'京承能源股份有限公司':'京承'},stampStation:true};
test('finance paths exactly follow supplied layout; missing labels do not guess',()=>{
 assert.deepEqual(classifyArchive([{bill,application}],config),['案場電費單據','台電電費單','2026年電費單','2026年11月_Lynn(京承辰宇)']);
 assert.deepEqual(classifyArchive([{bill:{...bill,docType:'retailerSale',noticeYearMonth:'2026年10月'},application}],config),['案場電費單據','轉供電費單','京承','三鎮埤','2026年10月']);
 assert.equal(classifyArchive([{bill,application}],{...config,taipowerFolderLabel:''}).at(-1),'2026年11月_京承');
});
test('stamped archive retains original bytes, rotation and pages; repeats and crash recovery deduplicate',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'stamp-test-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const doc=await PDFDocument.create();doc.addPage([400,600]).drawText('ORIGINAL 12345',{x:20,y:200});const rotated=doc.addPage([400,600]);rotated.setRotation(degrees(90));rotated.drawText('SECOND PAGE',{x:20,y:200});
 const bytes=Buffer.from(await doc.save()),source=path.join(dir,'123.pdf');await fs.writeFile(source,bytes);
 const job={source,hash:hash(bytes),originalFilename:'123.pdf',documents:[{bill,application}]},c={...config,root:dir};
 const out=await archiveFile(job,c);assert.equal(out.status,'archived');assert.deepEqual(await fs.readFile(out.originalDestination),bytes);assert.deepEqual(await fs.readFile(source),bytes);
 const stamped=await PDFDocument.load(await fs.readFile(out.destination));assert.equal(stamped.getPageCount(),2);assert.ok(out.destination.endsWith('三鎮埤__123.pdf'));
 assert.equal((await archiveFile(job,c)).status,'duplicate');
 const other={...job,originalFilename:'renamed.pdf'};assert.equal((await archiveFile(other,c)).destination,out.destination);
 // Annotation deleted after a prior success: original stays, annotation is regenerated.
 await fs.unlink(out.destination);assert.equal((await archiveFile(job,c)).status,'archived');
 const empty=await PDFDocument.create();empty.addPage();await fs.writeFile(out.destination,await empty.save());
 await assert.rejects(archiveFile(job,c),/annotated_copy_changed/);
});

test('notice month never falls back to billing dates; configured routing wins',()=>{
 assert.throws(()=>classifyArchive([{bill:{...bill,noticeYearMonth:null},application}],config),/notice_month/);
 assert.throws(()=>classifyArchive([{bill:{...bill,noticeYearMonth:'115年13月'},application}],config),/notice_month/);
 assert.equal(classifyArchive([{bill:{...bill,noticeYearMonth:'115 年 12 月'},application}],{...config,taipowerFolderLabel:''}).at(-1),'2026年12月_京承');
 assert.equal(classifyArchive([{bill,application}],{...config,taipowerFolderLabels:{'京承能源股份有限公司':'指定分類'}}).at(-1),'2026年11月_指定分類');
 assert.equal(classifyArchive([{bill,application}],{...config,root:'Z:\\案場電費單據'} )[0],'台電電費單');
 assert.equal(classifyArchive([{bill,application}],{...config,companyAliases:{},taipowerFolderLabel:''}).at(-1),'2026年11月_京承能源股份有限公司');
});

test('empty-open-password encrypted PDF is labeled; password-required PDF keeps original on failure',async t=>{
 const {PDFDocument:EncryptedPDF}=await import('@cantoo/pdf-lib');
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'encrypted-stamp-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 for(const password of ['', 'required-secret']){
  const pdf=await EncryptedPDF.create();pdf.addPage([400,600]).drawText('ENCRYPTED INVERTER 5035',{x:30,y:300});pdf.encrypt({ownerPassword:'owner-secret',userPassword:password});const bytes=Buffer.from(await pdf.save());const source=path.join(dir,password?'locked.pdf':'open.pdf');await fs.writeFile(source,bytes);
  const job={source,hash:hash(bytes),originalFilename:path.basename(source),documents:[{bill,application}]};const cfg={...config,root:dir};
  if(!password){const result=await archiveFile(job,cfg);assert.equal(result.status,'archived');assert.deepEqual(await fs.readFile(result.originalDestination),bytes);assert.equal((await PDFDocument.load(await fs.readFile(result.destination))).getPageCount(),1);assert.equal((await archiveFile(job,cfg)).status,'duplicate');}
  else {await assert.rejects(archiveFile(job,cfg));const original=path.join(dir,...classifyArchive(job.documents,cfg),'原始檔',path.basename(source));assert.deepEqual(await fs.readFile(original),bytes);}
  assert.deepEqual(await fs.readFile(source),bytes);
 }
});
