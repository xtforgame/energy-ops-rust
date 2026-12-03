import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {chromium} from '../../../../ef-field-collector/node_modules/playwright-core/index.mjs';
import {fillInvoiceDemo,validateDemo} from '../invoice-demo-fill.mjs';

test('real DOM demo fills fixed values, preserves account defaults, does not save, detects cleared value',async()=>{
 const requests=[];
 const server=http.createServer((req,res)=>{
  requests.push(req.method+' '+req.url);
  res.setHeader('content-type','text/html;charset=utf-8');
  res.end(`<form action="/save" method="post">
  <input id="MasterPage_MasterPageContent_odmfa012003_txt" value="002">
  <input id="MasterPage_MasterPageContent_odmfa012004_txt" value="2026/12/03">
  <input id="MasterPage_MasterPageContent_odmfa012005_txt" value="J13000">
  <input id="MasterPage_MasterPageContent_odmfa012006_txt" value="JV199">
  <input id="MasterPage_MasterPageContent_odmfa012008_txt">
  <input id="MasterPage_MasterPageContent_odmfa012010_txt">
  <textarea id="MasterPage_MasterPageContent_odmfa012011_txt"></textarea>
  <input id="MasterPage_MasterPageContent_odmfa012012_txt">
  <input id="MasterPage_MasterPageContent_odmfa012020_txt">
  <input type="radio" id="MasterPage_MasterPageContent_odmfa012007_ctrolRadio0">
  <button id="MasterPage_btnCreateToolSaveForm">儲存</button><button id="MasterPage_btnCreateToolSendForm">傳送</button>
  </form>`);
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try{
  const page=await browser.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/efnet/src/FRM/ODMSS002/ODMSS002.aspx`);
  const data={demo:true,fields:{summary:'【示範勿送出】測試電費',amount:'100',counterpartyName:'示範收款對象',expectedReceiptDate:'2026/12/10'}};
  const report=await fillInvoiceDemo(page.mainFrame(),data,{settleMs:20});
  assert.equal(report.status,'filled_pending_business_validation');
  assert.equal(report.fields.find(x=>x.key==='companyCode').actual,'002');
  assert.equal(report.fields.find(x=>x.key==='amount').actual,'100');
  assert.equal(await page.locator('#MasterPage_MasterPageContent_odmfa012007_ctrolRadio0').isChecked(),true);
  await page.locator('#MasterPage_btnCreateToolSaveForm').click();
  assert.ok(!requests.some(r=>r.startsWith('POST')));
  await page.evaluate(()=>document.querySelector('#MasterPage_MasterPageContent_odmfa012010_txt').onblur=e=>e.target.value='');
  const failed=await fillInvoiceDemo(page.mainFrame(),data,{settleMs:20});
  assert.equal(failed.status,'incomplete');
  assert.equal(failed.fields.find(x=>x.key==='amount').status,'mismatch');
  assert.throws(()=>validateDemo({...data,demo:false}));
  assert.throws(()=>validateDemo({demo:true,fields:{...data.fields,summary:'正式申請'}}));
  assert.throws(()=>validateDemo({demo:true,fields:{...data.fields,unknown:'value'}}));
 }finally{await browser.close();await new Promise(r=>server.close(r));}
});
