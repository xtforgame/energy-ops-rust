import test from 'node:test';import assert from 'node:assert/strict';import http from 'node:http';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import{createHash}from'node:crypto';import{spawn}from'node:child_process';
test('original import uploads once, verifies bytes, preserves lease and repeats without duplicates',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'eo-original-test-')),pdf=Buffer.from('%PDF-1.4 test original'),sha=createHash('sha256').update(pdf).digest('hex');let uploads=0,updates=0,attached=[],rule={id:1,version:1,rule:{leaseEvidence:{status:'complete',attachmentIds:[7]},percent:'8'}};
 const server=http.createServer(async(req,res)=>{let raw=[];for await(const c of req)raw.push(c);const send=v=>{res.setHeader('content-type','application/json');res.end(JSON.stringify(v))};const url=req.url;
 if(url.endsWith('/auth/login')){res.setHeader('set-cookie','session=test; HttpOnly');return send({})}
 if(url.endsWith('/station-list'))return send({items:[{id:99,customerNumber:'19-44-1548-06-2'}]});
 if(url.endsWith('/overview'))return send({contracts:[{id:11}]});
 if(url.endsWith('/contracts/11/attachments')){if(req.method==='POST'){uploads++;attached=[{id:12,hash:sha}];return send(attached[0])}return send({items:attached})}
 if(url.endsWith('/attachments/12/download'))return res.end(pdf);
 if(url.endsWith('/rent-rules')){if(req.method==='POST'){updates++;const body=JSON.parse(Buffer.concat(raw));rule={id:1,version:2,rule:body};return send(rule)}return send({items:[rule]})}
 res.statusCode=404;send({});});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 try{await fs.writeFile(path.join(dir,'a.pdf'),pdf);await fs.writeFile(path.join(dir,'env'),'ADMIN_USER=test\nADMIN_PASSWORD=fixture');await fs.writeFile(path.join(dir,'manifest'),JSON.stringify({items:[{meter:'19441548062',file:'a.pdf',originalFilename:'原件.pdf',sha256:sha,leaseStatus:'excerpt'}]}));
 const run=()=>new Promise((resolve,reject)=>{const c=spawn(process.execPath,['scripts/data-import/import-source-evidence.mjs','--base',`http://127.0.0.1:${server.address().port}`,'--org','1','--env-file',path.join(dir,'env'),'--manifest',path.join(dir,'manifest'),'--out',path.join(dir,'report')]);let output='';c.stdout.on('data',x=>output+=x);c.stderr.on('data',x=>output+=x);c.on('close',code=>code?reject(Error(output)):resolve(output))});
 await run();await run();assert.equal(uploads,1);assert.equal(updates,1);assert.equal(rule.rule.leaseEvidence.status,'complete');assert.deepEqual(rule.rule.leaseEvidence.attachmentIds,[7,12]);assert.equal(rule.rule.percent,'8');const report=JSON.parse(await fs.readFile(path.join(dir,'report')));assert.equal(report.items[0].action,'unchanged');assert.equal(report.items[0].downloadVerified,true);
 }finally{server.close();await fs.rm(dir,{recursive:true,force:true})}
});
