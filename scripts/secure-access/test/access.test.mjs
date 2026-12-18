import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync as read,writeFileSync as write,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {randomUUID,randomBytes,createHash,X509Certificate} from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import {entra} from '../entra.mjs';
import {generateKeyPair,SignJWT,jwtVerify} from 'jose';
import {gateway,checkCertificate} from '../gateway.mjs';
import {registerApp} from '../prepare.mjs';
import {certificates} from './certs.mjs';
import {serviceClient} from '../service-client.mjs';
import {Platform,processTask,taskFields,runApprovedJob} from '../../ef-automation/task-worker.mjs';
import {runCycle} from '../../mail-intake/pipeline.mjs';

const live=process.env.EO_REAL_FIXTURE&&JSON.parse(process.env.EO_REAL_FIXTURE);
const addr='127.0.0.1';
async function listen(t,server,port=0){
  server.listen(port,addr);await once(server,'listening');
  t.after(()=>{server.close();server.closeAllConnections();});
  return server.address().port;
}
test('HTTPS + Entra + two independent certificate workers',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'eo-ssl-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const certs=certificates(dir),ca=read(certs.ca);
 const tenantId=randomUUID(),oid=randomUUID(),clientId=randomUUID(),group=randomUUID();
 const {human,org,intake,ef,key}=live||{human:1,org:7,intake:2,ef:3,key:randomBytes(32).toString('hex')};
 const {privateKey,publicKey}=await generateKeyPair('RS256');
 const wrong=await generateKeyPair('RS256');
 const sample=Buffer.from('%PDF-1.4 fixture');
 let browserTask;
 let uploads=0,claims=0,state,nonce,challenge,patch={};
 const fixture=http.createServer(async(req,res)=>{
   const p=req.url.split('/energy/').pop();
   for await(const chunk of req){}
   const send=v=>{res.setHeader('content-type','application/json');res.end(JSON.stringify(v));};
   if(p==='/api/v1/auth/session')return send({user:{id:human}});
   if(p==='/archive/config')return send({config:{enabled:false}});
   if(p==='archive/config')return send({config:{enabled:false}});
   if(p==='archive/rent')return send({jobs:[false,true].map((stale,i)=>({snapshot:{kind:'rent',
      rental:{grossRent:100,application:{state:'dataConfirmed',stale}},attachments:[{id:4+i}]}}))});
   if(p==='ingest-batches')return send({id:10});
   if(p==='ingest-batches/10/attachments'){uploads++;return send({});}
   if(p==='ingest-batches/10/mail-source')return send({});
   if(p==='ingest-batches/10')return send({items:uploads?[{id:1,attachmentId:4,billId:12,originalFilename:'1234.pdf',status:'recognized'}]:[]});
   if(p==='bills/12/easyflow-application')return send({fields:[{key:'siteName',value:'本機'}],attachments:[],pending:[]});
   if(p==='bills/12/rent-payment'||p==='ef-tasks')return send({items:[]});
   if(p==='ef-tasks/claim'&&browserTask)return send({task:browserTask});
   if(p==='ef-tasks/1/resolve')return send({});
   if(p==='ef-tasks/claim')return send({task:claims++?null:{id:1,token:'test',payload:{kind:'bill',applicationType:'invoice',approvalState:'approved',
      applicationReview:{state:'confirmed_for_handoff'},attachments:[{id:4}],fields:[{key:'amount',value:'100'}]}}});
   if(p==='ef-tasks/1')return send({});
   if(p==='attachments/4/download')return res.end(sample);
   res.writeHead(404);res.end();
 });
 const upstream=live?.upstream||'http://127.0.0.1:'+await listen(t,fixture);
 const port=Number(process.env.EO_TEST_WEB_PORT||24443);
 const origin='https://127.0.0.1'+(port===443?'':':'+port);
 process.env.TEST_TLS_PASS='temporary';
 const seen=new Set();
 process.env.EO_APP_KEY_PASSWORD=randomBytes(24).toString('hex');
 const appDir=join(dir,'registration');
 const {uploadPublicOnly,sha256}=registerApp(appDir);
 assert.throws(()=>registerApp(appDir),/EEXIST/);
 const app=new X509Certificate(read(uploadPublicOnly));
 assert.equal(app.fingerprint256,sha256);
 const files={cert:uploadPublicOnly,key:join(appDir,'entra.key'),passwordEnv:'EO_APP_KEY_PASSWORD'};
 assert.match(read(files.key,'utf8'),/BEGIN ENCRYPTED PRIVATE KEY/);
 const registration={tenantId,clientId,users:{[oid]:human},origin,entraCertificate:files};
 assert.throws(()=>entra({...registration,secret:'mock'}),/ambiguous/);
 assert.throws(()=>entra({...registration,entraCertificate:{cert:files.cert,key:certs.ef.key}}),/invalid_application/);
 const {local,web}=gateway({web:{pfx:certs.pfx,passwordEnv:'TEST_TLS_PASS'},local:{...certs.server,ca:certs.ca},
   key,upstream,origin,tenantId,clientId,users:{[oid]:human},groups:[group],...(live?{secret:'mock'}:{entraCertificate:files}),org,
   services:{intake:{id:intake,cert:certs.intake.cert},ef:{id:ef,cert:certs.ef.cert}}},{
   jwks:publicKey,fetch:async(url,{body})=>{
     assert.equal(body.get('redirect_uri'),origin+'/auth/entra/callback');
     assert.equal(createHash('sha256').update(body.get('code_verifier')).digest('base64url'),challenge);
     assert.equal(url,'https://login.microsoftonline.com/'+tenantId+'/oauth2/v2.0/token');
     if(live)assert.equal(body.get('client_secret'),'mock');
     else {
       assert.equal(body.has('client_secret'),false);
       assert.equal(body.get('client_assertion_type'),'urn:ietf:params:oauth:client-assertion-type:jwt-bearer');
       const {payload,protectedHeader}=await jwtVerify(body.get('client_assertion'),app.publicKey,
         {algorithms:['PS256'],issuer:clientId,subject:clientId,audience:url});
       assert.equal(protectedHeader['x5t#S256'],createHash('sha256').update(app.raw).digest('base64url'));
       assert.equal(payload.exp-payload.iat,180);
       assert.ok(payload.jti&&!seen.has(payload.jti));seen.add(payload.jti);
     }
     const now=Math.floor(Date.now()/1000);
     const jwt=await new SignJWT({iss:'https://login.microsoftonline.com/'+tenantId+'/v2.0',sub:'test',tid:tenantId,
        aud:clientId,iat:now,exp:now+300,oid,groups:[group],nonce,...patch})
      .setProtectedHeader({alg:'RS256'}).sign(patch.badKey?wrong.privateKey:privateKey);
     return Response.json({id_token:jwt});
   }});
 await listen(t,web,port);const endpoint='https://127.0.0.1:'+await listen(t,local);
 function visit(path,opts={}){
   return new Promise((resolve,reject)=>{
     const r=https.request(origin+path,{ca,agent:false,...opts},async res=>{
       const chunks=[];for await(const b of res)chunks.push(b);
       resolve({status:res.statusCode,headers:res.headers,text:Buffer.concat(chunks).toString()});
     });
     r.on('error',reject);r.end();
   });
 }
 await t.test('HTTPS PFX & PEM, TLS versions, no password entry',async()=>{
   const pem={...certs.server,ca:certs.ca};
   await checkCertificate(pem,addr);
   await checkCertificate({pfx:certs.pfx,passwordEnv:'TEST_TLS_PASS',ca:certs.ca},addr);
   await assert.rejects(checkCertificate(pem,'other.invalid'));
   await assert.rejects(checkCertificate({...pem,key:certs.ef.key},addr));
   await assert.rejects(checkCertificate({pfx:certs.pfx,passwordEnv:'MISSING_EO_TEST_PASS'},addr));
   for(const v of ['TLSv1.2','TLSv1.3'])assert.equal((await visit('/',{minVersion:v,maxVersion:v})).status,200);
   for(const v of ['TLSv1','TLSv1.1'])await assert.rejects(visit('/',{minVersion:v,maxVersion:v,ciphers:'DEFAULT@SECLEVEL=0'}));
   await assert.rejects(visit('/',{ca:undefined}));
   assert.equal((await visit('/api/v1/auth/login',{method:'POST',headers:{origin}})).status,403);
   assert.equal((await visit('/api/v1/auth/session',{headers:{'x-eo-proof':'forged'}})).status,401);
 });
 const login=async (changes,review="")=>{
   patch=changes;
   const start=await visit('/auth/entra/login?review='+encodeURIComponent(review));
   const params=new URL(start.headers.location).searchParams;
   assert.equal(params.get('scope'),'openid profile');
   state=params.get('state');nonce=params.get('nonce');challenge=params.get('code_challenge');
   const url='/auth/entra/callback?code=demo&state='+state;
   const cookie=start.headers['set-cookie'][0].split(';')[0];
   assert.equal((await visit(url)).status,403);
   const out=await visit(url,{headers:{cookie}});
   assert.equal((await visit(url,{headers:{cookie}})).status,403);
   return out;
 };
 await t.test('OIDC signature, tenant, user, audience, expiry, groups, nonce, logout',async()=>{
   for(const changes of [{badKey:true},{tid:randomUUID()},{oid:randomUUID()},{groups:[]},{aud:'other'},{nonce:'other'},{exp:1},{iss:'wrong'}])
     assert.equal((await login(changes)).status,403);
   assert.equal((await login({},'https://example.invalid')).headers.location,'/admin/');
   const review='#/energyIngestConsole/12?item=8&org=1';
   const ok=await login({},review);assert.equal(ok.headers.location,'/admin/'+review);assert.equal(ok.status,303);
   const session=ok.headers['set-cookie'][1];assert.match(session,/Secure; HttpOnly; SameSite=Lax/);
   const headers={cookie:session.split(';')[0],origin};
   const result=await visit('/api/v1/auth/session',{headers});
   assert.equal(result.status,200,result.text);assert.equal(JSON.parse(result.text).user.id,human);
   assert.equal((await visit('/api/v1/auth/logout',{method:'POST',headers:{...headers,origin:'https://other.invalid'}})).status,403);
   await visit('/api/v1/auth/logout',{method:'POST',headers});
   assert.equal((await visit('/api/v1/auth/session',{headers})).status,401);
 });
 const base='http://127.0.0.1:11950',prefix=base+'/api/v1/orgs/'+org+'/energy/';
 function config(role,kind=role){
   const file=join(dir,role+'-'+kind+'.json');
   write(file,JSON.stringify({target:base,webOrigin:origin,endpoint,role,org,ca:certs.ca,...certs[kind]}));return file;
 }
 const mailFile=config('intake'),efFile=config('ef');
 await t.test('mTLS permissions, cross-org and unclaimed files',async()=>{
   await assert.rejects(new Promise((resolve,reject)=>https.get(endpoint,{ca},resolve).on('error',reject)));
   const mail=serviceClient(mailFile,'intake',base,org),worker=serviceClient(efFile,'ef',base,org);
   assert.throws(()=>serviceClient(efFile,'intake',base,org));
   assert.equal((await serviceClient(config('ef','unknown'),'ef',base,org).send(prefix+'ef-tasks')).status,403);
   assert.equal((await mail.send(prefix+'ef-tasks/claim',{method:'POST'})).status,403);
   assert.equal((await worker.send(prefix+'ingest-batches',{method:'POST'})).status,403);
   assert.equal((await mail.send(prefix+'bills/12/approve',{method:'POST'})).status,403);
   assert.equal((await worker.send(prefix+'attachments/4/download')).status,403);
   if(!live){
     assert.equal((await mail.send(prefix+'attachments/4/download')).status,403);
     assert.equal((await mail.send(prefix+'archive/rent')).status,200);
     assert.equal((await mail.send(prefix+'attachments/4/download')).status,200);
     assert.equal((await mail.send(prefix+'attachments/5/download')).status,403);
     assert.equal((await worker.send(prefix+'attachments/4/download')).status,403);
   }
   await assert.rejects(mail.send(base+'/api/v1/orgs/900/energy/ingest-batches'));
 });
 await t.test('mail receipt and PDF intake',async()=>{
   const outputDirectory=join(dir,'inbox'),ready=join(outputDirectory,'ready'),meta=join(outputDirectory,'metadata');
   mkdirSync(ready,{recursive:true});mkdirSync(meta);
   write(join(dir,'config.json'),JSON.stringify({outputDirectory}));
   const savedPath=join(ready,'1234.pdf');write(savedPath,sample);
   write(join(meta,'mail.json'),JSON.stringify({messageId:'demo',receivedDate:'2026-12-15',savedPath,sha256:createHash('sha256').update(sample).digest('hex')}));
   const cfg={collectorDirectory:dir,serviceFile:mailFile,baseUrl:base,orgId:org,stateDirectory:join(dir,'state')};
   if(live){
     const client=serviceClient(mailFile,'intake',base,org);
     const batch=await client.send(prefix+'ingest-batches',{method:'POST',headers:{'content-type':'application/json'},body:'{"fileCount":1}'});
     assert.equal(batch.status,200);const {id}=await batch.json();
     const form=new FormData();form.append('file',new Blob([sample],{type:'application/pdf'}),'1234.pdf');
     const up=await client.send(prefix+'ingest-batches/'+id+'/attachments',{method:'POST',body:form});
     assert.equal(up.status,200,await up.text());
     const view=await client.send(prefix+'ingest-batches/'+id);
     assert.equal((await view.json()).items[0].originalFilename,'1234.pdf');
   }else{
     const first=await runCycle(cfg,{collect:async()=>{write(join(outputDirectory,'last-run.json'),JSON.stringify({messages:1,downloaded:1}));return 0;}});
     assert.equal(first.platformUrl,origin);assert.equal(first.mail.downloaded,1);
     assert.equal(first.platform.completed,1,JSON.stringify(first));
     assert.equal((await runCycle(cfg,{importOnly:true})).platform.alreadyPresent,1);assert.equal(uploads,1);
   }
 });
 await t.test('EF claim, attachment and status, no submission',async()=>{
   const api=new Platform({url:base,org,serviceFile:efFile});await api.preflight();
   const {task}=await api.claim('secure-test');assert.ok(task);
   const pdf=await api.download(task.payload.attachments[0].id);
   assert.ok(pdf.toString().startsWith('%PDF'));
   const out=await processTask(api,task,dir,async(fields,check)=>{
     assert.equal(fields.amount,'100');await check();
     return {status:'ui_filled_business_unverified',fields:[{status:'matched_ui'}],pending:[],completion:{verified:true},saved:false,submitted:false};
   });
   assert.equal(out.state,'awaiting_manual_submit',JSON.stringify(out));
   assert.equal((await api.claim('secure-test')).task,null);
 });

 if(!live&&process.platform==='win32')await t.test('certificate worker to local Edge EF payment and invoice without submission',async()=>{
   const {chromium}=await import('../../../../ef-field-collector/node_modules/playwright-core/index.mjs');
   const {startEfFixture,mapping}=await import('../../ef-automation/tests/ef-fixture.mjs');
   const fixture=await startEfFixture();
   const api=new Platform({url:base,org,serviceFile:efFile});
   const fields={companyCode:'002',companyName:'京承能源',department:'J03102',applicant:'JVSS02',applicationDate:'2026-12-11',amount:'30',currency:'TWD',counterpartyName:'台電',summary:'案場使用費',paymentMethod:'自動扣款',paymentTerms:'依公司正常請款規定',contractOption:'有合約',voucherStatus:'無，後補',expectedReceiptDate:'2026-12-18',counterpartyTaxId:'03765704'};
   const ref={id:4,hash:createHash('sha256').update(sample).digest('hex'),originalFilename:'source.pdf'};
   try{
     for(const type of ['payment','invoice']){
       const payload={kind:'bill',applicationType:type,approvalState:'approved',applicationReview:{state:'confirmed_for_handoff'},
         fields:Object.entries(fields).map(([key,value])=>({key,value})),attachments:[ref],
         paymentLineItems:[{description:'設備使用費',amount:'20',currency:'TWD'},{description:'電表租費',amount:'10',currency:'TWD'}]};
       browserTask={id:1,token:'demo',payload};
       fixture.set(taskFields(payload));
       const {task}=await api.claim('edge');
       const engine={launch:async o=>{
         const b=await chromium.launch(o);
         const timeout=setTimeout(()=>b.close(),30000);b.on('disconnected',()=>clearTimeout(timeout));
         b.on('page',()=>{});
         const create=b.newContext.bind(b);
         b.newContext=async opts=>{
           const ctx=await create(opts);
           ctx.on('page',p=>p.waitForSelector('#ack',{timeout:25000}).then(async()=>{
             await p.check('#ack');await p.click('#stop');
           }).catch(()=>{}));
           return ctx;
         };
         return b;
       }};
       const result=await runApprovedJob({chromium:engine,api,task,dir:join(dir,type),headless:true,
         config:{autoSubmit:false,efUrl:fixture.url,fieldWaitMs:0,loginTimeoutMs:6000,formMappings:{payment:mapping,invoice:mapping}},
         credentials:{EF_PAYMENT_USER:'JVSS02',EF_PAYMENT_PASSWORD:'local-only',EF_INVOICE_USER:'JVSS01',EF_INVOICE_PASSWORD:'local-only'}});
       assert.equal(result.state,'awaiting_manual_submit',JSON.stringify(result));
       if(type==='payment')assert.equal(result.result.completion.details.rows,2);
     }
     assert.deepEqual(fixture.events.filter(x=>x.event==='login').map(x=>x.account),['JVSS02','JVSS01']);
     assert.equal(fixture.events.filter(x=>['send','save'].includes(x.event)).length,0);
   }finally{await fixture.close();}
 });
});
