import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {archivePlatform,archiveRent,archiveInvoices} from './platform-archive.mjs';
import {acquireLock} from './process-lock.mjs';

// Separate session and state. There is no upload, approval or EF API here.
export function createArchiveSession({baseUrl,orgId,username,password,service=false},send=fetch){
 const origin=new URL(baseUrl).origin;
 if(origin!==baseUrl || !(origin.startsWith('https://')||new URL(origin).hostname==='127.0.0.1')||!Number.isSafeInteger(orgId)||orgId<1)throw Error('invalid_target');
 const api=origin+'/api/v1/orgs/'+orgId+'/energy';
 let cookie;
 async function call(method,url,body){
  if(!service&&!cookie){
   const login=await send(origin+'/api/v1/auth/login',{method:'POST',redirect:'error',headers:{'content-type':'application/json'},body:JSON.stringify({username,password}),signal:AbortSignal.timeout(30000)});
   if(!login.ok)throw Error('login_'+login.status);
   cookie=login.headers.get('set-cookie')?.split(';')[0];
   if(!cookie)throw Error('login_missing_session');
  }
  const r=await send(api+url,{method,redirect:'error',headers:{...(cookie?{cookie}:{}),'content-type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(60000)});
  if(r.status===401)cookie=null;
  if(!r.ok)throw Error('archive_'+r.status);
  return r;
 }
 return {
  request:async(method,url,body)=>{
   if(!url.startsWith('/archive/'))throw Error('unexpected_route');
   return (await call(method,url,body)).json();
  },
  download:async id=>{
   if(!Number.isSafeInteger(id)||id<1)throw Error('invalid_attachment');
   const r=await call('GET','/attachments/'+id+'/download');
   const chunks=[];let length=0;
   for await(const part of r.body){
    length+=part.length;if(length>104857600)throw Error('source_too_large');
    chunks.push(part);
   }
   return Buffer.concat(chunks);
  }
 };
}
async function main(){
 const {baseUrl,orgId,serviceFile}=JSON.parse((await fs.readFile('target.json','utf8')).replace(/^\uFEFF/,''));
 const stateDir=path.resolve('state');
 await fs.mkdir(stateDir,{recursive:true});
 const release=await acquireLock(path.join(stateDir,'agent.lock'));
 const send=serviceFile?(await import('./service-client.mjs')).serviceClient(serviceFile,'intake',baseUrl,orgId).send:fetch;
 const session=createArchiveSession({baseUrl,orgId,username:process.env.EO_ARCHIVE_USER,password:process.env.EO_ARCHIVE_PASSWORD,service:!!serviceFile},send);
 delete process.env.EO_ARCHIVE_USER;delete process.env.EO_ARCHIVE_PASSWORD;
 const once=process.argv.includes('--once');
 const status=async info=>{
  const file=path.join(stateDir,'health.json');
  await fs.writeFile(file+'.tmp',JSON.stringify({at:new Date().toISOString(),pid:process.pid,...info}));
  await fs.rename(file+'.tmp',file);
  await session.request('POST','/archive/heartbeat',{state:info.state}).catch(()=>{});
 };
 let auditAt=Date.now()+3600000;
 try{
  do{
   let pause=20000;
   try{
    const {config}=await session.request('GET','/archive/config');
    if(!config?.enabled){await status({state:'disabled'});}
    else{
     const audit=Date.now()>=auditAt;
     await status({state:'checking'});
     // Avoid claiming a whole backlog while the share is offline.
     await checkArchiveRoot(config.root);
     const report=await archivePlatform({...session,stateDir,budgetMs:45000,readyOnly:!audit});
     report.push(...await archiveInvoices({...session,config}));
     report.push(...await archiveRent({...session,config}));
     if(audit)auditAt=Date.now()+3600000;
     const counts={};for(const r of report)counts[r.status]=(counts[r.status]??0)+1;
     const failed=report.find(x=>['archive_error','retry','archived_conflict','classification_changed_needs_review'].includes(x.status));
     await status({state:failed?'error':'running',counts,reason:failed?.reason??failed?.status});
     if(failed&&once)process.exitCode=1;
    }
   }catch(e){await status({state:'error',reason:e.message});pause=60000;if(once)process.exitCode=1;}
   if(!once)await delay(pause);
  }while(!once);
 }finally{await release();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)await main();

export async function checkArchiveRoot(root){
 if(!root||!path.isAbsolute(root))throw Error('invalid_archive_root');
 const st=await fs.lstat(root).catch(e=>{throw Error('archive_root_unavailable_'+(e.code??'unknown'));});
 if(!st.isDirectory()||st.isSymbolicLink())throw Error('unsafe_archive_root');
}
