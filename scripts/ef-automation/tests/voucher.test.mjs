import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from '../../../../ef-field-collector/node_modules/playwright-core/index.mjs';
import {dataOperations,locateVoucher,checkCounterparty} from '../csv-fields.mjs';
test('existing invoice and rental voucher retain description; empty evidence is not invented',()=>{
 for(const value of ['有，租金計算表','有，電表租費發票BBR123']){
  const ops=dataOperations('payment',{applicationType:'payment',voucherStatus:value});
  assert.ok(ops.some(o=>o.label==='已有憑證'&&o.selector.endsWith('027_ctrolRadio1')));
  assert.equal(ops.find(o=>o.label==='憑證內容').value,value.slice(2));
 }
 assert.equal(dataOperations('payment',{applicationType:'payment',voucherStatus:'有'}).find(o=>o.label==='憑證內容').kind,'missing');
});
test('plain counterparty readback can pass; query-backed or cleared values remain unverified',async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try{const p=await browser.newPage();await p.setContent('<table><tr><td><input id="MasterPage_MasterPageContent_odmfa012008_txt" value="台電"></td></tr></table>');
  assert.equal(await checkCounterparty(p.mainFrame(),'invoice',{counterpartyName:'台電'}),true);
  assert.equal(await checkCounterparty(p.mainFrame(),'invoice',{counterpartyName:'另一家公司'}),false);
  await p.locator('td').evaluate(e=>e.insertAdjacentHTML('beforeend','<img name="QryButton">'));
  assert.equal(await checkCounterparty(p.mainFrame(),'invoice',{counterpartyName:'台電'}),false);
 }finally{await browser.close();}
});
test('voucher locator selects only the unique editable field beside selected voucher; ambiguity never fills',async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try{const p=await browser.newPage();await p.setContent('<div><input type="radio" checked id="MasterPage_MasterPageContent_odmfa002a027_ctrolRadio1">有，<input id="evidence"></div><div><input id="unrelated"></div>');
  await locateVoucher(p.mainFrame());
  assert.equal(await p.locator('[data-energy-voucher]').getAttribute('id'),'evidence');
  await p.locator('[data-energy-voucher]').fill('租金計算表');
  assert.equal(await p.locator('#unrelated').inputValue(),'');
  await p.locator('#evidence').evaluate(e=>e.insertAdjacentHTML('afterend','<input id="ambiguous">'));
  await locateVoucher(p.mainFrame());assert.equal(await p.locator('[data-energy-voucher]').count(),0);
 }finally{await browser.close();}
});

import {verifyGreenetVoucher} from '../task-worker.mjs';
test('天能開票僅對配對完整主單勾其他並核對說明，保留異常既有內容',async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try{
 const pg=await browser.newPage(),frame=pg.mainFrame();
 const payload={applicationType:'invoice',invoiceSop:{key:'tianneng_invoice'},invoiceAttachmentPairing:{state:'matched',parts:[{role:'tiannengBill',pages:[1]},{role:'taipowerFeeList',pages:[1,2,3]}]}};
 const radio='<input id="MasterPage_MasterPageContent_odmfa012014_ctrolRadio1" type="radio">其他，';
 await pg.setContent(radio+'<input type="text">');
 assert.equal(await verifyGreenetVoucher(frame,{}),undefined);
 await assert.rejects(verifyGreenetVoucher(frame,{...payload,invoiceAttachmentPairing:{}}),/缺少/);
 assert.equal((await verifyGreenetVoucher(frame,payload)).description,'台電轉供單清單+天能電費單');
 await pg.setContent(radio+'<input type="text" value="原值">');
 await assert.rejects(verifyGreenetVoucher(frame,payload),/不符/);
 await pg.setContent(radio);assert.equal((await verifyGreenetVoucher(frame,payload)).checked,true);
 await pg.setContent('<input>'); await assert.rejects(verifyGreenetVoucher(frame,payload),/找不到/);
 }finally{await browser.close();}
});
