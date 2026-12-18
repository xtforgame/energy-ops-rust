import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import {createHash} from 'node:crypto';
import {archivePlatform,archiveRent} from './platform-archive.mjs';
test('manual platform PDF archives without local intake records, offline failure does not block next file, repeat is duplicate',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'platform-archive-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const share=path.join(root,'share');await fs.mkdir(share);
 const bytes=Buffer.from('%PDF-1.4\nmanual-upload');const hash=createHash('sha256').update(bytes).digest('hex');
 const config={enabled:true,root:share,dateField:'billingPeriodEnd',yearFormat:'gregorian'};
 const documents=[{bill:{stationId:5,station:{name:'測試案場'},docType:'renewableSurplus',reviewStatus:'reviewed',billingPeriodEnd:'2026-10-31'},application:{fields:[{key:'companyName',value:'測試公司'}]}}];
 const reports=[];
 const request=async(method,url,body)=>{
  if(url==='/archive/config')return{config};
  if(url.startsWith('/archive/tasks?'))return{items:[{id:1},{id:2}],nextAfter:null};
  const id=Number(url.split('/')[3]);
  if(url.endsWith('/claim'))return{task:{id,token:'test',revision:'test',payload:{id,hash,hashAlgorithm:'sha256',originalFilename:'123456.pdf',documents,config:{...config,root:id===1?path.join(root,'offline'):share}}}};
  if(url.endsWith('/report')){reports.push(body);return{ok:true};}throw Error(url);
 };
 let out=await archivePlatform({request,download:async()=>bytes,stateDir:path.join(root,'cache')});
 assert.equal(out[0].status,'retry');assert.equal(out[1].status,'archived');
 assert.deepEqual(await fs.readFile(path.join(share,'台電電費單','2026','10','測試公司','123456.pdf')),bytes);
 out=await archivePlatform({request,download:async()=>bytes,stateDir:path.join(root,'cache')});assert.equal(out[1].status,'duplicate');
 assert.equal(reports.length,4);assert.equal((await fs.readdir(path.join(root,'cache'))).filter(x=>x.endsWith('.pdf')).length,0);
});
test('unreviewed PDF is visible as missing metadata without downloading',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'archive-review-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));let result;
 const request=async(m,u,b)=>u.endsWith('/config')?{config:{enabled:true}}:u.includes('?')?{items:[{id:1}]}:u.endsWith('/claim')?{task:{id:1,payload:{config:{dateField:'billingPeriodEnd',yearFormat:'roc'},documents:[{bill:{stationId:1,reviewStatus:'pendingReview'}}]}}}:(result=b,{ok:true});
 await archivePlatform({request,download:()=>{throw Error('must not download')},stateDir:root});assert.equal(result.status,'needs_metadata');assert.equal(result.reason,'awaiting_review');
});

test('同版本租金包校驗後歸檔，失敗可重試，不碰 EF',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'eo-rent-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const bytes=Buffer.from('%PDF-test');
 const r={stationName:'案場',periodStart:'2026-11-01',periodEnd:'2026-11-30',grossRent:'90',payee:'甲',lines:[],application:{state:'dataConfirmed',fields:{companyName:'公司'}},adjustment:{original:'91',reason:'調整',delta:-1}};
 const job={taskId:11,revision:'a'.repeat(64),snapshot:{kind:'rent',rental:r,attachments:[{id:4,hashAlgorithm:'sha256',hash:createHash('sha256').update(bytes).digest('hex'),originalFilename:'../合約.pdf'}]}};
 const opts={config:{root,enabled:true},download:async()=>Buffer.from('bad'),request:async(method,url)=>{
  assert.ok(['/archive/rent','/archive/rent/result'].includes(url));return {jobs:[job]};
 }};
 assert.equal((await archiveRent(opts))[0].reason,'source_hash_changed');
 opts.download=async()=>bytes;
 const [result]=await archiveRent(opts);assert.equal(result.state,'archived',result.reason);
 assert.equal((await fs.readdir(result.destination)).length,5);
 assert.match(await fs.readFile(path.join(result.destination,'付款申請單.html'),'utf8'),/90/);
 opts.download=async()=>{throw Error('duplicate')};
 assert.equal((await archiveRent(opts))[0].state,'archived');
});

test('unavailable archive share is detected before task claims',async t=>{
 const {checkArchiveRoot}=await import('./archive-agent.mjs');
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'archive-root-'));
 t.after(()=>fs.rmdir(root));
 await checkArchiveRoot(root);
 await assert.rejects(checkArchiveRoot(path.join(root,'missing')),/archive_root_unavailable_ENOENT/);
});
