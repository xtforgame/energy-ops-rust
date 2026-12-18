import {taipeiDay} from './share-archive.mjs';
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
 const stamped=await PDFDocument.load(await fs.readFile(out.destination));assert.equal(stamped.getPageCount(),2);
 assert.deepEqual(stamped.getPages().map(p=>[p.getWidth(),p.getHeight()]),[[400,600],[600,400]]);
 assert.equal(stamped.getTitle(),'三鎮埤');
 assert.match(path.basename(out.destination),/^\d{8}_未編號_\(京承\)三鎮埤\.pdf$/);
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

test('台東大豐合併高低壓，保留原件、順序固定、拒絕不同期與公司',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'dafeng-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const pdf=await PDFDocument.create();pdf.addPage().drawText('Dafeng - two meters');
 const bytes=Buffer.from(await pdf.save()),source=path.join(root,'source.pdf');await fs.writeFile(source,bytes);
 const docs=['台東大豐(低壓)','台東大豐(高壓)'].map((name,i)=>({bill:{...bill,stationId:108+i,issuedAt:'2026-12-16',station:{name,plantNo:i?'001':'002'},docType:'retailerSale',billingPeriodStart:'2026-11-01',billingPeriodEnd:'2026-11-30'},application:{fields:[{key:'companyName',value:'辰宇能源'}]}}));
 const job={documents:docs,source,hash:hash(bytes),originalFilename:'大豐.pdf'};
 const c={...config,root},out=await archiveFile(job,c);
 assert.equal(out.status,'archived');assert.deepEqual(await fs.readFile(out.originalDestination),bytes);
 assert.equal((await PDFDocument.load(await fs.readFile(out.destination))).getTitle(),'001 台東大豐(高壓)、002 台東大豐(低壓)');
 assert.ok(out.destination.endsWith(path.join('辰宇能源','台東大豐(高壓)、台東大豐(低壓)','2026年11月',taipeiDay()+'_001、002_(辰宇)台東大豐(高壓)、台東大豐(低壓).pdf')));
 assert.equal((await PDFDocument.load(await fs.readFile(out.destination))).getPageCount(),1);
 docs.reverse();assert.equal((await archiveFile(job,c)).status,'duplicate');
 docs[0].bill.billingPeriodStart='2026-10-01';assert.throws(()=>classifyArchive(docs,c),/mixed_pdf/);
 docs[0].bill.billingPeriodStart='2026-11-01';docs[0].application.fields[0].value='京承能源';assert.throws(()=>classifyArchive(docs,c),/mixed_pdf/);
});

test('不同公司、同一原件多電號、多案場順序、單一案場多電號',()=>{
 const d=['甲區(低壓)','甲區(高壓)','第二區'].map((name,i)=>({bill:{...bill,docType:'retailerSale',billingPeriodStart:'2026-10-01',stationId:i+1,station:{name}},application}));
 const parts=classifyArchive(d,config);assert.deepEqual(parts,classifyArchive([...d].reverse(),config));
 for(const x of d)assert.ok(parts.at(-2).includes(x.bill.station.name));
 assert.equal(classifyArchive([d[0],d[0]],config).at(-2),'甲區(低壓)');
 assert.throws(()=>classifyArchive([...d,{...d[1],bill:{...d[1].bill,reviewStatus:'pendingReview'}}],config),/awaiting_review/);
 assert.throws(()=>classifyArchive([...d,{...d[1],bill:{...d[1].bill,noticeYearMonth:'2026年12月'}}],config),/mixed_pdf/);
});

test('台電佐證清單只在所有頁面匹配後寫入，保留原件及加註',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'fee-pages-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const pdf=await PDFDocument.create();for(let n=0;n<3;n++)pdf.addPage().drawText('page '+n);
 const bytes=Buffer.from(await pdf.save()),source=path.join(root,'fee.pdf');await fs.writeFile(source,bytes);
 const job={source,hash:hash(bytes),documents:[{bill:{...bill,docType:'retailerSale'},application,supporting:true}],originalFilename:'清單.pdf'};
 const c={...config,root};
 await assert.rejects(archiveFile({...job,verifiedFeePages:[1,2]},c),/unmatched_fee_pages/);
 assert.deepEqual(await fs.readdir(root),['fee.pdf']);
 const out=await archiveFile({...job,verifiedFeePages:[1,2,3]},c);
 assert.ok(out.destination.includes('台電費用清單'));
 assert.deepEqual(await fs.readFile(out.originalDestination),bytes);
 assert.equal((await PDFDocument.load(await fs.readFile(out.destination))).getPageCount(),3);
});

test('財務歸檔採製發日、四碼、公司簡稱與設備類別，碰撞不覆蓋',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'name-test-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const pdf=await PDFDocument.create();pdf.addPage().drawText('TEST');
 const source=path.join(root,'source.pdf'),bytes=Buffer.from(await pdf.save());await fs.writeFile(source,bytes);
 const b={...bill,issuedAt:'2026-10-06',docType:'consumptionDeviceRental',station:{plantNo:'32171',name:'高雄路竹三爺二期(三型)'}};
 const job={source,hash:hash(bytes),originalFilename:'原件.pdf',documents:[{bill:b,application}]};
 const c={...config,root};
 const first=await archiveFile(job,c);
 assert.equal(path.basename(first.destination),taipeiDay()+'_3217_(京承)高雄路竹三爺二期(三型)(逆變器).pdf');
 assert.equal(path.basename(first.originalDestination),'原件.pdf');
 assert.equal(path.basename(path.dirname(first.destination)),'2026年11月_Lynn(京承辰宇)');
 assert.equal((await PDFDocument.load(await fs.readFile(first.destination))).getTitle(),'32171 高雄路竹三爺二期(三型)');
 const changed=await PDFDocument.create();changed.addPage().drawText('NEW',{x:110,y:120});
 const next=Buffer.from(await changed.save());assert.notEqual(hash(next),job.hash);await fs.writeFile(source,next);
 const second=await archiveFile({...job,hash:hash(next)},c);
 assert.notEqual(first.destination,second.destination);
 assert.equal(hash(await fs.readFile(first.destination)),first.annotatedHash);
 assert.deepEqual(await fs.readFile(second.originalDestination),next);
});
