// Import supplied originals as supporting evidence, never as new bills or EF tasks.
import fs from 'node:fs';import path from 'node:path';import{createHash}from'node:crypto';
const args=process.argv.slice(2),arg=k=>args[args.indexOf(k)+1],base=arg('--base'),org=arg('--org'),file=arg('--manifest'),report=arg('--out');
if(!args.includes('--base')||!args.includes('--org')||!args.includes('--env-file')||!args.includes('--manifest')||!args.includes('--out'))throw Error('Missing arguments');
const env=Object.fromEntries(fs.readFileSync(arg('--env-file'),'utf8').split(/\r?\n/).filter(x=>x.includes('=')&&!x.startsWith('#')).map(x=>{const i=x.indexOf('=');return[x.slice(0,i).trim(),x.slice(i+1).trim().replace(/^['"]|['"]$/g,'')]}));
const login=await fetch(base+'/api/v1/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username:env.ADMIN_USER,password:env.ADMIN_PASSWORD}),signal:AbortSignal.timeout(30000)});if(!login.ok)throw Error('Login failed');const cookie=login.headers.get('set-cookie')?.split(';')[0];if(!cookie)throw Error('Session missing');
const root=base+'/api/v1/orgs/'+org+'/energy';async function request(endpoint,body){const r=await fetch(root+endpoint,{method:body?'POST':'GET',headers:{cookie,...(body instanceof FormData?{}:{'content-type':'application/json'})},body:body?(body instanceof FormData?body:JSON.stringify(body)):undefined,signal:AbortSignal.timeout(60000)});if(!r.ok)throw Error(endpoint+' HTTP '+r.status);return r.json()}
const manifest=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'')),stations=(await request('/station-list')).items;const results=[];const hash=b=>createHash('sha256').update(b).digest('hex');const norm=s=>String(s??'').replace(/\D/g,'');
// Validate every local file before uploading any evidence.
for(const e of manifest.items){if(path.basename(e.file)!==e.file)throw Error('Invalid source file path');if(hash(fs.readFileSync(path.join(path.dirname(file),e.file)))!==e.sha256)throw Error('Source checksum mismatch '+e.file)}
for(const e of manifest.items){const row={meter:e.meter,file:e.originalFilename};try{
 const matches=stations.filter(s=>norm(s.customerNumber)===norm(e.meter));if(matches.length!==1)throw Error('Station not unique');const sid=matches[0].id;row.stationId=sid;
 const contracts=(await request(`/stations/${sid}/overview`)).contracts;if(contracts.length!==1)throw Error('Contract not unique; no contract invented');const cid=contracts[0].id;
 const endpoint=`/stations/${sid}/rent-rules`;
 const rules=e.leaseStatus?(await request(endpoint)).items:[];
 if(e.leaseStatus&&rules.length!==1)throw Error('Rule not unique; no evidence modified');
 const r=rules[0],ev=r?.rule.leaseEvidence??{status:'missing',attachmentIds:[]};
 const verify=async id=>{
  const dl=await fetch(root+`/attachments/${id}/download`,{headers:{cookie},signal:AbortSignal.timeout(60000)});
  return dl.ok&&hash(Buffer.from(await dl.arrayBuffer()))===e.sha256;
 };
 const attached=(await request(`/contracts/${cid}/attachments`)).items;
 let saved=attached.find(a=>a.hash===e.sha256);
 if(!saved){
  for(const id of ev.attachmentIds){if(await verify(id)){saved={id};break;}}
 }
 row.action=saved?'unchanged':'uploaded';
 if(!saved){const body=new FormData();body.append('file',new Blob([fs.readFileSync(path.join(path.dirname(file),e.file))],{type:'application/pdf'}),e.originalFilename);body.append('note','原件交叉核對。歷史付款文件不代表下一期憑證；原檔完整保留。');saved=await request(`/contracts/${cid}/attachments`,body);}
 if(!await verify(saved.id))throw Error('Readback checksum mismatch');
 row.attachmentId=saved.id;row.downloadVerified=true;
 if(e.leaseStatus){
  const status=ev.status==='complete'?'complete':e.leaseStatus;
  const attachmentIds=[...new Set([...ev.attachmentIds,saved.id])];
  if(ev.status!==status||!ev.attachmentIds.includes(saved.id)){
   await request(endpoint,{...r.rule,id:r.id,expectedVersion:r.version,leaseEvidence:{...ev,status,attachmentIds}});
   row.linkUpdated=true;
  }
  const fresh=(await request(endpoint)).items.find(x=>x.id===r.id)?.rule.leaseEvidence;
  if(fresh?.status!==status||!attachmentIds.every(id=>fresh.attachmentIds.includes(id)))throw Error('Lease evidence link readback failed');
  row.leaseVerified=true;
 }
}catch(e){row.needsAttention=e.message;}results.push(row);fs.writeFileSync(report,JSON.stringify({items:results},null,2));}
console.log(JSON.stringify({uploaded:results.filter(x=>x.action==='uploaded').length,unchanged:results.filter(x=>x.action==='unchanged').length,needsAttention:results.filter(x=>x.needsAttention).length,report}));
if(results.some(x=>x.needsAttention))process.exitCode=2;

