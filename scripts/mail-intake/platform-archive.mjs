import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {classifyArchive,runArchiveWorker} from './share-archive.mjs';

// Platform-backed queue includes manual uploads; no dependence on local intake state.
export async function archivePlatform({request,download,stateDir,run=runArchiveWorker,budgetMs=120000}){
 const {config}=await request('GET','/archive/config');
 if(!config?.enabled)return [];
 await fs.mkdir(stateDir,{recursive:true});
 const report=[],started=Date.now();const cursor=path.join(stateDir,'cursor.json');let after=0;try{after=JSON.parse(await fs.readFile(cursor,'utf8')).after||0;}catch(e){if(e.code!=='ENOENT')throw e;}
 const saveCursor=async value=>{await fs.writeFile(cursor+'.tmp',JSON.stringify({after:value}));await fs.rename(cursor+'.tmp',cursor);};
 do{
  const page=await request('GET',`/archive/tasks?after=${after}`);
  for(const row of page.items){
   if(Date.now()-started>=budgetMs){await saveCursor(after);return report;}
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
      result=await run({source:cache,hash:p.hash,originalFilename:p.originalFilename,documents:p.documents},p.config);
     }catch(e){result={status:'retry',reason:e.code??e.message};}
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
