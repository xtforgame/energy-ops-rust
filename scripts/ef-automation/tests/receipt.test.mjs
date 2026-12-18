import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from '../../../../ef-field-collector/node_modules/playwright-core/index.mjs';
import {submitApprovedForm} from '../submit-form.mjs';
import {processTask} from '../task-worker.mjs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
const diagram=(code,id)=>'單據:'+code+' (電費單自動化)'+(code==='ODMSS002'?'開立(作廢)發票申請單':'付款申請單')+' ('+id+')<div>填表人</div>第 1 關 (關號 0030) 支號0010 (流程角色: 動態群組) (未簽核)';
test('EF receipt: two sequential submissions, form scope, history, single click and no replay',async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true});
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ef-receipt-'));
 try{
 let n=0;
 async function send(code,after,old='',confirmed=true){
  const page=await browser.newPage();
  const route='http://127.0.0.1/efnet/src/frm/'+code+'/'+code+'.aspx';
  await page.route('**/*',r=>r.fulfill({contentType:'text/html; charset=utf-8',body:'<button id=MasterPage_btnCreateToolSendForm>傳送</button>'+old}));
  await page.goto(route);
  await page.evaluate(after=>{window.sends=0;document.querySelector('button').onclick=()=>{window.sends++;if(after.startsWith('popup:'))window.open('about:blank').document.body.innerHTML=after.slice(6);else document.body.innerHTML=after;};},after);
  const type=code==='ODMSS001'?'payment':'invoice';
  const filled={type,status:'ui_filled_business_unverified',pending:[],completion:{verified:true,attachments:{form:code}},fields:['公司代碼','申請人',type==='invoice'?'項目說明':'申請摘要'].map((label,i)=>({label,actual:['003','JVSS01','大豐'][i],status:'matched_ui'}))};
  const api={update:async(t,s,r)=>{if(s==='submitted')assert.ok(r.submission.receipt);}};
  const task={id:++n,payload:{applicationType:type,kind:'bill',approvalState:'approved',fields:[{key:'amount',value:'253'}],applicationReview:{state:'confirmed_for_handoff'}}};
  const r=await processTask(api,task,dir,async()=>filled,{submit:result=>submitApprovedForm({opened:{frame:page.mainFrame()},policy:{},result,timeoutMs:700})});
  assert.equal(r.state,confirmed?'submitted':'submission_unknown',JSON.stringify(r));
  assert.equal(await page.evaluate(()=>window.sends),1);
  await page.close();assert.ok(page.isClosed());
  const again=await processTask(api,task,dir,async()=>assert.fail('replayed'));
  assert.equal(again.state,r.state);
  return r.result.submission.receipt;
 }
 const pay='ODMSS001',inv='ODMSS002';
 assert.equal(await send(inv,diagram(inv,'202612160001')),'202612160001');
 assert.equal(await send(pay,'<iframe srcdoc="'+diagram(pay,'202612160002')+'"></iframe>'),'202612160002');
 assert.equal(await send(pay,'popup:'+diagram(pay,'202612160005')),'202612160005');
 await send(inv,diagram(pay,'202612160003'),'',false);
 await send(inv,diagram(inv,'202612160001'),diagram(inv,'202612160001'),false);
 await send(pay,diagram(pay,'202612160001')+diagram(pay,'202612160004'),'',false);
 await send(inv,'傳送成功！','',false);
 await send(pay,'單號:202612160001','',false);
 const formal='單別：ODMSS002 開立(作廢)發票申請單 單號：202612160001<input value="003"><input value="JVSS01"><textarea>大豐</textarea>';
 assert.equal(await send(inv,formal),'202612160001');
 await send(inv,formal.replace('大豐','別案'),'',false);
 }finally{await browser.close();await fs.rm(dir,{recursive:true,force:true});}
});
