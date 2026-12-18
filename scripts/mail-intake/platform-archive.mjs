import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {classifyArchive,runArchiveWorker,ensurePath} from './share-archive.mjs';

// Platform-backed queue includes manual uploads; no dependence on local intake state.
export async function archivePlatform({request,download,stateDir,run=runArchiveWorker,budgetMs=120000,readyOnly=true}){
 const {config}=await request('GET','/archive/config');
 if(!config?.enabled)return [];
 await fs.mkdir(stateDir,{recursive:true});
 const report=[],started=Date.now();const cursor=path.join(stateDir,'cursor.json');let after=0;try{after=JSON.parse(await fs.readFile(cursor,'utf8')).after||0;}catch(e){if(e.code!=='ENOENT')throw e;}
 const saveCursor=async value=>{await fs.writeFile(cursor+'.tmp',JSON.stringify({after:value}));await fs.rename(cursor+'.tmp',cursor);};
 do{
  const page=await request('GET',`/archive/tasks?after=${after}${readyOnly?'&readyOnly=true':''}`);
  for(const row of page.items){
   if(Date.now()-started>=budgetMs){await saveCursor(after);return report;}
   if(['retained','waiting_review'].includes(row.state)){after=row.id;continue;}
   let task;
   try{
    const r=await request('POST',`/archive/tasks/${row.id}/claim`,{});task=r.task;
    if(!task)continue;
    const p=task.payload;let result;
    try{if(p.incomplete)throw Error('incomplete_pdf_requires_review');classifyArchive(p.documents,p.config);}catch(e){result={status:'needs_metadata',reason:e.message};}
    if(!result){
     if(!Number.isSafeInteger(task.id)||! /^[a-f0-9]{64}$/i.test(p.hash))throw Error('invalid_archive_identity');
     const cache=path.join(stateDir,`${task.id}-${p.hash}.pdf`);
     try{
      if(!/^[a-f0-9]{64}$/i.test(p.hash)||p.hashAlgorithm!=='sha256')throw Error('unsupported_source_hash');
      const bytes=await download(p.id);
      if(bytes.length>100*1024*1024)throw Error('source_too_large');
      if(createHash('sha256').update(bytes).digest('hex')!==p.hash)throw Error('source_hash_changed');
      await fs.writeFile(cache,bytes);
      result=await run({source:cache,hash:p.hash,originalFilename:p.originalFilename,documents:p.documents,verifiedFeePages:p.verifiedFeePages},p.config);
     }catch(e){result={status:['unmatched_fee_pages','station_label_too_long','no_clear_station_area','unsupported_page_size'].includes(e.message)?'needs_metadata':'retry',reason:e.code??e.message};}
     finally{await fs.unlink(cache).catch(e=>{if(e.code!=='ENOENT')report.push({id:row.id,status:'cache_cleanup_failed',reason:e.code});});}
    }
    // Lost acknowledgement is safe: lease expiry retries a hash-checked exclusive copy.
    await request('POST',`/archive/tasks/${task.id}/report`,{...result,hash:p.hash,token:task.token,revision:task.revision});
    report.push({id:row.id,...result});
   }catch(e){report.push({id:row.id,status:'archive_error',reason:e.message});}
   finally{after=row.id;await saveCursor(after);}
  }
  after=page.nextAfter;await saveCursor(after||0);
 }while(after);
 await fs.writeFile(path.join(stateDir,'platform-archive-last-run.json'),JSON.stringify({at:new Date().toISOString(),report},null,2));
 return report;
}


import {rentApplicationHtml,rentCalculationDescription} from './form-fields.generated.mjs';
const safeSegment=value=>String(value||'未指定').replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').slice(0,65).replace(/[. ]+$/g,'')||'_';
const escapeText=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const digest=b=>createHash('sha256').update(b).digest('hex');

// Immutable revision folders. Only a completely verified folder becomes visible.
export async function archiveRent({request,download,config}){
 if(!config?.enabled||!path.isAbsolute(config.root))return [];
 const {jobs}=await request('GET','/archive/rent');
 const report=[];
 for(const {taskId,revision,snapshot} of jobs){
  let tmp,result;
  try{
   const r=snapshot.rental;
   if(!Number.isSafeInteger(taskId)||!/^[a-f0-9]{64}$/.test(revision)||snapshot.kind!=='rent'||r.application.state!=='dataConfirmed'||r.application.stale||!r.grossRent)throw Error('invalid_snapshot');
   await fs.access(config.root);
   const dir=path.join(config.root,path.basename(config.root)==='案場電費單據'?'':'案場電費單據','租金付款',safeSegment(r.periodStart)+'_'+safeSegment(r.periodEnd));
   const dest=path.join(dir,'#'+taskId+'_'+safeSegment(r.stationName)+'_'+revision.slice(0,12));
   await fs.mkdir(dir,{recursive:true});
   const fields={...r.application.fields,payee:r.payee,amount:r.grossRent,subtotal:r.grossRent,currency:'TWD',expenseDescription:rentCalculationDescription(r)};
   const table=(headers,rows)=>'<table border="1">'+[headers,...rows].map(row=>'<tr>'+row.map(v=>'<td>'+escapeText(v)+'</td>').join('')+'</tr>').join('')+'</table>';
   const html='<meta charset="utf-8"><style>body{font:16px sans-serif}td{padding:6px}</style>';
   const amounts=r.monthlyBreakdown??[];
   const items=r.components??[r];
   const calc=html+'<h1>租金計算表</h1><p>'+escapeText([r.stationName,r.periodStart,r.periodEnd,r.formulaSummary].join(' · '))+'</p>'+
     table(['案場','收款人','原試算','本期調整','原因'],items.map(i=>[i.stationName,i.payee,r.paymentGroup?.calculation==='fixedGroupOnce'?'併入整組，不另付':(i.adjustment?.original??i.grossRent),i.adjustment?.delta??0,i.adjustment?.reason]))+
     table(['電號','來源','開始','截止','收入','比例','原始附件'],items.flatMap(i=>(i.lines??[]).map(l=>[i.customerNumber,l.source,l.start,l.end,l.income,i.percent,l.attachmentId])))+
     (amounts.length?table(['月份','電號','收入','比例','未取整','取整'],amounts.map(m=>[m.month,m.meter,m.income,m.percent,m.raw,m.base])):'')+
     (r.monthlyTotals?.length?table(['月份','月租合計','本月稅額'],r.monthlyTotals.map(m=>[m.month,m.base,m.tax??'整期計稅'])):'')+
     (r.paymentGroup?.calculation==='fixedGroupOnce'?'<p>各案共用同一筆固定租金，整組只支付一次。</p>':'')+
     (r.adjustment?table(['調整前','尾差','原因'],[[r.adjustment.original,r.adjustment.delta,r.adjustment.reason]]):'')+
     '<p>本期付款金額 '+escapeText(r.grossRent)+' 元</p>';
   const {calculationHtml,readFields,rentalCsv}=await import('./pdf-station-label.generated.mjs');
   const efHtml=calculationHtml({id:taskId,payload:snapshot},readFields(rentalCsv(r)));
   const outputs=new Map([['EF租金計算表.html',Buffer.from(efHtml)],['租金計算表.html',Buffer.from(calc)],['付款申請單.html',Buffer.from(html+rentApplicationHtml({...r.application,fields}))],['核對紀錄.json',Buffer.from(JSON.stringify({taskId,revision,snapshot},null,2))]]);
   const sources=snapshot.attachments.map(a=>{
    if(!Number.isSafeInteger(a.id)||a.hashAlgorithm!=='sha256'||!/^[a-f0-9]{64}$/.test(a.hash))throw Error('unsupported_source_hash');
    return {...a,name:a.id+'_'+safeSegment(a.originalFilename)};
   });
   const expected=[...Array.from(outputs,([name,b])=>({name,hash:digest(b)})),...sources];
   const verify=async folder=>{for(const f of expected)if(digest(await fs.readFile(path.join(folder,f.name)))!==f.hash)throw Error('archive_hash_mismatch');};
   const exists=await fs.stat(dest).then(()=>true,e=>{if(e.code==='ENOENT')return false;throw e;});
   if(!exists){
    tmp=await fs.mkdtemp(path.join(dir,'.pending-'));
    for(const [name,bytes] of outputs)await fs.writeFile(path.join(tmp,name),bytes,{flag:'wx'});
    for(const a of sources){
     const bytes=await download(a.id);
     if(digest(bytes)!==a.hash)throw Error('source_hash_changed');
     await fs.writeFile(path.join(tmp,a.name),bytes,{flag:'wx'});
    }
    await verify(tmp);await fs.rename(tmp,dest);tmp=null;
   }
   await verify(dest);
   result={taskId,revision,state:'archived',destination:dest};
  }catch(e){result={taskId,revision,state:'retry',reason:e.code??e.message};}
  finally{if(tmp)await fs.rm(tmp,{recursive:true,force:true}).catch(()=>{});}
  await request('POST','/archive/rent/result',result);
  report.push({...result,status:result.state==='retry'?'archive_error':'archived'});
 }
 return report;
}

export async function archiveInvoices({request,download,config}){
 if(!config?.enabled)return [];
 const report=[],root=path.resolve(config.root);
 for(const {taskId,revision,destination:source,plan,attachments} of (await request('GET','/archive/invoices')).jobs){
  let result;
  try{
   const rel=path.relative(root,path.dirname(path.resolve(source)));
   if(!rel||path.isAbsolute(rel)||rel.split(path.sep).includes('..'))throw Error('invalid_source_directory');
   const dir=await ensurePath(root,[...rel.split(path.sep),'合併開票附件']);
   const {mergeInvoicePdf}=await import('./pdf-station-label.generated.mjs');
   const pdf=await mergeInvoicePdf(plan,async id=>{
    const ref=attachments.find(a=>a.id===id);
    if(ref?.hashAlgorithm!=='sha256')throw Error('unsupported_source_hash');
    const bytes=await download(id);
    if(digest(bytes)!==ref.hash)throw Error('source_hash_changed');
    return bytes;
   });
   const hash=digest(pdf),destination=path.join(dir,safeSegment(plan.filename?.replace(/\.pdf$/i,''))+'_'+hash.slice(0,12)+'.pdf');
   const temp=await fs.mkdtemp(path.join(dir,'.tmp-'));
   try{
    const file=path.join(temp,'merged.pdf');
    await fs.writeFile(file,pdf,{flag:'wx'});
    await fs.copyFile(file,destination,fs.constants.COPYFILE_EXCL).catch(e=>{if(e.code!=='EEXIST')throw e;});
    if(!(await fs.lstat(destination)).isFile()||digest(await fs.readFile(destination))!==hash)throw Error('invoice_readback_failed');
   }finally{await fs.rm(temp,{recursive:true,force:true});}
   result={state:'archived',destination,hash};
  }catch(e){result={state:'retry',reason:e.code||e.message};}
  await request('POST','/archive/invoices/result',{taskId,revision,...result});
  report.push({taskId,status:result.state==='archived'?'archived':'archive_error',...result});
 }
 return report;
}
