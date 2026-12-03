import fs from 'node:fs/promises';import path from 'node:path';import {execFileSync} from 'node:child_process';
import {ingestFolder,readableForm,readableRent} from '../mail-intake/ingest-folder.mjs';
const root=path.resolve(process.argv[2]);await fs.mkdir(root,{recursive:true});
const env=Object.fromEntries(JSON.parse(execFileSync('wsl',['-d','Ubuntu-24.04','--exec','docker','inspect','energy-delivery-update-rehearsal-platform-1'],{encoding:'utf8'}))[0].Config.Env.map(v=>{const at=v.indexOf('=');return[v.slice(0,at),v.slice(at+1)];}));
const base='http://127.0.0.1:11959';
const login=await fetch(base+'/api/v1/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username:env.EO_BOOTSTRAP_ADMIN_USER,password:env.EO_BOOTSTRAP_ADMIN_PASSWORD})});
if(!login.ok)throw Error('local_login_failed');const cookie=login.headers.get('set-cookie').split(';')[0];
const original=await fetch(base+'/api/v1/orgs/1/energy/attachments/2/download',{headers:{cookie}});if(!original.ok)throw Error('source_download_failed');
const folder=path.join(root,'input');await fs.mkdir(folder,{recursive:true});await fs.writeFile(path.join(folder,'麻豆原始九頁.pdf'),Buffer.from(await original.arrayBuffer()));
const config={baseUrl:base,orgId:1,username:env.EO_BOOTSTRAP_ADMIN_USER,password:env.EO_BOOTSTRAP_ADMIN_PASSWORD,folder,stateDir:path.join(root,'intake-state'),stableMs:0,waitMs:600000,pollMs:2000};
const first=await ingestFolder(config);await fs.writeFile(path.join(root,'new-upload-result.json'),JSON.stringify(first,null,2));
const second=await ingestFolder(config);await fs.writeFile(path.join(root,'repeat-scan-result.json'),JSON.stringify(second,null,2));
console.log(JSON.stringify({first:first.map(r=>({status:r.status,batch:r.batchId,bills:r.bills?.length,rent:r.rentForms?.length,message:r.message,error:r.error})),repeat:second.map(r=>r.status)}));
for(const file of await fs.readdir(root)){if(!/^bill-\d+\.json$/.test(file))continue;const record=JSON.parse(await fs.readFile(path.join(root,file),'utf8'));await fs.writeFile(path.join(root,file.replace('.json','-電費申請.html')),readableForm(record.application));for(const [i,r] of record.rent.items.entries())await fs.writeFile(path.join(root,file.replace('.json',`-租金-${i+1}.html`)),readableRent(r));}
