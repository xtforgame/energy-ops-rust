import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {archiveFile,archiveBatch,classifyArchive,runArchiveWorker} from './share-archive.mjs';

const hash=b=>createHash('sha256').update(b).digest('hex');
const config={enabled:true,dateField:'billingPeriodEnd',yearFormat:'gregorian',retryMinutes:30,timeoutMs:5000};
const bill={id:1,stationId:2,station:{name:'麻豆'},docType:'renewableSurplus',reviewStatus:'reviewed',billingPeriodEnd:'2026-10-31'};
const app={fields:[{key:'companyName',value:'京承能源'}]};
async function setup(t){const dir=await fs.mkdtemp(path.join(os.tmpdir(),'eo-archive-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));const root=path.join(dir,'公槽');await fs.mkdir(root);const source=path.join(dir,'原電號.pdf');const bytes=Buffer.from('%PDF-1.4\noriginal');await fs.writeFile(source,bytes);return {dir,root,source,bytes,job:{source,hash:hash(bytes),originalFilename:'原電號.pdf',documents:[{bill,application:app}]}};}
test('classification uses reviewed canonical fields, configurable date and calendar, not download date',()=>{
 assert.deepEqual(classifyArchive([{bill,application:app}],config),['台電電費單','2026','10','京承能源']);
 assert.deepEqual(classifyArchive([{bill:{...bill,docType:'retailerSale'},application:app}],{...config,yearFormat:'roc'}),['轉供電費單','京承能源','麻豆','115','10']);
 assert.throws(()=>classifyArchive([{bill,application:app}],{...config,dateField:''}),/dateField/);
 assert.throws(()=>classifyArchive([{bill:{...bill,reviewStatus:'pendingReview'},application:app}],config),/review/);
 assert.throws(()=>classifyArchive([{bill,application:{fields:[]}}],config),/companyName/);
 assert.throws(()=>classifyArchive([{bill:{...bill,billingPeriodEnd:'2026-02-30'},application:app}],config),/date/);
 assert.throws(()=>classifyArchive([{bill,application:app},{bill:{...bill,stationId:3},application:app}],config),/mixed/);
});
test('copies both layouts, preserves filename and source; repeated and renamed identical files deduplicate',async t=>{
 const x=await setup(t),c={...config,root:x.root};
 const a=await archiveFile(x.job,c);assert.equal(a.status,'archived');assert.equal(a.destination,path.join(x.root,'台電電費單','2026','10','京承能源','原電號.pdf'));
 assert.deepEqual(await fs.readFile(x.source),x.bytes);
 assert.equal((await archiveFile(x.job,c)).status,'duplicate');
 const b=await archiveFile({...x.job,originalFilename:'轉寄.pdf'},c);assert.equal(b.status,'duplicate');assert.equal(b.destination,a.destination);
 const r=await archiveFile({...x.job,documents:[{bill:{...bill,docType:'retailerSale'},application:app}]},c);assert.match(r.destination,/轉供電費單/);
});
test('same name different bytes keeps both names in conflict folder without overwriting',async t=>{
 const x=await setup(t),c={...config,root:x.root};const first=await archiveFile(x.job,c);
 const bytes=Buffer.from('%PDF-new');await fs.writeFile(x.source,bytes);
 const second=await archiveFile({...x.job,hash:hash(bytes)},c);
 assert.equal(second.status,'archived_conflict');assert.equal(path.basename(second.destination),'原電號.pdf');assert.match(second.destination,/_同名不同內容/);
 assert.deepEqual(await fs.readFile(first.destination),x.bytes);assert.deepEqual(await fs.readFile(second.destination),bytes);
});
test('offline root is not created; durable retry recovers after restart and does not upload or delete',async t=>{
 const x=await setup(t),c={...config,root:path.join(x.dir,'offline')},stateDir=path.join(x.dir,'state');
 const r=await archiveBatch([x.job],c,stateDir,{now:1000});assert.equal(r[0].status,'retry');assert.equal(r[0].attempts,1);
 await assert.rejects(fs.stat(c.root));
 const later=await archiveBatch([x.job],c,stateDir,{now:2000});assert.equal(later[0].status,'retry_wait');
 await fs.mkdir(c.root);
 const done=await archiveBatch([x.job],c,stateDir,{now:1801001});assert.equal(done[0].status,'archived');
 assert.equal((await archiveBatch([x.job],c,stateDir,{now:1801002}))[0].status,'already_archived');
 assert.deepEqual(await fs.readFile(x.source),x.bytes);
});
test('unsafe paths and changed source do not copy; unset config is explicitly disabled',async t=>{
 const x=await setup(t),c={...config,root:x.root};
 for(const name of ['../escape.pdf','CON.pdf','x:stream.pdf','bad?.pdf'])await assert.rejects(archiveFile({...x.job,originalFilename:name},c),/unsafe/);
 await assert.rejects(archiveFile({...x.job,documents:[{bill,application:{fields:[{key:'companyName',value:'../escape'}]}}]},c),/unsafe/);
 await fs.writeFile(x.source,'changed');await assert.rejects(archiveFile(x.job,c),/source_hash/);
 assert.deepEqual(await archiveBatch([x.job],{enabled:false},path.join(x.dir,'state')),[]);
});
test('worker timeouts remain retryable and do not block later jobs; lock rejects concurrent pass',async t=>{
 const x=await setup(t),s=path.join(x.dir,'state'),c={...config,root:x.root};let calls=0;
 const jobs=[x.job,{...x.job,hash:'b'.repeat(64)}];
 const r=await archiveBatch(jobs,c,s,{run:async()=>{if(++calls===1)throw Error('archive_timeout');return {status:'archived',destination:'synthetic'};}});
 assert.equal(r[0].status,'retry');assert.equal(r[1].status,'archived');
 await fs.writeFile(path.join(s,'archive.lock'),'held');await assert.rejects(archiveBatch([],c,s),/archive_locked/);
});
test('real stuck child is terminated on timeout; copied file before lost acknowledgement reconciles',async t=>{
 const x=await setup(t),fixture=path.join(x.dir,'hang.mjs');
 await fs.writeFile(fixture,"process.on('message',()=>setInterval(()=>{},1000));");
 const start=Date.now();await assert.rejects(runArchiveWorker(x.job,{...config,root:x.root,timeoutMs:100},{workerUrl:pathToFileURL(fixture)}),/archive_timeout/);assert.ok(Date.now()-start<3000);
 await archiveFile(x.job,{...config,root:x.root});
 const r=await archiveBatch([x.job],{...config,root:x.root},path.join(x.dir,'state'));assert.equal(r[0].status,'duplicate');
});
test('changed classification of a completed file is reported, not silently copied elsewhere',async t=>{
 const x=await setup(t),c={...config,root:x.root},s=path.join(x.dir,'state');await archiveBatch([x.job],c,s);
 const r=await archiveBatch([{...x.job,documents:[{bill:{...bill,billingPeriodEnd:'2026-11-30'},application:app}]}],c,s);
 assert.equal(r[0].status,'classification_changed_needs_review');
 await assert.rejects(fs.stat(path.join(x.root,'台電電費單','2026','11')));
});

test('invoice folders, recovery, no stamp, no overwrite',async t=>{
 const {root,job,bytes}=await setup(t),c={...config,layout:'finance',root,stampStation:true};
 const rent={invoiceKind:'rent',station:'麻豆',periodStart:'2026-10-01',periodEnd:'2026-10-31'};
 assert.throws(()=>classifyArchive([{...rent,unlinked:true}],c),/unlinked/);
 assert.throws(()=>classifyArchive([{...rent,station:'..'}],c),/unsafe/);
 for(const [doc,folder] of [[rent,'租金發票/麻豆/2026-10-01_2026-10-31'],...['renewableSurplus','retailerSale'].map(docType=>[{invoiceKind:'bill',bill:{...bill,noticeYearMonth:'115年12月',docType},application:app},docType==='retailerSale'?'轉供電費單/京承能源/麻豆/2026年12月/發票':'台電電費單/2026年電費單/2026年12月_京承能源/發票'])]){
  const j={...job,documents:[doc],originalFilename:'發票.pdf'};
  await assert.rejects(archiveFile(j,{...c,root:path.join(root,'offline')}));
  const first=await archiveFile(j,c);
  assert.equal(first.destination,path.join(root,'案場電費單據',folder,'發票.pdf'));
  assert.deepEqual(await fs.readFile(first.destination),bytes);
  assert.equal((await archiveFile(j,c)).status,'duplicate');
 }
});
