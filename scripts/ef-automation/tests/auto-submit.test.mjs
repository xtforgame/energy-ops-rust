import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';
import {processTask} from '../task-worker.mjs';
const payload={kind:'bill',approvalState:'approved',applicationType:'invoice',fields:[{key:'companyName',value:'京承能源股份有限公司'},{key:'amount',value:'1'}],applicationReview:{state:'confirmed_for_handoff'}};
const filled=()=>({status:'ui_filled_business_unverified',fields:[{status:'matched_ui'}],pending:[],completion:{verified:true},saved:false,submitted:false});
test('auto submission persists intent, submits once, records receipt, never submits after failed fill',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ef-send-')),calls=[];let sends=0;const api={update:async(t,s)=>calls.push(s)},task={id:1,token:'x',payload};
 try{const options={submit:async()=>{sends++;assert(calls.includes('submitting'));assert.equal(JSON.parse(await fs.readFile(path.join(dir,'1.json'))).state,'submitting');return {status:'confirmed',message:'表單傳送成功',receipt:'202612180125',observedAt:new Date().toISOString()};}};
 const r=await processTask(api,task,dir,async()=>filled(),options);assert.equal(r.state,'submitted');assert.equal(r.result.submitted,true);
 await processTask(api,task,dir,async()=>{throw Error('must not refill');},options);assert.equal(sends,1);
 const fail=await processTask(api,{...task,id:2},dir,async()=>({...filled(),completion:{verified:false}}),options);assert.equal(fail.state,'needs_attention');assert.equal(sends,1);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
test('lost submission response is unknown, never automatically retries; next independent job proceeds',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ef-unknown-'));const api={update:async()=>{}},task={id:1,token:'x',payload};let sends=0;
 try{const r=await processTask(api,task,dir,async()=>filled(),{submit:async()=>{sends++;throw Error('connection reset');}});assert.equal(r.state,'submission_unknown');assert.equal(r.result.submitted,null);await processTask(api,task,dir,async()=>filled(),{submit:async()=>{sends++;}});assert.equal(sends,1);
 const next=await processTask(api,{...task,id:2},dir,async()=>filled(),{submit:async()=>({status:'confirmed',message:'傳送成功',receipt:'202612180126',observedAt:new Date().toISOString()})});assert.equal(next.state,'submitted');
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
test('success is retained if platform acknowledgement fails',async()=>{const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ef-ack-'));try{const api={update:async(t,s)=>{if(s==='submitted')throw Error('offline');}};const r=await processTask(api,{id:1,token:'x',payload},dir,async()=>filled(),{submit:async()=>({status:'confirmed',message:'傳送成功',receipt:'202612180126',observedAt:new Date().toISOString()})});assert.equal(r.state,'submitted');assert.equal(JSON.parse(await fs.readFile(path.join(dir,'1.json'))).result.submitted,true);}finally{await fs.rm(dir,{recursive:true,force:true});}});

test('restart synchronizes interrupted intent once without a browser resend',async()=>{
 const {syncTaskResults}=await import('../task-worker.mjs');const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ef-recover-send-'));let updates=0;
 try{await fs.writeFile(path.join(dir,'1.json'),JSON.stringify({id:1,state:'submitting',task:{id:1,token:'local'},result:filled()}));const api={update:async(t,state,r)=>{updates++;assert.equal(state,'submission_unknown');assert.equal(r.submitted,null);}};await syncTaskResults(api,dir);await syncTaskResults(api,dir);assert.equal(updates,1);const saved=JSON.parse(await fs.readFile(path.join(dir,'1.json')));assert.equal(saved.state,'submission_unknown');assert.equal(saved.platformSynced,true);}finally{await fs.rm(dir,{recursive:true,force:true});}
});
