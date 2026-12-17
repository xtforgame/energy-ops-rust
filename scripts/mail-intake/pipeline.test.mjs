import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';
import {runCycle} from './pipeline.mjs';
import {acquireLock} from './process-lock.mjs';
async function fixture(t){const root=await fs.mkdtemp(path.join(os.tmpdir(),'mail-pipeline-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));const config={collectorDirectory:root,stateDirectory:path.join(root,'state'),baseUrl:'http://127.0.0.1:11950',orgId:1};await fs.writeFile(path.join(root,'config.json'),JSON.stringify({outputDirectory:root,pollMinutes:30}));return config;}
test('partial mail scan still imports downloaded files and reports both stages',async t=>{const c=await fixture(t);let imports=0;const r=await runCycle(c,{collect:async()=>{await fs.writeFile(path.join(c.collectorDirectory,'last-run.json'),JSON.stringify({messages:6,downloaded:4,pendingRetries:1,failed:1}));return 2;},ingest:async()=>{imports++;return[{status:'prepared'},{status:'already_prepared'},{status:'recognizing'}];}});assert.equal(imports,1);assert.equal(r.mail.downloaded,4);assert.equal(r.mail.pendingRetries,1);assert.equal(r.platform.completed,1);assert.equal(r.platform.alreadyPresent,1);assert.equal(r.platform.pending,1);assert.equal(r.status,'needs_attention');});
test('platform outage is retained, next run resumes; stale mail report is never reused',async t=>{const c=await fixture(t);await fs.writeFile(path.join(c.collectorDirectory,'last-run.json'),'{"downloaded":999}');const failed=await runCycle(c,{collect:async()=>1,ingest:async()=>{throw Error('connection refused');}});assert.equal(failed.mail.downloaded,null);assert.equal(failed.platform.error,'connection refused');const ok=await runCycle(c,{importOnly:true,ingest:async()=>[{status:'already_prepared'}]});assert.equal(ok.status,'complete');assert.equal(ok.platform.alreadyPresent,1);assert.equal(JSON.parse(await fs.readFile(path.join(c.stateDirectory,'pipeline-last-run.json'))).status,'complete');});
test('collector throws but available downloaded files are still imported',async t=>{const c=await fixture(t);const r=await runCycle(c,{collect:async()=>{throw Error('Edge busy');},ingest:async()=>[{status:'prepared'}]});assert.equal(r.platform.completed,1);assert.equal(r.mail.error,'Edge busy');});
test('only a dead local lock can be recovered; original dedup files survive',async t=>{const c=await fixture(t),file=path.join(c.collectorDirectory,'scan.lock');await fs.writeFile(path.join(c.collectorDirectory,'state.json'),'original');await fs.writeFile(file,JSON.stringify({pid:123,host:os.hostname()}));const unlock=await acquireLock(file,()=>false);await assert.rejects(acquireLock(file,()=>true),/already_running/);await unlock();assert.equal(await fs.readFile(path.join(c.collectorDirectory,'state.json'),'utf8'),'original');await fs.writeFile(file,JSON.stringify({pid:123,host:'another-host'}));await assert.rejects(acquireLock(file,()=>false),/foreign/);});

test('不把信件內文帶入對帳，逾時與略過分開',async t=>{
 const c=await fixture(t);
 const r=await runCycle(c,{collect:async()=>{
  await fs.writeFile(path.join(c.collectorDirectory,'last-run.json'),JSON.stringify({messages:3,downloaded:1,skipped:1,failed:1,errors:[{messageId:'secret',subject:'secret',error:'等待附件載入逾時'}]}));return 0;
 },ingest:async opts=>{
  assert.equal(opts.mailAudit.skipped,1);
  assert.equal(opts.mailAudit.errors[0].status,'mail_timeout');
  assert.ok(!JSON.stringify(opts.mailAudit).includes('secret'));return [];
 }});
 assert.equal(r.status,'needs_attention');assert.equal(r.platform.error,undefined);
});
