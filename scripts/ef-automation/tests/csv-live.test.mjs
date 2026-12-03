import test from 'node:test';import assert from 'node:assert/strict';import http from 'node:http';
import {chromium} from '../../../../ef-field-collector/node_modules/playwright-core/index.mjs';
import {readFields,dataOperations,companyCode} from '../csv-fields.mjs';import {rentalCsv} from '../rental-csv.generated.mjs';import {fillDemo} from '../unified-demo.mjs';
const rental={grossRent:12982,payee:'測試地主',calculationType:'percentage',basis:'gross',percent:8,rounding:'total',taxMode:'included',taxPercent:5,application:{fields:{companyName:'京承能源股份有限公司',companyCode:'002',summary:'支付測試案場租金（2026/10/01–2026/10/31）',paymentDate:'2026-12-10',paymentMethod:'匯款',voucherStatus:'無，後補',contractOption:'有合約/簽呈'}}};
test('platform rental CSV maps real values, preserves zeros, dates, rejects conflicting company and wrong type',()=>{
 const f=readFields(rentalCsv(rental));const ops=dataOperations('payment',f);
 assert.equal(companyCode(f),'002');assert.equal(ops.find(o=>o.label==='付款日期').value,'2026/12/10');assert.equal(ops.find(o=>o.label==='明細金額').value,'12982');assert.equal(ops.find(o=>o.label==='付款對象').value,'測試地主');assert.ok(!ops.some(o=>String(o.value).includes('電表租費')));
 assert.throws(()=>companyCode({...f,companyCode:'003'}));assert.throws(()=>dataOperations('invoice',f));assert.throws(()=>dataOperations('payment',{...f,paymentDate:'2026-02-30'}));
 assert.equal(dataOperations('payment',{...f,paymentDate:''}).find(o=>o.label==='付款日期').kind,'missing');
});
test('browser fills rental company, payee, summary and date from exported CSV, verifies lookup, no submit',async()=>{
 const f=readFields(rentalCsv(rental));let posts=0;
 const server=http.createServer((req,res)=>{if(req.method==='POST')posts++;res.setHeader('content-type','text/html;charset=utf-8');
 const invoice=req.url.includes('ODMSS002');const active=invoice?{...f,applicationType:'invoice',amount:'16874',counterpartyName:'台電',summary:'實際開票摘要',expectedReceiptDate:'2026-12-10',counterpartyTaxId:'12345678'}:f;const ops=dataOperations(invoice?'invoice':'payment',active);let html='<form action="/save" method="post"><table>';
 for(const [i,o] of ops.entries()){
 if(o.label==='付款對象')continue;
 let id=o.selector?.slice(1)||'semantic'+i;
 if(o.label==='廠商'){html+='<tr><td><input type="radio" id="'+id+'">廠商<input id="vendor"></td></tr>';continue;}
 html+='<tr><td>'+(o.semantic?'<label for="'+id+'">'+o.label+'</label>':'')+(o.kind==='select'?'<select id="'+id+'"><option>TWD</option></select>':'<input id="'+id+'" type="'+(o.kind==='radio'?'radio':'text')+'" value="'+(o.kind==='preserve'?'default':'')+'">')+(o.label==='公司代碼'?'<span id="company-name"></span>':'')+'</td></tr>';
 }
 res.end(html+'</table><button id="MasterPage_btnCreateToolSendForm">送出</button></form><script>document.querySelector("input").onblur=()=>document.querySelector("#company-name").textContent="京承能源股份有限公司";</script>');
 });await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({channel:'msedge',headless:true});
 try{const p=await browser.newPage();await p.goto('http://127.0.0.1:'+server.address().port+'/efnet/src/FRM/ODMSS001/ODMSS001.aspx');const r=await fillDemo(p.mainFrame(),'payment',0,f);
 assert.equal(r.status,'ui_filled_business_unverified',JSON.stringify(r));assert.equal(await p.locator('#vendor').inputValue(),'測試地主');assert.equal(await p.locator('#MasterPage_MasterPageContent_odmfa002a031_txt').inputValue(),f.summary);assert.equal(await p.locator('#MasterPage_MasterPageContent_odmfa002a023_txt').inputValue(),'2026/12/10');assert.equal(r.fields.at(-1).status,'matched_ui');await p.locator('#MasterPage_btnCreateToolSendForm').click();assert.equal(posts,0);
 const invoice={...f,applicationType:'invoice',amount:'16874',counterpartyName:'台電',summary:'實際開票摘要',expectedReceiptDate:'2026-12-10',counterpartyTaxId:'12345678'};
 await p.goto('http://127.0.0.1:'+server.address().port+'/efnet/src/FRM/ODMSS002/ODMSS002.aspx');const ir=await fillDemo(p.mainFrame(),'invoice',0,invoice);assert.equal(ir.status,'ui_filled_business_unverified',JSON.stringify(ir));assert.equal(await p.locator('#MasterPage_MasterPageContent_odmfa012010_txt').inputValue(),'16874');
 }finally{await browser.close();await new Promise(r=>server.close(r));}
});
