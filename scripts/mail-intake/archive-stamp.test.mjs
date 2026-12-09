import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import {createHash} from 'node:crypto';
import {PDFDocument,degrees} from 'pdf-lib';
import {archiveFile,classifyArchive} from './share-archive.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const bill={stationId:2,station:{name:'三鎮埤'},docType:'renewableSurplus',reviewStatus:'reviewed',billingPeriodEnd:'2026-11-30'};
const application={fields:[{key:'companyName',value:'京承能源股份有限公司'}]};
const config={layout:'finance',dateField:'billingPeriodEnd',yearFormat:'gregorian',taipowerFolderLabel:'Lynn(京承辰宇)',companyAliases:{'京承能源股份有限公司':'京承'},stampStation:true};
test('finance paths exactly follow supplied layout; missing labels do not guess',()=>{
 assert.deepEqual(classifyArchive([{bill,application}],config),['案場電費單據','台電電費單','2026年電費單','2026年11月_Lynn(京承辰宇)']);
 assert.deepEqual(classifyArchive([{bill:{...bill,docType:'retailerSale',billingPeriodEnd:'2026-10-31'},application}],config),['案場電費單據','轉供電費單','京承','三鎮埤','2026年10月']);
 assert.throws(()=>classifyArchive([{bill,application}],{...config,taipowerFolderLabel:''}),/missing/);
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
