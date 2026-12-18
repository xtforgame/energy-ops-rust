import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';
import {taskFields,processTask,Platform,rentEvidenceGaps} from '../task-worker.mjs';
const payload={kind:'bill',approvalState:'approved',applicationType:'invoice',fields:[{key:'companyName',value:'京承能源股份有限公司'},{key:'amount',value:'16874'}],applicationReview:{state:'confirmed_for_handoff',stale:false}};
test('one landlords invoice cannot satisfy another landlords before-payment invoice requirement',()=>{
 const a={payee:'甲',leaseEvidence:{attachmentIds:[1]},application:{invoiceTiming:'before',voucherAttachmentIds:[2]}};
 const b={payee:'乙',leaseEvidence:{attachmentIds:[3]},application:{invoiceTiming:'before',voucherAttachmentIds:[]}};
 assert.deepEqual(rentEvidenceGaps(a),[]);assert.deepEqual(rentEvidenceGaps({components:[a,b]}),['乙：先附發票／收據尚未關聯附件']);
 assert.deepEqual(rentEvidenceGaps({...b,application:{invoiceTiming:'later',voucherAttachmentIds:[]}}),[]);
});
test('JSON task uses approved data, no manual CSV; rejects unapproved and stale',()=>{
 assert.equal(taskFields(payload).amount,'16874');assert.throws(()=>taskFields({...payload,approvalState:'draft'}));assert.throws(()=>taskFields({...payload,applicationReview:{stale:true}}));
 const rent={kind:'rent',rental:{grossRent:'12982',payee:'地主',application:{state:'dataConfirmed',fields:{companyName:'京承能源股份有限公司',summary:'支付麻豆租金',paymentDate:'2026-12-10'}}}};
 assert.equal(taskFields(rent).amount,'12982');assert.equal(taskFields(rent).summary,'支付麻豆租金');
});
test('one claim fills once; restart does not repeat; failure does not stop later jobs',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ef-task-'));const calls=[];const api={update:async(t,s,r)=>calls.push([t.id,s,r])};let fills=0;
 try{
  const task={id:1,token:'token',payload};
  const r=await processTask(api,task,dir,async(f,check)=>{fills++;await check();assert.equal(f.amount,'16874');return{status:'ui_filled_business_unverified',fields:[{status:'matched_ui'}],pending:[],completion:{verified:true},saved:false,submitted:false};});
  assert.equal(r.state,'awaiting_manual_submit');
  await processTask(api,task,dir,async()=>{fills++;});assert.equal(fills,1);
  const fail=await processTask(api,{...task,id:2},dir,async()=>{throw Error('timeout');});assert.equal(fail.state,'needs_attention');
  const next=await processTask(api,{...task,id:3},dir,async()=>({status:'partial_fill'}));assert.equal(next.state,'needs_attention');assert.ok(calls.some(c=>c[0]===3));
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('preflight reads own platform only; missing API stops without claim or browser',async()=>{
 const paths=[];const config={url:'http://127.0.0.1:11950/',org:1};
 const api=new Platform(config,async(url,opts)=>{paths.push([url,opts.method||'GET']);return {ok:false,status:404};});api.cookie='test';
 await assert.rejects(api.preflight(),/PLATFORM_UPDATE_REQUIRED/);assert.equal(paths.length,1);assert.equal(paths[0][1],'GET');assert.ok(!paths[0][0].endsWith('/claim'));
 api.fetch=async()=>({ok:true,status:200,json:async()=>({items:[]})});await api.preflight();
 api.fetch=async()=>({ok:true,status:200,json:async()=>({wrong:[]})});await assert.rejects(api.preflight(),/格式/);
});

test('explicit new attempt can retry without erasing prior local records',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ef-attempt-'));let count=0;
 const api={update:async()=>{}};const fill=async()=>{count++;return {status:'partial_fill'};};
 try{
  await processTask(api,{id:7,attempt:1,payload},dir,fill);
  await processTask(api,{id:7,attempt:1,payload},dir,fill);
  await processTask(api,{id:7,attempt:2,payload},dir,fill);
  assert.equal(count,2);assert.ok((await fs.readdir(dir)).length>=2);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('historical payment references can never be submitted again by the worker',()=>{assert.throws(()=>taskFields({kind:'rent',rental:{historicalPayment:{applicationNumber:'202610280016'},application:{state:'dataConfirmed'}}}),/historical_payment_record_no_resubmit/);});

test('zero-value renewable notice never opens EF payment',()=>{
 assert.throws(()=>taskFields({...payload,applicationType:'payment',fields:[{key:'amount',value:'0.00'}]}),/non_positive_payment/);
});

test('fixed rent shared by seven projects prints the payment only once',async()=>{
 const {calculationHtml}=await import('../rent-calculation-document.mjs');
 const rental={grossRent:'838761',application:{state:'dataConfirmed'},combinedPaymentLine:true,
  paymentGroup:{calculation:'fixedGroupOnce'},components:Array.from({length:7},(_,i)=>({stationName:'案場'+i,grossRent:'838761'}))};
 const html=calculationHtml({id:1,payload:{kind:'rent',rental}},{currency:'TWD',amount:rental.grossRent});
 assert.equal(html.split('838761').length-1,1);
 assert.equal(html.split('併入整組，不另付').length-1,7);
});
