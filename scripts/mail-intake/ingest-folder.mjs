import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

import {archiveBatch} from './share-archive.mjs';
import {acquireLock} from './process-lock.mjs';
import {applicationFieldRows,paymentFormHtml,rentApplicationHtml,rentPreviewFields,rentCalculationDescription,rentDocumentChecklistHtml} from './form-fields.generated.mjs';

const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const fieldNames={applicant:'申請人',department:'申請部門',paymentDate:'指定付款日',companyCode:'公司代碼',companyName:'公司名稱'};
function rentGaps(r){return [...new Set([...(r.issues??[]),...(r.sourceBlockers??[]),...(r.requirements??[]),...(r.warnings??[]),...(r.application?.missingFields??[]).map(k=>`尚缺${fieldNames[k]??k}`)])];}
export async function files(root) {
  const result = [];
  const entries=await fs.readdir(root,{withFileTypes:true}).catch(e=>{if(e.code==='ENOENT')return [];throw e;});
  for (const entry of entries) {
    const name = path.join(root, entry.name);
    if (entry.isDirectory()) result.push(...await files(name));
    else if (entry.isFile() && /\.pdf$/i.test(entry.name)) result.push(name);
  }
  return result.sort();
}
export function readableForm(application) {
  const main=paymentFormHtml(application);
  return `<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><title>EasyFlow 待審申請表</title><style>body{font:16px "Microsoft JhengHei",sans-serif;max-width:960px;margin:32px auto;color:#302440}h1{color:#654389}table{width:100%;border-collapse:collapse}th,td{padding:10px;border:1px solid #ddd;text-align:left}.pending{background:#fff4ce}</style><h1>EasyFlow ${application.applicationType==='invoice'?'開立發票':application.applicationType==='payment'?'付款':'類型待確認'}申請表</h1><p>待人工審核・尚未送出 EasyFlow。黃色為待補資料。</p>${main}<table>${applicationFieldRows(application)}</table><h2>來源附件</h2><ul>${application.attachments.map(a=>`<li>${escape(a.originalFilename)}</li>`).join('')}</ul><h2>待確認</h2><ul>${application.pending.map(p=>`<li>${escape(p.message)}</li>`).join('')}</ul></html>`;
}

export function readableRent(r){
 r={issues:[],lines:[],...r};
 const f={...r.application?.fields,amount:r.grossRent,subtotal:r.grossRent,payee:r.payee,currency:'TWD',expenseDescription:rentCalculationDescription(r),paymentDeadline:r.paymentDeadline};
 return `<!doctype html><meta charset="utf-8"><title>租金付款預覽</title><style>body{font:16px/1.7 sans-serif;max-width:1000px;margin:40px auto;color:#34243e}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ddd;padding:10px;text-align:left}</style><h1>${escape(r.stationName)}｜租金付款預覽</h1><p>尚未送出EasyFlow；請至平台核對最新資料與審核。</p>${rentApplicationHtml({...r.application,fields:f})}<table>${rentPreviewFields(r).map(([k,v])=>`<tr><th>${escape(k)}</th><td>${escape(v??'待補資料')}</td></tr>`).join('')}</table>${rentDocumentChecklistHtml(r,r.invoiceTiming??'unknown')}<h2>尚缺資料</h2><ul>${rentGaps(r).map(s=>`<li>${escape(s)}</li>`).join('')}</ul><h2>規則資料備註</h2><ul>${(r.notes??[]).map(s=>`<li>${escape(s)}</li>`).join('')}</ul>`;
}

/** One bounded scan. Reuses persisted batch IDs; never submits/approves or changes source files. */
export async function ingestFolder(config, fetcher = fetch) {
  const base = new URL(config.baseUrl);
  if (base.protocol!=='https:' && !(base.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(base.hostname))) throw Error('請使用 HTTPS；只有本機允許 HTTP');
  if (base.username || base.password || base.search || base.hash || base.pathname!=='/') throw Error('base-url 必須是平台根網址');
  if (!Number.isSafeInteger(config.orgId)||config.orgId<1) throw Error('org-id 必須指定正確組織');
  let reviewOrigin=base.origin;
  if(config.serviceFile){
    const {serviceClient}=await import('../secure-access/service-client.mjs');
    const service=serviceClient(config.serviceFile,'intake',base.origin,config.orgId);
    fetcher=service.send; reviewOrigin=service.webOrigin;
  }else if (!config.username||!config.password) throw Error('請設定 EO_INTAKE_USER 與 EO_INTAKE_PASSWORD');
  await fs.mkdir(config.stateDir,{recursive:true});
  const lockPath=path.join(config.stateDir,'scan.lock');
  const releaseLock=await acquireLock(lockPath);
  try {
    const statePath=path.join(config.stateDir,'state.json');
    let state;
    try { state=JSON.parse(await fs.readFile(statePath,'utf8')); }
    catch(e) { if(e.code==='ENOENT')state={version:1,target:`${base.origin}/org/${config.orgId}`,files:{}};else throw e; }
    if(state.target!==`${base.origin}/org/${config.orgId}`)throw Error('此狀態資料屬於其他平台或組織，請使用另一個 state 目錄');
    const persist=async()=>{await fs.writeFile(statePath+'.tmp',JSON.stringify(state,null,2));await fs.rename(statePath+'.tmp',statePath);};
    let cookie;
    if(!config.serviceFile){
    const login=await fetcher(base.origin+'/api/v1/auth/login',{method:'POST',redirect:'error',headers:{'content-type':'application/json'},body:JSON.stringify({username:config.username,password:config.password}),signal:AbortSignal.timeout(30000)});
    if(!login.ok)throw Error(`平台登入失敗：${login.status}`);
    cookie=login.headers.get('set-cookie')?.split(';')[0];if(!cookie)throw Error('登入沒有取得 session');
    }
    const prefix=`/api/v1/orgs/${config.orgId}/energy`;
    const request=async(method,url,body)=>{
      const r=await fetcher(base.origin+prefix+url,{method,redirect:'error',headers:{...(cookie?{cookie}:{}),...(body instanceof FormData?{}:{'content-type':'application/json'})},body:body===undefined?undefined:body instanceof FormData?body:JSON.stringify(body),signal:AbortSignal.timeout(60000)});
      if(!r.ok)throw Error(`平台 ${method} ${url} 回應 ${r.status}`);
      return r.json();
    };
    const report=[];
    const receipts=[];
    if(config.metadataDirectory){
      for(const file of await fs.readdir(config.metadataDirectory).catch(e=>{if(e.code==='ENOENT')return [];throw e;})){
        if(!file.endsWith('.json'))continue;
        try{
          const r=JSON.parse(await fs.readFile(path.join(config.metadataDirectory,file),'utf8'));
          if(typeof r.savedPath!=='string'||!r.savedPath||!r.sha256||!r.messageId)throw Error('invalid receipt');
          receipts.push(r);
        }catch{report.push({name:file,status:'invalid_receipt',message:'下載紀錄無法讀取，未作為上傳依據'});}
      }
    }
    const disk=await files(config.folder);
    const known=new Set(disk.map(n=>path.resolve(n)));
    const auditByPath=new Map();
    const byHash=new Map(),byPath=new Map();
    for(const r of receipts){
      if(!/\.pdf$/i.test(r.savedPath))continue;
      const key=path.resolve(r.savedPath);
      if(!byPath.has(key))byPath.set(key,[]);
      byPath.get(key).push(r);
      if(!byHash.has(r.sha256))byHash.set(r.sha256,[]);
      byHash.get(r.sha256).push(r);
    }
    for(const name of disk) {
      try {
      const stat=await fs.stat(name);
      if(!config.metadataDirectory&&Date.now()-stat.mtimeMs<(config.stableMs??30000)){report.push({name,status:'still_downloading'});continue;}
      if(stat.size>100*1024*1024){report.push({name,status:'too_large'});continue;}
      const bytes=await fs.readFile(name),hash=createHash('sha256').update(bytes).digest('hex');
      auditByPath.set(name,{hash,mailCount:new Set(byHash.get(hash)?.map(r=>r.messageId)).size});
      const afterRead=await fs.stat(name);
      if(afterRead.size!==stat.size||afterRead.mtimeMs!==stat.mtimeMs){report.push({name,status:'still_downloading'});continue;}
      if(!bytes.subarray(0,1024).includes(Buffer.from('%PDF-'))){report.push({name,status:'not_pdf'});continue;}
      const sources=byPath.get(path.resolve(name))??[];
      if(config.metadataDirectory){
        if(!sources.length){report.push({name,status:'awaiting_download_receipt'});continue;}
        if(sources.some(r=>r.sha256!==hash)){report.push({name,status:'receipt_content_mismatch'});continue;}
      }
      let entry=state.files[hash];
      if(entry&&config.skipPlatformArchive&&config.archive?.enabled){entry.archiveSource=name;await persist();}
      const provenance=(byHash.get(hash)??sources).map(({messageId,sourceUrl,subject,name,key,receivedDate,receivedAt})=>({messageId,sourceUrl,subject,name,key,receivedDate,receivedAt}));
      if(entry&&provenance.length){entry.sources=[...new Map([...(entry.sources??[]),...provenance].map(r=>[r.key||r.messageId,r])).values()];await persist();}
      const mailSources=[...new Map(provenance.filter(r=>r.receivedDate||r.receivedAt).map(({messageId,receivedDate,receivedAt})=>[messageId,{messageId,receivedDate,receivedAt}])).values()];
      const syncMail=async()=>{const signature=JSON.stringify(mailSources);if(entry?.batchId&&mailSources.length&&entry.mailDateSignature!==signature){await request('POST',`/ingest-batches/${entry.batchId}/mail-source`,{mailSources});entry.mailDateSignature=signature;await persist();}};
      await syncMail();
      if(config.uploadOnly&&entry?.status==='handed_off'){report.push({name,status:'already_prepared',batchId:entry.batchId});continue;}
      if(entry?.status==='supporting'&&!config.refreshForms){report.push({name,status:'already_prepared',batchId:entry.batchId});continue;}
      if(entry?.status==='ready'&&entry.formsVersion===2&&!config.refreshForms){report.push({name,status:'already_prepared',billId:entry.billId,reviewUrl:entry.reviewUrl,bills:entry.bills,rentForms:entry.rentForms});continue;}
      if(entry?.status==='creating'){report.push({name,status:'needs_reconciliation',reason:'上次建立批次的回應不明，請核對平台後處理，避免重複上傳'});continue;}
      try {
        if(!entry){
          entry=state.files[hash]={name,hash,status:'creating',sources:provenance};await persist();
          const batch=await request('POST','/ingest-batches',{fileCount:1,note:config.selectedFolder?'':'收信資料夾自動匯入（待人工審核）'});
          entry.batchId=batch.id;entry.status='created';await persist();
        }
        await syncMail();
        let batch=await request('GET',`/ingest-batches/${entry.batchId}`);
        if(!batch.items?.length){
          if(entry.status==='uploading')throw Error('上次上傳回應不明，請核對平台批次後再重試');
          entry.status='uploading';await persist();
          const form=new FormData();form.append('file',new Blob([bytes],{type:'application/pdf'}),path.basename(name));
          await request('POST',`/ingest-batches/${entry.batchId}/attachments`,form);
          entry.status='uploaded';await persist();
          batch=await request('GET',`/ingest-batches/${entry.batchId}`);
        }
        const original=batch.items.find(i=>i.originalFilename===path.basename(entry.name));
        if(!original || batch.items.some(i=>i.attachmentId && original.attachmentId && i.attachmentId!==original.attachmentId))throw Error('批次內容不符，請人工核對，未繼續');
        let item=original;
        if(!item.billId && item.status==='uploaded')await request('POST',`/ingest-batches/${entry.batchId}/recognize`,{});
        if(config.uploadOnly){
          entry.status='handed_off';await persist();
          report.push({name,status:'handed_off',batchId:entry.batchId});continue;
        }
        const until=Date.now()+(config.waitMs??120000);
        const waiting=()=>batch.items.some(i=>['uploaded','recognizing'].includes(i.status));
        while(waiting() && Date.now()<until){
          await sleep(config.pollMs??2000);
          batch=await request('GET',`/ingest-batches/${entry.batchId}`);item=batch.items[0];
        }
        const billItems=batch.items.filter(i=>i.billId);
        if(!billItems.length && item.rentalWorksheet){
          entry.status=item.rentPayment?'ready':'needs_rule';entry.formsVersion=2;
          entry.reviewUrl=`${reviewOrigin}/admin/#/energyIngestConsole/${entry.batchId}?item=${item.id}&org=${config.orgId}`;
          const rentForms=[];
          if(item.rentPayment){
            const rent=await request('GET',`/stations/${item.rentPayment.stationId}/rent-payment`);
            const output=path.join(config.stateDir,'forms');await fs.mkdir(output,{recursive:true});
            for(const [n,r] of (rent.items??[]).entries()){
              const html=path.join(output,`${hash}-worksheet-${n}.html`);await fs.writeFile(html,readableRent(r));
              rentForms.push({stationName:r.stationName,periodStart:r.periodStart,periodEnd:r.periodEnd,html,amount:r.grossRent??null});
            }
            if(!rentForms.length)entry.status='needs_rule';
          }
          entry.rentForms=rentForms;await persist();report.push({name,status:entry.status==='ready'?'rental_prepared':'needs_rule',batchId:entry.batchId,reviewUrl:entry.reviewUrl,rentForms,message:item.classifyReason});continue;
        }
        if(!billItems.length){entry.status=item.status;await persist();report.push({name,status:item.status,batchId:entry.batchId});continue;}
        const output=path.join(config.stateDir,'forms');await fs.mkdir(output,{recursive:true});
        const bills=[],rentForms=[],seen=new Set(),missing=[];
        for(const billItem of billItems){
          const application=await request('GET',`/bills/${billItem.billId}/easyflow-application`);
          const html=path.join(output,`${hash}-bill-${billItem.billId}.html`);
          await fs.writeFile(html,readableForm(application));
          const reviewUrl=`${reviewOrigin}/admin/#/energyIngestConsole/${entry.batchId}?item=${billItem.id}&org=${config.orgId}`;
          bills.push({billId:billItem.billId,html,reviewUrl});
          const rent=await request('GET',`/bills/${billItem.billId}/rent-payment`);
          const station=application.fields.find(f=>f.key==='siteName')?.value??'未對應案場';
          if(!rent.items?.length)missing.push({station,billId:billItem.billId,missing:['尚無對應租金規則或期間資料'],reviewUrl});
          for(const r of rent.items??[]){
            const key=JSON.stringify([r.stationId,r.ruleId,r.periodStart,r.periodEnd]);if(seen.has(key))continue;seen.add(key);
            const file=path.join(output,`${hash}-rent-${createHash('sha256').update(key).digest('hex').slice(0,16)}.html`);
            await fs.writeFile(file,readableRent(r));
            const gaps=rentGaps(r);
            rentForms.push({stationId:r.stationId,stationName:r.stationName,periodStart:r.periodStart,periodEnd:r.periodEnd,amount:r.grossRent??null,html:file,missing:gaps,reviewState:r.application?.state??'draft'});
            if(gaps.length)missing.push({station:r.stationName,periodStart:r.periodStart,periodEnd:r.periodEnd,missing:gaps,reviewUrl});
          }
        }
        const unresolved=batch.items.filter(i=>!i.billId&&['failed','unclassified','uploaded','recognizing'].includes(i.status));
        entry.status=unresolved.length?'partial':'ready';entry.formsVersion=2;entry.billId=bills[0].billId;entry.bills=bills;entry.rentForms=rentForms;entry.reviewUrl=bills[0].reviewUrl;
        await fs.writeFile(path.join(output,`${hash}-missing.json`),JSON.stringify({source:name,missing,unresolved},null,2));
        await persist();report.push({name,status:unresolved.length?'partial':'prepared',batchId:entry.batchId,billId:entry.billId,reviewUrl:entry.reviewUrl,html:bills[0].html,bills,rentForms,missing,unresolved});
      } catch(e) {report.push({name,status:'error',batchId:entry?.batchId,message:e.message});}
      } catch(e) {report.push({name,status:'error',message:e.message});}
    }
    for(const [hash,group] of byHash){
      const existing=state.files[hash];
      if(existing?.batchId && ['handed_off','ready','supporting'].includes(existing.status))continue;
      for(const r of group)if(!known.has(path.resolve(r.savedPath))){
        report.push({name:path.basename(r.savedPath),hash,status:'download_missing',message:'有下載紀錄，未找到 PDF 或已交付批次'});
      }
    }
    if(config.mailAudit){
      for(const row of report)Object.assign(row,auditByPath.get(row.name));
      const scan=config.mailAudit;
      const done=report.filter(r=>['prepared','rental_prepared','supporting','handed_off'].includes(r.status));
      const duplicates=report.filter(r=>r.status==='already_prepared');
      const complete=new Set([...done,...duplicates]);
      const issues=report.filter(r=>!complete.has(r));
      const prior=config.priorReady;
      if(prior)for(const row of done)row.origin=prior.has(row.name)?'backlog':'new_file';
      const summary={newUploads:prior?done.filter(r=>r.origin==='new_file').length:null,backlogUploads:prior?done.filter(r=>r.origin==='backlog').length:null,messages:scan.messages,downloaded:scan.downloaded,pendingRetries:scan.pendingRetries,failed:scan.failed,
        scanError:!!(scan.error||scan.exitCode||scan.scanIncomplete),skipped:scan.skipped,existing:scan.existing,contentDuplicates:scan.contentDuplicates,noAttachmentDetected:scan.noAttachmentDetected,uploaded:done.length,duplicates:duplicates.length,pending:issues.length,
        issues:[...(scan.errors??[]),...issues].slice(0,100).map(({name,status,batchId})=>({name:path.basename(name),status,batchId}))};
      try{await request('POST','/archive/mail-audit',summary);}
      catch(e){report.push({status:'audit_failed',message:e.message});}
    }
    // Only explicit legacy offline callers opt in. The Windows platform agent owns the queue.
    let archiveReport=[];
    if(config.skipPlatformArchive&&config.archive?.enabled){
      try{
        const jobs=[];
        for(const entry of Object.values(state.files)){
          if(!entry.bills?.length)continue;
          const originalNames=[...new Set((entry.sources??[]).map(s=>s.name).filter(Boolean))];
          const job={source:entry.archiveSource??entry.name,hash:entry.hash,originalFilename:originalNames.length===1?originalNames[0]:path.basename(entry.name),documents:[]};
          try{
            if(entry.status!=='ready')throw Error('incomplete_pdf_requires_review');
            for(const b of entry.bills){
              const bill=await request('GET',`/bills/${b.billId}`);
              const application=await request('GET',`/bills/${b.billId}/easyflow-application`);
              job.documents.push({bill,application});
            }
          }catch(e){job.error=e.message;job.documents=[];}
          jobs.push(job);
        }
        archiveReport=await archiveBatch(jobs,config.archive,path.join(config.stateDir,'archive'));
      }catch(e){archiveReport=[{status:'archive_error',reason:e.message}];}
      const counts={};for(const item of archiveReport)counts[item.status]=(counts[item.status]??0)+1;
      report.push({status:'archive_summary',counts,reportPath:path.join(config.stateDir,'archive','archive-last-run.json'),issues:archiveReport.filter(r=>['archive_error','needs_metadata','retry','retry_wait','classification_changed_needs_review','archived_conflict'].includes(r.status))});
    }
    await fs.writeFile(path.join(config.stateDir,'last-run.json'),JSON.stringify({at:new Date().toISOString(),report,archiveReport},null,2));
    return report;
  } finally {await releaseLock();}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
  const args=process.argv.slice(2),get=k=>args[args.indexOf(k)+1];
  const required=['--folder','--state','--base-url','--org-id'];
  if(required.some(k=>!args.includes(k)))throw Error('用法：node ingest-folder.mjs --folder <ready目錄> --state <狀態目錄> --base-url <平台網址> --org-id <組織ID>');
  let archive;
  try{archive=JSON.parse((await fs.readFile(args.includes('--archive-config')?get('--archive-config'):new URL('./archive-config.json',import.meta.url),'utf8')).replace(/^\uFEFF/,''));}
  catch(e){if(e.code!=='ENOENT')console.error('公槽設定無法讀取，本輪不歸檔，平台匯入繼續：'+e.message);}
  ingestFolder({archive,uploadOnly:args.includes('--upload-only'),selectedFolder:args.includes('--selected-folder'),serviceFile:args.includes('--service-file')?get('--service-file'):undefined,folder:get('--folder'),stateDir:get('--state'),baseUrl:get('--base-url'),orgId:Number(get('--org-id')),metadataDirectory:args.includes('--metadata')?get('--metadata'):undefined,refreshForms:args.includes('--refresh-forms'),username:process.env.EO_INTAKE_USER,password:process.env.EO_INTAKE_PASSWORD})
    .then(r=>{console.log(JSON.stringify(r,null,2));if(r.some(x=>['error','needs_reconciliation','failed','unclassified','too_large','not_pdf','needs_rule','partial','invalid_receipt','receipt_content_mismatch'].includes(x.status)))process.exitCode=1;})
    .catch(e=>{console.error(e.message);process.exitCode=1;});
}
