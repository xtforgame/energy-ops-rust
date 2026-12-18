import fs from 'node:fs/promises';
import {completeFill,submitApprovedForm} from './submit-form.mjs';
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
  if(c.agencyProject){
   if(!c.ownerDetails?.length)gaps.push(prefix+'全案地主明細未齊');
   if(c.application?.invoiceTiming!=='before'||c.application?.voucherAttachmentIds?.length!==1)gaps.push(prefix+'請先附 ERP 發票');
  }else if(!c.leaseEvidence?.attachmentIds?.length)gaps.push(prefix+'缺少已關聯的合約租金頁面附件');
  if((c.application?.invoiceTiming??c.invoiceTiming)==='before'&&!c.application?.voucherAttachmentIds?.length)gaps.push(prefix+'先附發票／收據尚未關聯附件');
  return gaps;
 });
}

export function taskFields(p){
 if(p.kind==='rent'){
  if(p.rental?.historicalPayment)throw Error('historical_payment_record_no_resubmit');
  if(p.rental?.application?.state!=='dataConfirmed'||p.rental.application.stale)throw Error('rent_not_approved');
  if(p.rental.agencyProject && (rentEvidenceGaps(p.rental).length||p.rental.application.fields.companyCode!=='016'||p.rental.payee!=='雲豹能源科技股份有限公司'||p.attachments?.length!==1||p.attachments[0].id!==p.rental.application.voucherAttachmentIds[0]))throw Error('agency_invoice_or_recipient_invalid');
  return readFields(rentalCsv(p.rental));
 }
 if(p.kind!=='bill'||p.approvalState!=='approved'||p.applicationReview?.state!=='confirmed_for_handoff'||p.applicationReview?.stale)throw Error('bill_not_approved');
 if(p.invoiceSop?.key==='tianneng_invoice'&&p.invoiceAttachmentPairing?.state!=='matched')throw Error('invoice_attachment_pair_not_ready');
 const f=Object.fromEntries(p.fields.map(x=>[x.key,x.value==null?'':String(x.value)]));
 if(p.applicationType==='payment' && !(/^[0-9]+(?:\.[0-9]+)?$/.test(f.amount) && Number(f.amount)>0))throw Error('non_positive_payment');
 f.applicationType=p.applicationType;
 f.paymentLineItems=JSON.stringify(p.paymentLineItems||[]);
 dataOperations(f.applicationType,f);return f;
}
export class Platform {
 constructor(config,fetcher=fetch){this.config=config;this.fetch=fetcher;const u=new URL(config.url);if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.pathname!=='/')throw Error('invalid_platform_url');if(!Number.isSafeInteger(config.org)||config.org<1)throw Error('invalid_org');this.base=u.origin;}
 async login(){
  if(this.config.serviceFile){
   const {serviceClient}=await import('../secure-access/service-client.mjs');
   this.fetch=serviceClient(this.config.serviceFile,'ef',this.base,this.config.org).send;
   this.service=true;return;
  }
  const r=await this.fetch(this.base+'/api/v1/auth/login',{method:'POST',redirect:'error',headers:{'content-type':'application/json'},body:JSON.stringify({username:process.env.EF_PLATFORM_USER,password:process.env.EF_PLATFORM_PASSWORD}),signal:AbortSignal.timeout(30000)});if(!r.ok)throw Error('platform_login_failed');this.cookie=r.headers.get('set-cookie')?.split(';')[0];if(!this.cookie)throw Error('platform_session_missing');}
 async post(route,body){if(!this.service&&!this.cookie)await this.login();const r=await this.fetch(this.base+`/api/v1/orgs/${this.config.org}/energy/ef-tasks`+route,{method:'POST',redirect:'error',headers:{'content-type':'application/json',...(this.cookie?{cookie:this.cookie}:{})},body:JSON.stringify(body),signal:AbortSignal.timeout(30000)});if(r.status===401){this.cookie=null;throw Error('platform_session_expired');}if(!r.ok)throw Error('platform_http_'+r.status);return r.json();}
 claim(worker){return this.post('/claim',{worker});}
 async preflight(){
  if(!this.service&&!this.cookie)await this.login();
  const r=await this.fetch(this.base+`/api/v1/orgs/${this.config.org}/energy/ef-tasks`,{redirect:'error',headers:this.cookie?{cookie:this.cookie}:{},signal:AbortSignal.timeout(30000)});
  if(r.status===404||r.status===405)throw Error('PLATFORM_UPDATE_REQUIRED: 平台尚無自動任務API，請先更新平台後端；沒有領取或送出任何任務。');
  if(!r.ok)throw Error('平台任務檢查失敗 HTTP '+r.status);
  const data=await r.json().catch(()=>{throw Error('PLATFORM_UPDATE_REQUIRED: 平台未回傳任務JSON');});
  if(!Array.isArray(data.items))throw Error('PLATFORM_UPDATE_REQUIRED: 任務API格式不符');
  if(this.config.autoSubmit===true&&data.capabilities?.automaticSubmission!==true)throw Error('PLATFORM_UPDATE_REQUIRED: 後端尚不支援送出結果紀錄，不啟動自動送出。');
 }
 async download(id){
  if(!Number.isSafeInteger(id)||id<1)throw Error('invalid_attachment_id');
  if(!this.service&&!this.cookie)await this.login();
  const r=await this.fetch(this.base+`/api/v1/orgs/${this.config.org}/energy/attachments/${id}/download`,{redirect:'error',headers:this.cookie?{cookie:this.cookie}:{},signal:AbortSignal.timeout(60000)});
  if(!r.ok)throw Error('attachment_download_'+r.status);
  const chunks=[];let length=0;for await(const chunk of r.body){length+=chunk.length;if(length>100*1024*1024)throw Error('attachment_too_large');chunks.push(chunk);}return Buffer.concat(chunks);
 }
 update(t,state,result={}){return this.post('/'+t.id,{token:t.token,state,result,saved:false,submitted:result.submitted??(state==='submission_unknown'?null:false)});}
}
// Persist before any browser interaction. Interrupted jobs never automatically refill.
export async function processTask(api,task,dir,fill,{submit}={}){
 const attempt=task.attempt??1;if(!Number.isSafeInteger(task.id)||task.id<1||!Number.isSafeInteger(attempt)||attempt<1)throw Error('invalid_task_attempt');
 const file=path.join(dir,attempt===1?`${task.id}.json`:`${task.id}-attempt-${attempt}.json`);await fs.mkdir(dir,{recursive:true});
 const persist=async(state,result)=>{const temp=file+'.tmp';await fs.writeFile(temp,JSON.stringify({id:task.id,state,result,task:{id:task.id,token:task.token,attempt}},null,2));await fs.rename(temp,file);};
 try{await fs.writeFile(file,JSON.stringify({id:task.id,state:'started'}),{flag:'wx'});}catch(e){if(e.code!=='EEXIST')throw e;const old=JSON.parse(await fs.readFile(file,'utf8'));
  if(['submitted','submission_unknown','submitting'].includes(old.state)){return {state:old.state==='submitting'?'submission_unknown':old.state,result:old.result};}
  await api.update(task,'needs_attention',{status:'local_previous_attempt',pending:['已有執行紀錄，請核對EF畫面；不自動重填'],submitted:false});return;
 }
 let timer,intent=false,filled;
 try{
  const fields=taskFields(task.payload);let stage='login';const pulse=()=>api.update(task,'claimed',{stage});await pulse();let invalid=false;
  timer=setInterval(()=>pulse().catch(()=>{invalid=true;}),30000);
  filled=await fill(fields,async step=>{if(typeof step==='string')stage=step;if(invalid)throw Error('approval_or_connection_changed');await pulse();});clearInterval(timer);if(invalid)throw Error('approval_or_connection_changed');
  let result=filled,state=completeFill(result)?'awaiting_manual_submit':'needs_attention';
  if(submit&&state==='awaiting_manual_submit'){
   await api.update(task,'submitting',filled);intent=true;await persist('submitting',filled);
   let submission;try{submission=await submit(filled);}catch(e){submission={status:'unknown',reason:e.message,observedAt:new Date().toISOString()};}
   const confirmed=submission?.status==='confirmed'&&/^[0-9]{12}$/.test(submission.receipt??'')&&!!submission.message&&!!submission.observedAt;
   state=confirmed?'submitted':'submission_unknown';result={...filled,submission,saved:false,submitted:confirmed?true:null,pending:confirmed?[]:['EF送出結果未確認；請查核EF，不會自動重送。']};
  }
  await persist(state,result);
  try{await api.update(task,state,result);}catch(e){await persist(state,{...result,platformSyncPending:true,platformSyncError:e.message});}
  return {state,result};
 }catch(e){const state=intent?'submission_unknown':'needs_attention';const result={...filled,status:'interrupted_or_failed',pending:[e.message],saved:false,submitted:intent?null:false};await persist(state,result);await api.update(task,state,result).catch(()=>{});return {state,result};}
 finally{clearInterval(timer);}
}
// Replay result delivery only, never browser actions. Also recover a crash after submission intent.
export async function syncTaskResults(api,dir){
 for(const name of await fs.readdir(dir).catch(()=>[])){if(!/^\d+(?:-attempt-\d+)?\.json$/.test(name))continue;const file=path.join(dir,name);const r=JSON.parse(await fs.readFile(file,'utf8'));if(r.platformSynced||!r.task||!['submitted','submission_unknown','submitting'].includes(r.state))continue;
 const state=r.state==='submitting'?'submission_unknown':r.state;const result=r.state==='submitting'?{...r.result,submitted:null,pending:['工具在送出期間中斷，需查核EF；不自動重送。']}:r.result;
 try{await api.update(r.task,state,result);const temp=file+'.tmp';await fs.writeFile(temp,JSON.stringify({...r,state,result,platformSynced:true},null,2));await fs.rename(temp,file);}catch(e){console.error('EF結果同步待重試：'+r.id+' '+e.message);}
 }
}
// 天能開票 SOP「相關憑證檢附」；只處理已配對的申請，絕不傳送或重試。
export async function verifyGreenetVoucher(frame,payload){
 if(payload.invoiceSop?.key!=='tianneng_invoice')return;
 const plan=payload.invoiceAttachmentPairing;
 if(payload.applicationType!=='invoice'||plan?.state!=='matched'||!['tiannengBill','taipowerFeeList'].every(role=>plan.parts?.some(p=>p.role===role&&p.pages?.length)))throw Error('天能憑證缺少已核對的主單或台電清單');
 const r=frame.locator('#MasterPage_MasterPageContent_odmfa012014_ctrolRadio1');
 const label='台電轉供單清單+天能電費單';
 if(await r.count()!==1||!await r.isVisible()||!await r.isEnabled())throw Error('找不到開票憑證「其他」，未傳送');
 await r.check({timeout:5000});
 await frame.waitForTimeout(450);
 const locate=()=>r.evaluate(el=>{
   document.querySelectorAll('[data-eo-proof]').forEach(x=>x.removeAttribute('data-eo-proof'));
   const a=el.getBoundingClientRect();
   const fields=[...document.querySelectorAll('input[type=text],input:not([type]),textarea')].filter(x=>{
     const b=x.getBoundingClientRect();
     return b.width&&b.height&&b.left>=a.right&&Math.min(a.bottom,b.bottom)>Math.max(a.top,b.top);
   });
   if(fields.length===1)fields[0].setAttribute('data-eo-proof','1');
   return fields.length;
 });
 const count=await locate();
 if(count>1)throw Error('開票憑證說明欄不唯一，未傳送');
 if(count===1){
   const input=frame.locator('[data-eo-proof="1"]');
   const old=await input.inputValue();
   if(!old){await input.fill(label,{timeout:3000});await input.blur();}
   await frame.waitForTimeout(300);
   if(await locate()!==1||await input.inputValue()!==label)throw Error('開票憑證說明與附件不符，未傳送');
 }
 if(!await r.isChecked())throw Error('開票憑證「其他」未勾選，未傳送');
 return {category:'其他',description:count?label:null,checked:true};
}
// One source can be linked to several contracts and to the uploaded bill.
export async function rentalUploadFiles(files){
 const unique=new Map(),names=new Set();
 for(const file of files){
  const key=file.hash.toLowerCase();
  if(!/^[0-9a-f]{64}$/.test(key))throw Error('invalid_rental_attachment_hash');
  if(unique.has(key)){unique.get(key).sourceIds.push(file.id);continue;}
  let name=file.name,target=file.path;
  if(names.has(name.normalize('NFC').toLowerCase())){
   name=String(file.id)+'_'+name;
   while(names.has(name.normalize('NFC').toLowerCase()))name='_'+name;
   target=path.join(path.dirname(file.path),name);
   await fs.copyFile(file.path,target);
  }
  names.add(name.normalize('NFC').toLowerCase());
  unique.set(key,{...file,name,path:target,sourceIds:[file.id]});
 }
 return [...unique.values()];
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
      await recheck('attachments');const refs=task.payload.attachments||[];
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
       files=await rentalUploadFiles(files);
       result.completion.rentalSources=files.map(({name,hash,sourceIds})=>({name,hash,sourceIds}));
       await recheck();
       files.push(await generateCalculationDocument(chromium,task,fields,path.join(attemptDir,'generated')));
       result.completion.calculationDocument={name:files.at(-1).name,hash:files.at(-1).hash};
       if(!task.payload.rental.agencyProject){files.push(await generateCalculationDocument(chromium,task,fields,path.join(attemptDir,'generated'),'notice'));
       result.completion.notificationDocument={name:files.at(-1).name,hash:files.at(-1).hash};}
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
      if(result.completion.attachments?.status!=='verified'||result.completion.attachments.count!==files.length)throw Error('attachment_count_unverified');if(task.payload.invoiceSop?.key==='tianneng_invoice')result.completion.voucher=await verifyGreenetVoucher(opened.frame,task.payload);
      await recheck('verified');result.completion.verified=result.pending.length===0&&result.fields.every(f=>['matched_ui','preserved'].includes(f.status));
     }catch(e){result.pending.push(e.message);result.status='partial_fill';
      const diagnostic=await completionDiagnostic(opened.frame).catch(()=>({error:'frame_unavailable'}));
      await fs.writeFile(path.join(attemptDir,'completion-diagnostic.json'),JSON.stringify(diagnostic,null,2));
     }
     await opened.page.screenshot({path:path.join(attemptDir,'filled.png'),fullPage:true}).catch(()=>{});
     return result;
}
export async function runApprovedJob({chromium,api,task,dir,config,credentials=process.env,headless=false}){
 let browser,context,opened,policy;const attemptDir=path.join(dir,`${task.id}-attempt-${task.attempt??1}`);await fs.mkdir(attemptDir,{recursive:true});
 try{
  const outcome=await processTask(api,task,dir,async(fields,recheck)=>{
   const type=fields.applicationType,key=type==='payment'?'EF_PAYMENT':'EF_INVOICE';
   browser=await chromium.launch({channel:'msedge',headless});context=await browser.newContext({viewport:headless?{width:1440,height:1000}:null});context.setDefaultTimeout(7000);policy=installDialogPolicy(context);
   opened=await loginAndOpen(context,{url:config.efUrl||'http://ef.jv-holding.com/efnet/',type,username:credentials[key+'_USER'],password:credentials[key+'_PASSWORD'],timeoutMs:config.loginTimeoutMs||90000});await recheck('fields');
   return fillApprovedTask({chromium,context,opened,fields,task,api,attemptDir,map:config.formMappings?.[type]||liveMappings[type],username:credentials[key+'_USER'],recheck,wait:config.fieldWaitMs??350});
  },config.autoSubmit===true?{submit:result=>submitApprovedForm({opened,policy,result,attemptDir,timeoutMs:config.submitTimeoutMs||30000})}:{});
  if(config.autoSubmit!==true&&browser?.isConnected()){
   const h=await handoffToOperator({browser,context,page:opened?.page,policy});await fs.writeFile(path.join(attemptDir,'operator-handoff.json'),JSON.stringify(h,null,2));
   if(['next','stop'].includes(h.action))await api.post(`/${task.id}/resolve`,{action:outcome.state==='awaiting_manual_submit'?'close':'cancel',attempt:task.attempt??1,expectedState:outcome.state,oldFormClosed:true,reason:'使用者結束未自動送出的預覽模式'});
   return {...outcome,stop:h.action==='stop'};
  }
  return outcome;
 }finally{if(browser)await browser.close();}
}
async function main(){
 const root=path.dirname(fileURLToPath(import.meta.url)),config=JSON.parse((await fs.readFile(path.join(root,'worker-config.json'),'utf8')).replace(/^\ufeff/,''));
 const serviceFile=path.join(root,'service-config.json');
 try{await fs.access(serviceFile);config.serviceFile=serviceFile;}catch(e){if(e.code!=='ENOENT')throw e;}
 const api=new Platform(config);
 for(let attempt=1;;attempt++){
  try{await api.preflight();break;}
  catch(e){
   if(attempt>=12||!/fetch failed|ECONNREFUSED|timeout|timed out|network/i.test(e.message))throw e;
   console.log('等待平台啟動，10 秒後重試 '+attempt+'/12');await new Promise(r=>setTimeout(r,10000));
  }
 }
 const dir=path.resolve(root,config.stateDir||'worker-state');await fs.mkdir(dir,{recursive:true});const releaseLock=await acquireWorkerLock(dir);
 const {chromium}=await import(pathToFileURL(path.join(config.collector,'node_modules/playwright-core/index.mjs')));const worker=os.hostname()+':'+process.pid;
 console.log(new Date().toISOString(),'EF 已連線，等待審核通過的任務，PID',process.pid);
 try{while(true){try{
  await syncTaskResults(api,dir);const {task}=await api.claim(worker);
  if(task){console.log(new Date().toISOString(),'EF 已取件',task.id);const outcome=await runApprovedJob({chromium,api,task,dir,config});console.log(`任務 ${task.id}：${outcome?.state||'needs_attention'}`);if(outcome?.stop)break;}
  else await new Promise(r=>setTimeout(r,config.pollMs||2000));
 }catch(e){console.error('取件暫停：'+e.message);await new Promise(r=>setTimeout(r,30000));}}}finally{await releaseLock();}
}
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url)await main();
