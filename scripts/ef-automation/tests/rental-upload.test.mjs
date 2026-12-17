import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import {createHash} from 'node:crypto';import {rentalUploadFiles} from '../task-worker.mjs';
test('北港同份檔案保留關聯，異檔同名不覆蓋',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'rent-doc-'));
 try{
 const files=[];
 for(const [id,data] of [[26,'A'],[27,'A'],[28,'B']]){
  const folder=path.join(dir,String(id));await fs.mkdir(folder);
  const file=path.join(folder,'北港.pdf');await fs.writeFile(file,data);
  files.push({id,name:'北港.pdf',path:file,hash:createHash('sha256').update(data).digest('hex')});
 }
 const actual=await rentalUploadFiles(files);assert.equal(actual.length,2);assert.deepEqual(actual[0].sourceIds,[26,27]);assert.notEqual(actual[0].name,actual[1].name);
 assert.equal(await fs.readFile(actual[1].path,'utf8'),'B');assert.equal(await fs.readFile(files[2].path,'utf8'),'B');
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});