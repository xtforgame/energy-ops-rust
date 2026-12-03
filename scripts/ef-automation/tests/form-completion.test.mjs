import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';import {createHash} from 'node:crypto';
import {chromium} from '../../../../ef-field-collector/node_modules/playwright-core/index.mjs';
import {detailInputs,addDetails,downloadAttachments,uploadAttachments,validateLines,cents} from '../form-completion.mjs';
import {installPreviewGuard} from '../unified-demo.mjs';
const lines=[{description:'設備發電使用電費',currency:'TWD',amount:'100.10'},{description:'電表租費',currency:'TWD',amount:'20.20'}];
const mapping={rows:'#details tbody tr',columns:{description:'.description',currency:'.currency',amount:'.amount'},total:'#total'};
test('exact decimal sum, missing fields, mismatched total and mixed currencies stop before input',()=>{
 assert.equal(validateLines(lines,'120.30'),12030n);assert.equal(cents('1,234.05'),123405n);
 assert.throws(()=>validateLines(lines,'120.29'));assert.throws(()=>validateLines([lines[0],{...lines[1],currency:'USD'}],'120.30'));assert.throws(()=>cents('10.001'));
});
test('real browser adds two rows exactly once, verifies totals; timeout never clicks twice; send blocked',async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true});const page=await browser.newPage();
 try{
 await page.setContent(`<form><input id="${detailInputs.description.slice(1)}"><select id="${detailInputs.currency.slice(1)}"><option>TWD</option></select><input id="${detailInputs.amount.slice(1)}"><button id="${detailInputs.add.slice(1)}">確定新增</button><button id="MasterPage_btnCreateToolSendForm">送出</button></form><table id="details"><tbody></tbody></table><input id="total" value="0">`);
 await page.evaluate(({inputs})=>{window.clicks=0;window.sent=0;window.timeout=false;document.querySelector(inputs.add).onclick=e=>{e.preventDefault();window.clicks++;if(window.timeout)return;const tr=document.createElement('tr');for(const k of ['description','currency','amount']){const td=document.createElement('td');td.className=k;td.textContent=document.querySelector(inputs[k]).value;tr.append(td);}document.querySelector('#details tbody').append(tr);document.querySelector('#total').value=[...document.querySelectorAll('.amount')].reduce((s,c)=>s+Math.round(Number(c.textContent)*100),0)/100;};document.querySelector('#MasterPage_btnCreateToolSendForm').onclick=()=>window.sent++;},{inputs:detailInputs});
 await installPreviewGuard(page.mainFrame());
 const result=await addDetails(page.mainFrame(),lines,'120.30',mapping);assert.equal(result.rows,2);
 await addDetails(page.mainFrame(),lines,'120.30',mapping);assert.equal(await page.evaluate(()=>window.clicks),2);
 await page.locator('#MasterPage_btnCreateToolSendForm').click();assert.equal(await page.evaluate(()=>window.sent),0);
 await page.locator('#total').fill('120.29');await assert.rejects(addDetails(page.mainFrame(),lines,'120.30',mapping),/ef_total_mismatch/);
 await page.evaluate(()=>{document.querySelector('#details tbody').innerHTML='';window.timeout=true;});
 await assert.rejects(addDetails(page.mainFrame(),lines,'120.30',mapping,{timeout:120}),/ambiguous/);assert.equal(await page.evaluate(()=>window.clicks),3);
 }finally{await browser.close();}
});
test('attachments fetched by id, hash verified, deduplicated, wrong bytes rejected',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ef-files-'));const bytes=Buffer.from('%PDF-test');let calls=0;
 const ref={id:1,originalFilename:'測試.pdf',hash:createHash('sha256').update(bytes).digest('hex')};
 try{const files=await downloadAttachments({download:async()=>{calls++;return bytes;}},[ref,ref],dir);assert.equal(files.length,1);assert.equal(calls,1);assert.equal(await fs.readFile(files[0].path,'utf8'),'%PDF-test');
 await assert.rejects(downloadAttachments({download:async()=>Buffer.from('wrong')},[ref],dir),/hash/);
 await assert.rejects(downloadAttachments({download:async()=>bytes},[{...ref,hash:null}],dir),/metadata/);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
test('hidden file picker uploads each file, waits for matching name AND success; duplicate retry blocked',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ef-upload-'));const browser=await chromium.launch({channel:'msedge',headless:true});const p=await browser.newPage();
 try{
 const bytes=Buffer.from('%PDF-test');const hash=createHash('sha256').update(bytes).digest('hex');const files=await downloadAttachments({download:async()=>bytes},[{id:1,hash,originalFilename:'一.pdf'},{id:2,hash,originalFilename:'二.pdf'}],dir);
 await p.setContent('<input type="file" id="upload" hidden><table id="files"><tbody></tbody></table>');
 await p.evaluate(()=>{document.querySelector('#upload').onchange=e=>{const row=document.createElement('tr');const n=document.createElement('td');n.className='name';n.textContent=e.target.files[0].name;const s=document.createElement('td');s.className='status';s.textContent='上傳完成';row.append(n,s);document.querySelector('tbody').append(row);};});
 const m={input:'#upload',rows:'#files tbody tr',columns:{name:'.name',status:'.status'},successText:'上傳完成'};
 assert.equal((await uploadAttachments(p.mainFrame(),files,m)).count,2);
 await assert.rejects(uploadAttachments(p.mainFrame(),files,m),/existing_attachments/);
 await assert.rejects(uploadAttachments(p.mainFrame(),files,{}),/locator_required/);
 }finally{await browser.close();await fs.rm(dir,{recursive:true,force:true});}
});
