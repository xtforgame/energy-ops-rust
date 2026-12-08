import {chromium} from '../../outlook-web-collector/node_modules/playwright-core/index.mjs';
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
const out=new URL('../output/rental-entry-20261204/',import.meta.url);
const session=JSON.parse(await fs.readFile(new URL('session.json',out),'utf8'));
const browser=await chromium.launch({channel:'msedge',headless:true});
const ctx=await browser.newContext({viewport:{width:1440,height:1000}}),page=await ctx.newPage();
page.setDefaultTimeout(15000);
const base='http://127.0.0.1:5192';
async function api(method,path,data){const r=await ctx.request.fetch(base+path,{method,data});const text=await r.text();assert(r.ok(),`${method} ${path}: ${r.status()} ${text}`);return text?JSON.parse(text):null;}
const input=(id)=>page.getByTestId(id).locator('input').first();
async function pick(id,name,multi=false){await page.getByTestId(id).getByRole('combobox').click();await page.getByRole('option',{name,exact:true}).click();if(multi)await page.keyboard.press('Escape');}
async function choose(label,name){await page.getByLabel(label,{exact:true}).click();await page.getByRole('option',{name,exact:true}).click();}
const errors=[];page.on('pageerror',e=>errors.push(String(e)));
try{
 await api('POST','/api/v1/auth/login',{username:session.user,password:session.password});
 const org=await api('POST','/api/v1/orgs',{uniqueName:'manual-'+Date.now(),name:'手動建檔驗證（模擬）'}),O=org.id,E=`/api/v1/orgs/${O}/energy`;
 const me=await api('GET','/api/v1/auth/session');await api('POST',`/api/v1/orgs/${O}/rbac/grants`,{userId:me.user.id,roleUniqueName:'energy:admin'});
 await api('POST',E+'/setup/install-defaults',{});
 await page.goto(base+'/?org='+O+'#/energyLandownerConsole');
 await page.getByTestId('landowner-new').click();await input('landowner-form-name').fill('手動建檔地主');await pick('landowner-form-partytype','公司');await page.getByTestId('landowner-form-save').click();await page.getByTestId('landowner-form-dialog').waitFor({state:'hidden'});
 console.log('PASS UI new landowner');
 await page.goto(base+'/?org='+O+'#/energyStationConsole');await page.getByTestId('station-new').click();await input('station-form-name').fill('手動建檔租金測試站');await input('station-form-customer-number').fill('00-00-0000-01-1');await page.getByTestId('station-form-more-section').locator('summary').click();await pick('station-form-landowner','手動建檔地主');await page.getByTestId('station-form-save').click();await page.getByTestId('station-form-dialog').waitFor({state:'hidden'});
 const stations=await api('GET',E+'/station-list'),sid=stations.items.find(x=>x.name==='手動建檔租金測試站').id;console.log('PASS UI new station',sid);
 await page.goto(base+'/?org='+O+'#/energyContractConsole');await page.getByTestId('contract-new').click();await input('contract-form-no').fill('DEMO-LEASE-001');await pick('contract-form-landowner','手動建檔地主',true);await pick('contract-form-stations','手動建檔租金測試站',true);await input('contract-form-validfrom').fill('2026-01-01');await page.getByTestId('contract-form-payment-section').locator('summary').click();await page.getByTestId('contract-form-paymentterms').locator('textarea').first().fill('次月15日前付款（模擬）');await page.getByTestId('contract-form-save').click();
 await page.getByTestId('contract-attachment-upload').waitFor();
 const pdfPage=await ctx.newPage();await pdfPage.setContent('<h1>SYNTHETIC LEASE - DO NOT SUBMIT</h1><p>8000 per month, quarterly, plus 5%.</p>');const pdf=await pdfPage.pdf();await pdfPage.close();await page.getByTestId('contract-attachment-upload').locator('input').setInputFiles({name:'synthetic-lease.pdf',mimeType:'application/pdf',buffer:pdf});await page.getByTestId('contract-attachment-list').getByText('synthetic-lease.pdf').waitFor();console.log('PASS UI contract saved and attachment uploaded');
 await page.goto(base+'/?org='+O+'#/energyStationConsole/'+sid+'/show');await page.getByRole('button',{name:'新增租金規則',exact:true}).click();
 await page.locator('summary').filter({hasText:'合約帶入與租約備件'}).click();
 await choose('本案場合約','DEMO-LEASE-001');await page.getByRole('button',{name:'帶入合約來源、效期及付款條件（僅補空白欄位）'}).click();await choose('帶入合約收款人','手動建檔地主');await page.getByLabel('synthetic-lease.pdf',{exact:true}).check();
 await choose('計算類型','固定租金');await page.getByLabel('固定租金金額（元）',{exact:true}).fill('8000');await choose('固定租金時間單位','每月');await page.locator('summary').filter({hasText:'付款週期、稅額與憑證'}).click();await choose('稅額處理','外加稅額');await page.getByLabel('租金稅率（%）',{exact:true}).fill('5');await choose('進位方式','收入合計後計算並四捨五入');await page.getByLabel('付款週期（月）',{exact:true}).fill('3');await page.getByLabel(/週期起算日/).fill('2026-01-01');await choose('規則確認狀態','已確認');await choose('租約備件狀態','完整合約已備');await choose('憑證提供方式','後補發票／收據');
 await page.screenshot({path:new URL('manual-rule-form.png',out).pathname.slice(1),fullPage:true});
 await page.getByRole('button',{name:'儲存租金規則',exact:true}).click();await page.getByText('規則已確認',{exact:true}).waitFor();
 const rules=await api('GET',E+`/stations/${sid}/rent-rules`);assert.equal(rules.items.length,1);const r=rules.items[0];assert.equal(r.rule.fixedAmount,'8000');assert.equal(r.rule.payee,'手動建檔地主');assert.equal(r.rule.validFrom,'2026-01-01');assert.equal(r.rule.paymentDeadline,'次月15日前付款（模擬）');assert.equal(r.rule.leaseEvidence.attachmentIds.length,1);
 const trial=await api('POST',E+`/stations/${sid}/rent-rules/${r.id}/preview`,{periodMonths:3});assert.equal(trial.grossRent,'25200');console.log('PASS stored rule preview: 8000 x 3 + 5% = 25200');
 const preview=await api('GET',E+`/stations/${sid}/rent-payment?periodStart=2026-10-01`);
 assert.equal(preview.items[0].grossRent,'25200');assert.equal(preview.items[0].periodStart,'2026-10-01');assert.equal(preview.items[0].periodEnd,'2026-12-31');console.log('PASS actual quarter preview without bills');
 assert.equal((await api('GET',E+'/ef-tasks')).items.length,0);
 await page.getByRole('button',{name:'預覽地主租金付款',exact:true}).click();
 await page.getByLabel('指定租金週期內日期（固定租金可無電費單）').fill('2026-10-01');await page.getByRole('button',{name:'查看該期',exact:true}).click();
 await page.getByRole('button',{name:'修改本期申請',exact:true}).click(); // 2026-12-09 欄位分級：按修改才出現輸入框
 await page.getByLabel('公司名稱（負責付款公司）',{exact:true}).fill('京承能源股份有限公司');
 for(const [label,value] of [['公司代碼','002'],['申請部門','J03102'],['申請人','JVSS02'],['指定付款日','2027-01-15']])await page.getByRole('dialog').getByLabel(label,{exact:true}).fill(value);
 await choose('發票方式','發票後補');
 await Promise.all([page.waitForResponse(r=>r.url().includes('/rent-payment/application')&&r.status()===200),page.getByRole('button',{name:'儲存租金申請草稿',exact:true}).click()]);
 assert.equal((await api('GET',E+'/ef-tasks')).items.length,0);console.log('PASS draft never queues EF');
 const reviewers=[];const departments=await api('GET',E+'/departments');
 const dept=(departments.items??departments).find(x=>x.key==='rent-reviewers');assert(dept,'rent review department');
 for(let i=0;i<5;i++){const email=`rental-review-${O}-${i}@example.test`,password='Local-test-only-12345';const member=await api('POST',`/api/v1/orgs/${O}/members`,{email,name:'測試租金審核員'+i,password});await api('POST',`/api/v1/orgs/${O}/rbac/grants`,{userId:member.id,roleUniqueName:'energy:operator'});await api('PUT',E+`/departments/${dept.id}/members/${member.id}`,{role:'member'});reviewers.push({...member,email,password});}
 const outsider=await api('POST',`/api/v1/orgs/${O}/members`,{email:`outsider-${O}@example.test`,name:'未授權承辦',password:'Local-test-only-12345'});await api('POST',`/api/v1/orgs/${O}/rbac/grants`,{userId:outsider.id,roleUniqueName:'energy:operator'});
 let fresh=(await api('GET',E+`/stations/${sid}/rent-payment?periodStart=2026-10-01`)).items[0];
 const confirmBody={ruleId:r.id,periodStart:fresh.periodStart,periodEnd:fresh.periodEnd,sourceRevision:fresh.application.sourceRevision,draftRevision:fresh.application.draftRevision,fields:fresh.application.fields,invoiceTiming:'later',voucherAttachmentIds:[],action:'confirm'};
 const other=await browser.newContext();await other.request.post(base+'/api/v1/auth/login',{data:{username:`outsider-${O}@example.test`,password:'Local-test-only-12345'}});const denied=await other.request.post(base+E+`/stations/${sid}/rent-payment/application`,{data:confirmBody});assert.equal(denied.status(),403);await other.close();console.log('PASS non-reviewer forbidden');
 await api('POST','/api/v1/auth/login',{username:reviewers[2].email,password:reviewers[2].password});await page.reload();
 await page.getByRole('button',{name:'預覽地主租金付款',exact:true}).click();await page.getByLabel('指定租金週期內日期（固定租金可無電費單）').fill('2026-10-01');await page.getByRole('button',{name:'查看該期',exact:true}).click();
 await page.getByRole('button',{name:'確認本期租金並自動填入 EF',exact:true}).click();await page.getByText(/已由一位租金審核人員確認資料/).waitFor();
 await page.screenshot({path:new URL('rental-approved.png',out).pathname.slice(1),fullPage:true});
 await api('POST','/api/v1/auth/login',{username:session.user,password:session.password});
 const approved=(await api('GET',E+`/stations/${sid}/rent-payment?periodStart=2026-10-01`)).items[0];assert.equal(approved.application.confirmedBy,reviewers[2].id);assert.equal(approved.application.state,'dataConfirmed');assert.equal(approved.application.fields.companyCode,'002');assert.equal(approved.application.fields.paymentDate,'2027-01-15');assert.deepEqual(approved.application.missingFields,[]);
 const tasks=await api('GET',E+'/ef-tasks');assert.equal(tasks.items.length,1);assert.equal(tasks.items[0].state,'queued');
 const stale=await ctx.request.post(base+E+`/stations/${sid}/rent-payment/application`,{data:confirmBody});assert.equal(stale.status(),409);assert.equal((await api('GET',E+'/ef-tasks')).items.length,1);
 console.log('PASS one of five reviewers approves; one EF task; stale repeat rejected');
 await fs.writeFile(new URL('handoff.json',out),JSON.stringify({orgId:O,stationId:sid,approved,tasks},null,2));
 await fs.writeFile(new URL('result.json',out),JSON.stringify({orgId:O,stationId:sid,rules,trial,preview,errors},null,2));assert.deepEqual(errors,[]);console.log('PASS report saved');
}catch(e){await page.screenshot({path:new URL('failure.png',out).pathname.slice(1),fullPage:true});await fs.writeFile(new URL('failure.txt',out),await page.locator('body').innerText());throw e;}finally{await browser.close();}
