import fs from 'node:fs';import {createHash} from 'node:crypto';
const [mode,org,envFile]=process.argv.slice(2);if(!['plan','apply'].includes(mode)||!/^\d+$/.test(org))throw Error('Invalid mode/org');
const root='/release',base='http://127.0.0.1:10950';
const env=Object.fromEntries(fs.readFileSync(envFile,'utf8').replace(/^\uFEFF/,'').split(/\r?\n/).filter(s=>s&&!s.startsWith('#')&&s.includes('=')).map(s=>{const i=s.indexOf('=');return [s.slice(0,i),s.slice(i+1)]}));
const lr=await fetch(base+'/api/v1/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username:env.ADMIN_USER,password:env.ADMIN_PASSWORD})});if(!lr.ok)throw Error('Login failed: '+lr.status);const cookie=lr.headers.get('set-cookie')?.split(';')[0];if(!cookie)throw Error('No session');
const core=fs.readFileSync(root+'/data/案場租金核心資料大表_公式可用版.xlsx'),asset=fs.readFileSync(root+'/data/資產管理清單2026.xlsx');
const hash=createHash('sha256').update(core).update(asset).digest('hex');
async function request(dry,planHash){const f=new FormData();f.append('file',new Blob([core]),'core.xlsx');f.append('assetFile',new Blob([asset]),'asset.xlsx');f.append('dryRun',dry?'1':'0');if(planHash)f.append('planHash',planHash);const r=await fetch(base+`/api/v1/orgs/${org}/energy/imports/core-table`,{method:'POST',headers:{cookie},body:f,signal:AbortSignal.timeout(120000)});const d=await r.json();if(!r.ok)throw Error(JSON.stringify(d));return d;}
const file=root+'/reports/core-plan.json';
if(mode==='plan'){const data=await request(true);fs.writeFileSync(file,JSON.stringify({org,hash,data},null,2));console.log(JSON.stringify(data.summary));console.log('Review reports/core-plan.json before core-apply. No changes made.');}
else{const plan=JSON.parse(fs.readFileSync(file));if(plan.org!==org||plan.hash!==hash)throw Error('Plan belongs to different org or files');const current=await request(true);if(current.planHash!==plan.data.planHash)throw Error('Data changed since preview. Run core-plan again.');const data=await request(false,plan.data.planHash);fs.writeFileSync(root+'/reports/core-applied.json',JSON.stringify(data,null,2));console.log(JSON.stringify(data.summary));}
