import fs from 'node:fs/promises';import path from 'node:path';import {execFileSync} from 'node:child_process';import {pathToFileURL} from 'node:url';
import {readableForm,readableRent} from '../mail-intake/ingest-folder.mjs';
const root=path.resolve(process.argv[2]);
const env=Object.fromEntries(JSON.parse(execFileSync('wsl',['-d','Ubuntu-24.04','--exec','docker','inspect','energy-delivery-update-rehearsal-platform-1'],{encoding:'utf8'}))[0].Config.Env.map(v=>{const at=v.indexOf('=');return[v.slice(0,at),v.slice(at+1)];}));
const base='http://127.0.0.1:11959';const login=await fetch(base+'/api/v1/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username:env.EO_BOOTSTRAP_ADMIN_USER,password:env.EO_BOOTSTRAP_ADMIN_PASSWORD})});if(!login.ok)throw Error('login');const cookie=login.headers.get('set-cookie').split(';')[0];
const result=JSON.parse(await fs.readFile(path.join(root,'new-upload-result.json'),'utf8'))[0];
const {chromium}=await import('../../../ef-field-collector/node_modules/playwright-core/index.mjs');const browser=await chromium.launch({channel:'msedge',headless:true});
try{for(const [i,bill] of result.bills.entries()){
 const r=await fetch(`${base}/api/v1/orgs/1/energy/bills/${bill.billId}/easyflow-application`,{headers:{cookie}});if(!r.ok)throw Error('application');const app=await r.json();const file=path.join(root,i===0?'麻豆-電費申請.html':'麻豆-轉供開票申請.html');await fs.writeFile(file,readableForm(app));await fs.writeFile(bill.html,readableForm(app));
 const page=await browser.newPage({viewport:{width:1200,height:900}});await page.goto(pathToFileURL(file).href);await page.pdf({path:file.replace('.html','.pdf'),format:'A4',printBackground:true,margin:{top:'12mm',bottom:'12mm',left:'12mm',right:'12mm'}});await page.screenshot({path:file.replace('.html','.png'),fullPage:true});await page.close();
} }finally{await browser.close();}
console.log('Read-only refresh: existing bill previews exported; no uploads or approvals.');
