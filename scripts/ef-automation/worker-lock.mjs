import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
function alive(pid){try{process.kill(pid,0);return true;}catch(e){return e.code!=='ESRCH';}}
export async function acquireWorkerLock(dir,isAlive=alive){
 await fs.mkdir(dir,{recursive:true});const file=path.join(dir,'worker.lock'),guard=file+'.recover';
 const value=JSON.stringify({pid:process.pid,token:crypto.randomUUID()});
 const create=()=>fs.writeFile(file,value,{flag:'wx'});
 try{await create();}catch(e){
  if(e.code!=='EEXIST')throw e;
  let recovery;try{recovery=await fs.open(guard,'wx');}catch{throw Error('worker_recovery_in_progress');}
  try{
   const old=JSON.parse(await fs.readFile(file,'utf8'));const pid=typeof old==='number'?old:old.pid;
   if(!Number.isSafeInteger(pid)||pid<1||isAlive(pid))throw Error('worker_already_running');
   await fs.unlink(file);await create();
  }finally{await recovery.close();await fs.unlink(guard).catch(()=>{});}
 }
 return async()=>{if(await fs.readFile(file,'utf8').catch(()=>null)===value)await fs.unlink(file);};
}
