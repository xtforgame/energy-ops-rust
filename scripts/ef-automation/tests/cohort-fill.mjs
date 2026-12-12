// Read-only conditional cohort verification against a local EF fixture, never customer EF.
// node scripts/ef-automation/tests/cohort-fill.mjs INPUT_JSON OUTPUT_DIR PDF
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {chromium} from '../../../../ef-field-collector/node_modules/playwright-core/index.mjs';
import {fillApprovedTask,taskFields,rentEvidenceGaps} from '../task-worker.mjs';
import {loginAndOpen} from '../session.mjs';
import {startEfFixture,mapping} from './ef-fixture.mjs';
const [input,out,pdf]=process.argv.slice(2);
if(!input||!out||!pdf)throw Error('INPUT_JSON OUTPUT_DIR PDF required');
const cohort=JSON.parse(await fs.readFile(input,'utf8')), bytes=await fs.readFile(pdf);
const ref={id:900001,hash:createHash('sha256').update(bytes).digest('hex'),originalFilename:'local-source.pdf'};
const fixture=await startEfFixture(),browser=await chromium.launch({channel:'msedge',headless:true});
const results=[];let n=0;const testedGroups=new Set();
await fs.mkdir(out,{recursive:true});
try {
 for(const station of cohort.stations){
  const jobs=[];
  for(const e of station.electricity){
   if(e.application.missingHandoffFields.length)continue;
   jobs.push({label:e.docType+'/'+e.purpose,payload:{...e.application,kind:'bill',approvalState:'approved',applicationReview:{state:'confirmed_for_handoff'},attachments:[ref]}});
  }
  for(const original of station.rent){
   if(!original.application.canConfirm||original.application.missingFields.length)continue;
   let rental=structuredClone(original);
   if(rental.paymentGroup?.key){
    const key=rental.paymentGroup.key;if(testedGroups.has(key))continue;
    const group=cohort.groups?.find(g=>g.key===key);if(!group?.application)continue;
    rental=structuredClone(group.application);testedGroups.add(key);
   }
   // This is field-filling capability under complete-period inputs. The test PDF
   // substitutes attachment bytes only in the local fixture; no customer records change.
   for(const c of rental.components?.length?rental.components:[rental]){
    c.leaseEvidence={status:'excerpt',attachmentIds:[ref.id]};
    c.application={...c.application,voucherAttachmentIds:c.invoiceTiming==='before'?[ref.id]:[]};
   }
   rental.leaseEvidence={status:'excerpt',attachmentIds:[ref.id]};
   rental.application.voucherAttachmentIds=rental.invoiceTiming==='before'?[ref.id]:[];
   if(rentEvidenceGaps(rental).length)throw Error('incomplete fixture evidence');
   jobs.push({label:'rent',payload:{kind:'rent',rental:{...rental,application:{...rental.application,state:'dataConfirmed',stale:false}},attachments:[ref]}});
  }
  for(const job of jobs){
   const context=await browser.newContext({viewport:{width:1440,height:1000}});
   const task={id:++n,token:'local-fixture',payload:job.payload};
   const attemptDir=path.join(out,String(n));await fs.mkdir(attemptDir,{recursive:true});
   try {
    const fields=taskFields(job.payload);fixture.set(fields);
    const opened=await loginAndOpen(context,{url:fixture.url,type:fields.applicationType,username:fields.applicant,password:'local-fixture-only',timeoutMs:5000});
    const result=await fillApprovedTask({chromium,context,opened,fields,task,api:{download:async()=>bytes},attemptDir,map:mapping,username:fields.applicant,recheck:async()=>{},wait:0});
    results.push({stationId:station.id,name:station.name,scenario:job.label,result});
   }catch(error){results.push({stationId:station.id,name:station.name,scenario:job.label,error:error.message});}
   finally{await context.close();}
   await fs.writeFile(path.join(out,'results.json'),JSON.stringify(results,null,2));
   if(n%20===0)console.log(JSON.stringify({completed:n,errors:results.filter(x=>x.error||!x.result?.completion?.verified||x.result?.pending?.length).length}));
  }
 }
 if(fixture.events.some(e=>e.event==='send'))throw Error('Unexpected submit in fill-only test');
 console.log(JSON.stringify({completed:n,errors:results.filter(x=>x.error||!x.result?.completion?.verified||x.result?.pending?.length).length,submitted:0}));
}finally{await browser.close();await fixture.close();}
