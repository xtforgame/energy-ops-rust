import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import {randomUUID} from 'node:crypto';
function alive(pid){try{process.kill(pid,0);return true;}catch(e){return e.code!=='ESRCH';}}
export async function acquireLock(file,isAlive=alive){
 await fs.mkdir(path.dirname(file),{recursive:true});const value=JSON.stringify({pid:process.pid,host:os.hostname(),token:randomUUID()});
 const create=()=>fs.writeFile(file,value,{flag:'wx'});
 try{await create();}catch(e){
  if(e.code!=='EEXIST')throw e;
  const guard=file+'.recover';let handle;
  try{handle=await fs.open(guard,'wx');}catch{throw Error('lock_recovery_in_progress');}
  try{
   let old;try{old=JSON.parse(await fs.readFile(file,'utf8'));}catch{throw Error('已有匯入程序或無法確認的舊鎖；保留紀錄，請檢查。');}
   if(old.host!==os.hostname())throw Error('foreign_lock_requires_review');
   if(!Number.isSafeInteger(old.pid)||old.pid<1||isAlive(old.pid))throw Error('already_running：已有收信／上傳程序，請使用目前開啟的視窗。');
   await fs.unlink(file);await create();
  }finally{await handle.close();await fs.unlink(guard).catch(()=>{});}
 }
 return async()=>{if(await fs.readFile(file,'utf8').catch(()=>null)===value)await fs.unlink(file);};
}
