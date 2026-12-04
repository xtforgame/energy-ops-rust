// Local upgraded fixture only. No approvals, EF claims, saves or submissions.
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
const root=path.resolve(process.argv[2]);await fs.mkdir(root,{recursive:true});
const env=Object.fromEntries(JSON.parse(execFileSync('wsl',['-d','Ubuntu-24.04','--exec','docker','inspect','energy-delivery-update-rehearsal-platform-1'],{encoding:'utf8'}))[0].Config.Env.map(v=>{const i=v.indexOf('=');return[v.slice(0,i),v.slice(i+1)];}));
const {chromium}=await import('../../../ef-field-collector/node_modules/playwright-core/index.mjs');
const browser=await chromium.launch({channel:'msedge',headless:true});
try{
 const context=await browser.newContext({viewport:{width:1440,height:1000}}),base='http://127.0.0.1:11959';
 const login=await context.request.post(base+'/api/v1/auth/login',{data:{username:env.EO_BOOTSTRAP_ADMIN_USER,password:env.EO_BOOTSTRAP_ADMIN_PASSWORD}});assert(login.ok());
 await context.addInitScript(()=>localStorage.setItem('eo.selection',JSON.stringify({organizationId:1,projectId:null})));
 const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 const api=async p=>{const r=await context.request.get(base+'/api/v1/orgs/1/energy'+p);assert(r.ok(),p+': '+r.status());return r.json();};
 const report=await api('/reports?year=2026&month=10');
 await fs.writeFile(path.join(root,'report-api.json'),JSON.stringify(report,null,2));
 await page.goto(base+'/#/energyReportsConsole?org=1');
 await page.getByRole('heading',{name:'發電與租金報表'}).waitFor();
 await page.getByLabel('年度',{exact:true}).fill('2026');await page.getByLabel('月份',{exact:true}).fill('10');
 await page.getByRole('button',{name:'查詢',exact:true}).click();
 await page.getByRole('button',{name:'匯出 CSV'}).waitFor();
 const downloadPromise=page.waitForEvent('download');await page.getByRole('button',{name:'匯出 CSV'}).click();
 await (await downloadPromise).saveAs(path.join(root,'平台報表-2026-10.csv'));
 await page.screenshot({path:path.join(root,'報表畫面.png'),fullPage:false});
 await page.goto(base+'/#/energyReminderConsole?org=1');
 await page.getByText('各案場預期收單排程',{exact:true}).waitFor();
 await page.screenshot({path:path.join(root,'提醒設定畫面.png'),fullPage:false});
 const stations=await api('/stations');const station=(stations.items??stations).find(s=>s.name?.includes('麻豆'));
 assert(station,'Madou fixture missing');
 const newer=await api(`/stations/${station.id}/rent-payment`),older=await api(`/stations/${station.id}/rent-application`);
 assert.deepEqual(older.items,newer.items,'Old and new page must share the entire canonical items');
 await fs.writeFile(path.join(root,'canonical-rental-comparison.json'),JSON.stringify({stationId:station.id,identical:true,items:newer.items},null,2));
 assert.deepEqual(errors,[]);
 await fs.writeFile(path.join(root,'ui-verification.json'),JSON.stringify({reportRows:report.items.length,reportSummary:report.summary,reportCsvDownloaded:true,reminderPageOpened:true,canonicalRentalIdentical:true,browserErrors:errors,approved:false,efSaved:false,efSubmitted:false},null,2));
 console.log('PASS: report page/CSV, reminder page, canonical rental equality; no approvals or EF writes.');
}finally{await browser.close();}
