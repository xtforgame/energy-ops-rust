import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import {createHash} from 'node:crypto';
import {chromium} from '../../../../ef-field-collector/node_modules/playwright-core/index.mjs';import {runApprovedJob,taskFields} from '../task-worker.mjs';import {startEfFixture,mapping} from './ef-fixture.mjs';
test('production runner logs in, opens, fills, adds two rows and attachments, sends, closes, continues; lost response not retried',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ef-full-')),fixture=await startEfFixture(),bytes=Buffer.from('%PDF-fixture');let live=0;
 const engine={launch:async o=>{const b=await chromium.launch(o);live++;b.on('disconnected',()=>live--);return b;}};
 const ref={id:1,hash:createHash('sha256').update(bytes).digest('hex'),originalFilename:'source.pdf'};
 const fields={applicationType:'payment',companyCode:'002',companyName:'京承能源',department:'J03102',applicant:'JVSS02',applicationDate:'2026-12-11',amount:'30',currency:'TWD',counterpartyName:'台電',summary:'案場使用費',paymentMethod:'自動扣款',paymentTerms:'依公司正常請款規定',contractOption:'有合約',voucherStatus:'無，後補',expectedReceiptDate:'2026-12-18',counterpartyTaxId:'03765704'};
 const base={kind:'bill',approvalState:'approved',applicationReview:{state:'confirmed_for_handoff'},attachments:[ref],paymentLineItems:[{description:'設備使用費',amount:'20',currency:'TWD'},{description:'電表租費',amount:'10',currency:'TWD'}]};
 const api={update:async()=>{},download:async()=>bytes};const config={autoSubmit:true,efUrl:fixture.url,fieldWaitMs:0,submitTimeoutMs:350,loginTimeoutMs:5000,formMappings:{payment:mapping,invoice:mapping}};
 try{for(const [id,type,mode] of [[1,'payment','success'],[2,'invoice','lost'],[3,'invoice','success']]){
 const payload={...base,applicationType:type,fields:Object.entries(fields).map(([key,value])=>({key,value}))};fixture.set(taskFields(payload),mode);
 const result=await runApprovedJob({chromium:engine,api,task:{id,token:'t',payload},dir,config,credentials:{EF_PAYMENT_USER:'JVSS02',EF_PAYMENT_PASSWORD:'local-only',EF_INVOICE_USER:'JVSS01',EF_INVOICE_PASSWORD:'local-only'},headless:true});assert.equal(result.state,mode==='success'?'submitted':'submission_unknown',JSON.stringify(result));assert.equal(live,0,'no browser left open');
 if(type==='payment')assert.equal(result.result.completion.details.rows,2);
 }
 assert.equal(fixture.events.filter(x=>x.event==='send').length,3);assert.deepEqual(fixture.events.filter(x=>x.event==='login').map(x=>x.account),['JVSS02','JVSS01','JVSS01']);assert(fixture.events.filter(x=>x.event==='login').every(x=>x.cookie===''));
 }finally{await fixture.close();await fs.rm(dir,{recursive:true,force:true});}
});

test('rental formal runner includes calculation and notice attachments before submission',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ef-rent-full-')),fixture=await startEfFixture(),bytes=Buffer.from('%PDF-unit-fixture');
 const rental={stationName:'Unit rental fixture',grossRent:'800',payee:'Fixture owner',periodStart:'2026-10-01',periodEnd:'2026-10-31',calculationType:'percentage',basis:'gross',percent:'8',formulaSummary:'10000 * 8%',leaseEvidence:{attachmentIds:[1]},application:{state:'dataConfirmed',stale:false,missingFields:[],invoiceTiming:'after',fields:{companyCode:'002',companyName:'京承能源',department:'J03102',applicant:'JVSS02',applicationDate:'2026-12-11',summary:'Fixture rent',paymentMethod:'匯款',paymentDate:'2026-12-18',contractOption:'有合約',voucherStatus:'無，後補'}},lines:[],issues:[],requirements:[]};
 const task={id:41,token:'fixture',payload:{kind:'rent',rental,attachments:[{id:1,hash:createHash('sha256').update(bytes).digest('hex'),originalFilename:'lease.pdf'}]}};
 try{fixture.set(taskFields(task.payload));const r=await runApprovedJob({chromium,api:{update:async()=>{},download:async()=>bytes},task,dir,config:{autoSubmit:true,efUrl:fixture.url,fieldWaitMs:0,loginTimeoutMs:5000,submitTimeoutMs:1000,formMappings:{payment:mapping}},credentials:{EF_PAYMENT_USER:'fixture',EF_PAYMENT_PASSWORD:'fixture'},headless:true});assert.equal(r.state,'submitted',JSON.stringify(r));assert.equal(r.result.completion.attachments.count,3);assert(r.result.completion.calculationDocument.hash);assert(r.result.completion.notificationDocument.hash);assert.equal(fixture.events.filter(x=>x.event==='send').length,1);}finally{await fixture.close();await fs.rm(dir,{recursive:true,force:true});}
});
