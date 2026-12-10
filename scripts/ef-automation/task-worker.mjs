import fs from 'node:fs/promises';
import {mergeInvoicePdf} from './invoice-merge.generated.mjs';
import {createHash} from 'node:crypto';
import {acquireWorkerLock} from './worker-lock.mjs';
import {installDialogPolicy,handoffToOperator} from './operator-handoff.mjs';
import path from 'node:path';
import os from 'node:os';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {rentalCsv} from './rental-csv.generated.mjs';
import {readFields,dataOperations} from './csv-fields.mjs';
import {loginAndOpen} from './session.mjs';
import {fillDemo} from './unified-demo.mjs';
import {addDetails,downloadAttachments,uploadAttachments} from './form-completion.mjs';
import {liveMappings,uploadEfAttachments,completionDiagnostic} from './ef-live-completion.mjs';
import {generateCalculationDocument} from './rent-calculation-document.mjs';
export function rentEvidenceGaps(r){
 return (r.components?.length?r.components:[r]).flatMap(c=>{
  const gaps=[],prefix=c.payee?`${c.payee}：`:'';
  if(!c.leaseEvidence?.attachmentIds?.length)gaps.push(prefix+'缺少已關聯的合約租金頁面附件');
  if((c.application?.invoiceTiming??c.invoiceTiming)==='before'&&!c.application?.voucherAttachmentIds?.length)gaps.push(prefix+'先附發票／收據尚未關聯附件');
  return gaps;
 });
}

export function taskFields(p){
 if(p.kind==='rent'){
  if(p.rental?.application?.state!=='dataConfirmed'||p.rental.application.stale)throw Error('rent_not_approved');
  return readFields(rentalCsv(p.rental));
 }
 if(p.kind!=='bill'||p.approvalState!=='approved'||p.applicationReview?.state!=='confirmed_for_handoff'||p.applicationReview?.stale)throw Error('bill_not_approved');
 if(p.invoiceSop?.key==='tianneng_invoice'&&p.invoiceAttachmentPairing?.state!=='matched')throw Error('invoice_attachment_pair_not_ready');
 const f=Object.fromEntries(p.fields.map(x=>[x.key,x.value==null?'':String(x.value)]));
 f.applicationType=p.applicationType;
 f.paymentLineItems=JSON.stringify(p.paymentLineItems||[]);
 dataOperations(f.applicationType,f);return f;
}
export class Platform {
 constructor(config,fetcher=fetch){this.config=config;this.fetch=fetcher;const u=new URL(config.url);if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.pathname!=='/')throw Error('invalid_platform_url');if(!Number.isSafeInteger(config.org)||config.org<1)throw Error('invalid_org');this.base=u.origin;}
 async login(){const r=await this.fetch(this.base+'/api/v1/auth/login',{method:'POST',redirect:'error',headers:{'content-type':'application/json'},body:JSON.stringify({username:process.env.EF_PLATFORM_USER,password:process.env.EF_PLATFORM_PASSWORD}),signal:AbortSignal.timeout(30000)});if(!r.ok)throw Error('platform_login_failed');this.cookie=r.headers.get('set-cookie')?.split(';')[0];if(!this.cookie)throw Error('platform_session_missing');}
 async post(route,body){if(!this.cookie)await this.login();const r=await this.fetch(this.base+`/api/v1/orgs/${this.config.org}/energy/ef-tasks`+route,{method:'POST',redirect:'error',headers:{'content-type':'application/json',cookie:this.cookie},body:JSON.stringify(body),signal:AbortSignal.timeout(30000)});if(r.status===401){this.cookie=null;throw Error('platform_session_expired');}if(!r.ok)throw Error('platform_http_'+r.status);return r.json();}
 claim(worker){return this.post('/claim',{worker});}
 async preflight(){
  if(!this.cookie)await this.login();
  const r=await this.fetch(this.base+`/api/v1/orgs/${this.config.org}/energy/ef-tasks`,{redirect:'error',headers:{cookie:this.cookie},signal:AbortSignal.timeout(30000)});
  if(r.status===404||r.status===405)throw Error('PLATFORM_UPDATE_REQUIRED: 平台尚無自動任務API，請先更新平台後端；沒有領取或送出任何任務。');
  if(!r.ok)throw Error('平台任務檢查失敗 HTTP '+r.status);
  const data=await r.json().catch(()=>{throw Error('PLATFORM_UPDATE_REQUIRED: 平台未回傳任務JSON');});
  if(!Array.isArray(data.items))throw Error('PLATFORM_UPDATE_REQUIRED: 任務API格式不符');
 }
 async download(id){
  if(!Number.isSafeInteger(id)||id<1)throw Error('invalid_attachment_id');
  if(!this.cookie)await this.login();
  const r=await this.fetch(this.base+`/api/v1/orgs/${this.config.org}/energy/attachments/${id}/download`,{redirect:'error',headers:{cookie:this.cookie},signal:AbortSignal.timeout(60000)});
  if(!r.ok)throw Error('attachment_download_'+r.status);
  const chunks=[];let length=0;for await(const chunk of r.body){length+=chunk.length;if(length>100*1024*1024)throw Error('attachment_too_large');chunks.push(chunk);}return Buffer.concat(chunks);
 }
 update(t,state,result={}){return this.post('/'+t.id,{token:t.token,state,result,saved:false,submitted:false});}
}
// Persist before any browser interaction. Interrupted jobs never automatically refill.
export async function processTask(api,task,dir,fill){
 const attempt=task.attempt??1;
 if(!Number.isSafeInteger(task.id)||task.id<1||!Number.isSafeInteger(attempt)||attempt<1)throw Error('invalid_task_attempt');
 // First attempt preserves compatibility with existing records. Only server-authorized retries get new files.
 const file=path.join(dir,attempt===1?`${task.id}.json`:`${task.id}-attempt-${attempt}.json`);
 await fs.mkdir(dir,{recursive:true});
 try{await fs.writeFile(file,JSON.stringify({id:task.id,state:'started'}),{flag:'wx'});}catch(e){if(e.code==='EEXIST'){await api.update(task,'needs_attention',{status:'local_previous_attempt',pending:['已有執行紀錄，請核對EF畫面；不自動重填']});return;}throw e;}
 let timer;
 try{
  const fields=taskFields(task.payload);
  await api.update(task,'claimed'); // recheck approval immediately before login
  let invalid=false;
  timer=setInterval(()=>api.update(task,'claimed').catch(()=>{invalid=true;}),30000);
  const result=await fill(fields,async()=>{if(invalid)throw Error('approval_or_connection_changed');await api.update(task,'claimed');});
  const state=result.status==='ui_filled_business_unverified'&&result.completion?.verified===true?'awaiting_manual_submit':'needs_attention';
  await fs.writeFile(file,JSON.stringify({id:task.id,state,result},null,2));
  await api.update(task,state,result);
  return {state,result};
 }catch(e){const result={status:'interrupted_or_failed',pending:[e.message],saved:false,submitted:false};await fs.writeFile(file,JSON.stringify({id:task.id,state:'needs_attention',result},null,2));await api.update(task,'needs_attention',result).catch(()=>{});return {state:'needs_attention',result};}
 finally{clearInterval(timer);}
}
export async function fillApprovedTask({chromium,context,opened,fields,task,api,attemptDir,map,username,recheck,wait=350}){
 const type=fields.applicationType;
     const result=await fillDemo(opened.frame,type,wait,fields,{completeDetails:!!map?.details});
     result.completion={verified:false};
     try{
      if(type==='payment'){
       result.completion.details=await addDetails(opened.frame,JSON.parse(fields.paymentLineItems||'[]'),fields.amount,map?.details,{beforeAction:recheck});
       result.pending=result.pending.filter(s=>!s.startsWith('明細僅填入'));
      }
      const refs=task.payload.attachments||[];
      let files=await downloadAttachments(api,refs,path.join(attemptDir,'attachments'));
      if(task.payload.invoiceSop?.key==='tianneng_invoice'){
       const plan=task.payload.invoiceAttachmentPairing;
       const bytes=await mergeInvoicePdf(plan,async id=>{const f=files.find(f=>f.id===id);if(!f)throw Error('paired_attachment_missing');return fs.readFile(f.path);});
       const name=(plan.filename||'天能開立發票附件.pdf').replace(/[<>:\"/\\|?*\x00-\x1f]/g,'_');
       const file=path.join(attemptDir,name);await fs.writeFile(file,bytes);
       const hash=createHash('sha256').update(bytes).digest('hex');
       result.completion.invoiceAttachment={name,hash,parts:plan.parts};
       files=[{path:file,name,hash,size:bytes.length}];
      }
      if(!files.length)throw Error('source_attachments_missing');
      if(task.payload.kind==='rent'){
       await recheck();
       files.push(await generateCalculationDocument(chromium,task,fields,path.join(attemptDir,'generated')));
       result.completion.calculationDocument={name:files.at(-1).name,hash:files.at(-1).hash};
       files.push(await generateCalculationDocument(chromium,task,fields,path.join(attemptDir,'generated'),'notice'));
       result.completion.notificationDocument={name:files.at(-1).name,hash:files.at(-1).hash};
       const rent=task.payload.rental;
       result.pending.push(...rentEvidenceGaps(rent));
      }
      if(!map?.attachments)throw Error('attachment_locator_required');
      if(map.attachments.reader==='ef-popup'){
       result.completion.attachments=await uploadEfAttachments(context,opened.frame,files,username,{beforeAction:recheck});
      }else{
      if(map.attachments.openButton){
       await recheck();const opener=opened.frame.locator(map.attachments.openButton);
       if(await opener.count()!==1)throw Error('attachment_opener_not_unique');
       const id=await opener.getAttribute('id');if(/SendForm|SaveForm|Refresh|Add/i.test(id||''))throw Error('invalid_attachment_opener');
       await opener.click();
      }
      let af=opened.frame;
      if(map.attachments.framePath){
       const until=Date.now()+10000;let found=[];
       while(Date.now()<until){found=context.pages().flatMap(p=>p.frames()).filter(f=>{try{const u=new URL(f.url());return u.origin===new URL(opened.frame.url()).origin&&u.pathname===map.attachments.framePath;}catch{return false;}});if(found.length===1)break;await new Promise(r=>setTimeout(r,100));}
       if(found.length!==1)throw Error('attachment_frame_not_unique');af=found[0];
      }
      result.completion.attachments=await uploadAttachments(af,files,map.attachments,{beforeAction:recheck});
      }
      result.pending=result.pending.filter(s=>s!=='附件尚未驗證').map(s=>s.replace('、附件尚未驗證','尚未驗證'));
      // Field, lookup and required-evidence checks remain independent of upload success.
      result.completion.verified=result.pending.length===0&&result.fields.every(f=>['matched_ui','preserved'].includes(f.status));
     }catch(e){result.pending.push(e.message);result.status='partial_fill';
      const diagnostic=await completionDiagnostic(opened.frame).catch(()=>({error:'frame_unavailable'}));
      await fs.writeFile(path.join(attemptDir,'completion-diagnostic.json'),JSON.stringify(diagnostic,null,2));
     }
     await opened.page.screenshot({path:path.join(attemptDir,'filled.png'),fullPage:true}).catch(()=>{});
     return result;
}
async function main(){
 const root=path.dirname(fileURLToPath(import.meta.url));
 const config=JSON.parse((await fs.readFile(path.join(root,'worker-config.json'),'utf8')).replace(/^\ufeff/,''));
 const api=new Platform(config);await api.preflight();
 const dir=path.resolve(root,config.stateDir||'worker-state');await fs.mkdir(dir,{recursive:true});
 // Exclusive process lock. A crash leaves the lock for explicit recovery, never concurrent EF sessions.
 const releaseLock=await acquireWorkerLock(dir);
 const {chromium}=await import(pathToFileURL(path.join(config.collector,'node_modules/playwright-core/index.mjs')));
 const worker=os.hostname()+':'+process.pid;
 try{while(true){
  try{
   const {task}=await api.claim(worker);
   if(task){let browser,context,opened,policy;
    const attemptDir=path.join(dir,`${task.id}-attempt-${task.attempt??1}`);
    await fs.mkdir(attemptDir,{recursive:true});
    const outcome=await processTask(api,task,dir,async(fields,recheck)=>{
     const type=fields.applicationType,key=type==='payment'?'EF_PAYMENT':'EF_INVOICE';
     browser=await chromium.launch({channel:'msedge',headless:false});
     context=await browser.newContext({viewport:null});context.setDefaultTimeout(7000);
     policy=installDialogPolicy(context);
     opened=await loginAndOpen(context,{type,username:process.env[key+'_USER'],password:process.env[key+'_PASSWORD']});
     await recheck();
     const map=config.formMappings?.[type]||liveMappings[type];
     return fillApprovedTask({chromium,context,opened,fields,task,api,attemptDir,map,username:process.env[key+'_USER'],recheck});
    });
    console.log(`任務 ${task.id}：${outcome?.state||'needs_attention'}；未儲存、未送出。`);
    // Hold this browser until the operator closes it; do not overwrite an unsaved form with the next task.
    if(browser?.isConnected()){
     try{
      const handoff=await handoffToOperator({browser,context,page:opened?.page,policy});
      if(['next','stop'].includes(handoff.action)){
       try{
        await api.post(`/${task.id}/resolve`,{action:outcome.state==='awaiting_manual_submit'?'close':'cancel',attempt:task.attempt??1,expectedState:outcome.state,oldFormClosed:true,reason:'使用者於 EF 填表控制確認結束本張；工具未儲存、未送出，不代表 EF 已送件。'});
        handoff.platformResolved=true;
       }catch(e){handoff.platformResolved=false;handoff.error=e.message;console.error('視窗已關閉，平台交接狀態未更新：'+e.message);}
      }
      await fs.writeFile(path.join(attemptDir,'operator-handoff.json'),JSON.stringify(handoff,null,2));
      if(handoff.action==='stop')break;
     }catch(e){console.error(e.message);break;}
    }
   }else await new Promise(r=>setTimeout(r,config.pollMs||15000));
  }catch(e){console.error('取件暫停：'+e.message);await new Promise(r=>setTimeout(r,30000));}
 }}finally{await releaseLock();}
}
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url)await main();
