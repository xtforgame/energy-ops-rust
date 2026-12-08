import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';
import {acquireWorkerLock} from '../worker-lock.mjs';
test('restart recovers only dead process lock and keeps task records',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ef-lock-'));
 try{await fs.writeFile(path.join(dir,'worker.lock'),'123');await fs.writeFile(path.join(dir,'1.json'),'started');const release=await acquireWorkerLock(dir,()=>false);assert.equal(await fs.readFile(path.join(dir,'1.json'),'utf8'),'started');await assert.rejects(acquireWorkerLock(dir,()=>true),/already_running/);await release();const r=await acquireWorkerLock(dir);await r();}finally{await fs.rm(dir,{recursive:true,force:true});}
});
