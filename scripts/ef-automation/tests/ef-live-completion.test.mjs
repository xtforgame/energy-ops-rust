import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import {createHash} from 'node:crypto';
import {chromium} from '../../../../ef-field-collector/node_modules/playwright-core/index.mjs';
import {readActiveGrid,addDetails,detailInputs} from '../form-completion.mjs';
import {uploadEfAttachments,completionDiagnostic} from '../ef-live-completion.mjs';
test('special grid resolves columns by header, rejects unknown layout and collects only scoped diagnostic',async()=>{
 const b=await chromium.launch({channel:'msedge',headless:true});try{const p=await b.newPage();
 await p.setContent('<input type=password value=SECRET><input id=MasterPage_MasterPageContent_odmfa002a018_txt value=30><span id=GridUserControl1><span class=aw-grid-header id=GridUserControl1-header-2><span class=aw-item-text>金額</span></span><span class=aw-grid-header id=GridUserControl1-header-0>申請事由</span><span class=aw-grid-header id=GridUserControl1-header-1>幣別</span><div class=aw-grid-row><span class=aw-grid-cell id=GridUserControl1-cell-0-0>測試A</span><span class=aw-grid-cell id=GridUserControl1-cell-1-0>TWD</span><span class=aw-grid-cell id=GridUserControl1-cell-2-0>10</span></div><div class=aw-grid-row><span class=aw-grid-cell id=GridUserControl1-cell-0-1>測試B</span><span class=aw-grid-cell id=GridUserControl1-cell-1-1>TWD</span><span class=aw-grid-cell id=GridUserControl1-cell-2-1>20</span></div></span>');
 assert.deepEqual(await readActiveGrid(p.mainFrame()),[{description:'測試A',currency:'TWD',amount:'10'},{description:'測試B',currency:'TWD',amount:'20'}]);
 const d=await completionDiagnostic(p.mainFrame());assert.equal(d.total,'30');assert.ok(!JSON.stringify(d).includes('SECRET'));
 await p.locator('#GridUserControl1-header-2').evaluate(e=>e.textContent='未知');await assert.rejects(readActiveGrid(p.mainFrame()),/header_locator/);
 }finally{await b.close();}
});
test('observed attachment two-popup flow verifies all files and owner; no save/send; repeats and wrong owner stop',async()=>{
 const b=await chromium.launch({channel:'msedge',headless:true});const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ef-live-'));try{
 const context=await b.newContext();let owner='JVSS02',uploads=0,sends=0;const rows=[];
 const origin='http://127.0.0.1',base='/efnet/src/_Common/AppUtil/Attachment/';
 await context.exposeFunction('uploadedFile',(name,size)=>{uploads++;rows.push({name,size});});
 await context.exposeFunction('savedOrSent',()=>{sends++;});
 await context.route('**/*',async route=>{const u=new URL(route.request().url());let html;
 if(u.pathname.endsWith('ODMSS001.aspx'))html=`<img id="MasterPage_btnCreateToolAttachment" title="附件" style="width:30px;height:30px" onclick="window.open('${base}UploadAttachment.aspx')">`;
 else if(u.pathname.endsWith('UploadAttachment.aspx'))html=`<input type=image id=btnOpenUpload style="width:30px;height:30px" onclick="window.open('${base}UploadAttachmentPage.aspx');return false"><table id=DataGrid1><tr><th>序號</th><th>刪除</th><th>下載</th><th>檔案名稱</th><th>檔案大小</th><th>上傳者</th><th>上傳時機</th><th>修改日期</th></tr>${rows.map((r,i)=>`<tr><td>${i}</td><td></td><td><input type=image id=DataGrid1_ctl${i+2}_btnDownLoadFile></td><td>${r.name}</td><td>${r.size}</td><td>人員(${owner})</td><td>填表</td><td>2026/12/03</td></tr>`).join('')}</table>`;
 else if(u.pathname.endsWith('UploadAttachmentPage.aspx'))html=`<form><input type=file multiple id=SelectFile><input type=submit id=btnUpload value=上傳檔案><button id=MasterPage_btnCreateToolSendForm onclick="savedOrSent()">送出</button></form><script>document.querySelector('form').onsubmit=async e=>{e.preventDefault();const f=document.querySelector('#SelectFile').files[0];await uploadedFile(f.name,f.size);window.opener.location.reload();window.close();};</script>`;
 else throw Error('unexpected route '+u.pathname);
 await route.fulfill({contentType:'text/html; charset=utf-8',body:html});});
 const p=await context.newPage();await p.goto(origin+'/efnet/src/FRM/ODMSS001/ODMSS001.aspx');
 const bytes=Buffer.from('TEST-PDF'),hash=createHash('sha256').update(bytes).digest('hex');const files=[];
 for(const name of ['A.pdf','B.pdf']){const file=path.join(dir,name);await fs.writeFile(file,bytes);files.push({path:file,name,size:bytes.length,hash});}
 const result=await uploadEfAttachments(context,p.mainFrame(),files,'JVSS02');assert.equal(result.count,2);assert.equal(uploads,2);assert.equal(sends,0);
 for(const q of context.pages())if(q!==p)await q.close();
 await assert.rejects(uploadEfAttachments(context,p.mainFrame(),files,'JVSS02'),/existing_attachments/);assert.equal(uploads,2);
 for(const q of context.pages())if(q!==p)await q.close();rows.length=0;owner='JVSS01';
 await assert.rejects(uploadEfAttachments(context,p.mainFrame(),files,'JVSS02'),/owner_mismatch/);assert.equal(uploads,3);
 }finally{await b.close();await fs.rm(dir,{recursive:true,force:true});}
});

import {submitApprovedForm} from '../submit-form.mjs';
for(const [code,stuck] of [['ODMSS001',false],['ODMSS002',false],['ODMSS002',true]])test('verified modal close '+code+' stuck='+stuck,async()=>{
 const b=await chromium.launch({channel:'msedge',headless:true});const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ef-live-'));try{
 const context=await b.newContext();let owner='JVSS02',uploads=0,sends=0;const rows=[];
 const origin='http://127.0.0.1',base='/efnet/src/_Common/AppUtil/Attachment/';
 await context.exposeFunction('uploadedFile',(name,size)=>{uploads++;rows.push({name,size});});
 await context.exposeFunction('savedOrSent',()=>{sends++;});
 await context.route('**/*',async route=>{const u=new URL(route.request().url());let html;
 if(u.pathname.endsWith(code+'.aspx'))html=`<button id=MasterPage_btnCreateToolAttachment onclick="document.querySelector('#divDialog').hidden=false;document.querySelector('iframe').src='${base}UploadAttachment.aspx'">附件</button><button id=MasterPage_btnCreateToolSendForm onclick="window.sent++;document.body.innerHTML='<p>表單傳送成功 單號：202612180124</p>'">傳送</button><script>window.sent=0</script><div hidden id=divDialog><div id=divDialogMask style="position:fixed;inset:0;background:#8888"></div><iframe style="position:relative;width:750px;height:400px"></iframe></div>`;
 else if(u.pathname.endsWith('UploadAttachment.aspx'))html=`<input id=btnClose type=button value=關閉視窗 onclick="if(!${stuck})parent.document.querySelector('#divDialog').hidden=true"><input type=image id=btnOpenUpload style="width:30px;height:30px" onclick="window.open('${base}UploadAttachmentPage.aspx');return false"><table id=DataGrid1><tr><th>序號</th><th>刪除</th><th>下載</th><th>檔案名稱</th><th>檔案大小</th><th>上傳者</th><th>上傳時機</th><th>修改日期</th></tr>${rows.map((r,i)=>`<tr><td>${i}</td><td></td><td><input type=image id=DataGrid1_ctl${i+2}_btnDownLoadFile></td><td>${r.name}</td><td>${r.size}</td><td>人員(${owner})</td><td>填表</td><td>2026/12/03</td></tr>`).join('')}</table>`;
 else if(u.pathname.endsWith('UploadAttachmentPage.aspx'))html=`<form><input type=file multiple id=SelectFile><input type=submit id=btnUpload value=上傳檔案><button id=MasterPage_btnCreateToolSendForm onclick="savedOrSent()">送出</button></form><script>document.querySelector('form').onsubmit=async e=>{e.preventDefault();const f=document.querySelector('#SelectFile').files[0];await uploadedFile(f.name,f.size);window.opener.location.reload();window.close();};</script>`;
 else throw Error('unexpected route '+u.pathname);
 await route.fulfill({contentType:'text/html; charset=utf-8',body:html});});
 const p=await context.newPage();await p.goto(origin+'/efnet/src/FRM/'+code+'/'+code+'.aspx');
 const bytes=Buffer.from('TEST-PDF'),hash=createHash('sha256').update(bytes).digest('hex');const files=[];
 for(const name of ['A.pdf','B.pdf']){const file=path.join(dir,name);await fs.writeFile(file,bytes);files.push({path:file,name,size:bytes.length,hash});}

 const action=()=>uploadEfAttachments(context,p.mainFrame(),files,owner);
 if(stuck){await assert.rejects(action,/form_still_blocked/);assert.equal(await p.evaluate(()=>window.sent),0);return;}
 const a=await action();assert.equal(a.count,2);assert.equal(await p.evaluate(()=>window.sent),0);
 const r=await submitApprovedForm({opened:{frame:p.mainFrame()},policy:{},result:{status:'ui_filled_business_unverified',completion:{verified:true},fields:[{status:'matched_ui'}],pending:[]},timeoutMs:2000});
 assert.equal(r.status,'confirmed');assert.equal(await p.evaluate(()=>window.sent),1);
 }finally{await b.close();await fs.rm(dir,{recursive:true,force:true});}
});

test('payment grid: skip only the captured empty size sample, add two rows once, reject real malformed rows',async()=>{
 const b=await chromium.launch({channel:'msedge',headless:true});
 try{
 const p=await b.newPage();
 await p.setContent(`<div id=GridUserControl1>
 ${['申請事由','幣別','金額'].map((h,i)=>'<span class="aw-grid-header" id="GridUserControl1-header-'+i+'-0">'+h+'</span>').join('')}
 <div id=lines></div><span id=GridUserControl1-footers-0-center-end class="aw-grid-cell aw-column-space"></span>
 <span id=GridUserControl1-box-sample class="aw-row-sample aw-grid-row" style="display:block;height:18px"></span></div>
 <input id="${detailInputs.description.slice(1)}"><select id="${detailInputs.currency.slice(1)}"><option>TWD</option></select>
 <input id="${detailInputs.amount.slice(1)}"><button id="${detailInputs.add.slice(1)}">確定新增</button><input id=total>`);
 await p.evaluate(d=>{
  const button=document.querySelector(d.add);
  button.onclick=()=>{
   const lines=document.querySelector('#lines'),row=document.createElement('div');row.className='aw-grid-row';
   [d.description,d.currency,d.amount].forEach((key,i)=>{const c=document.createElement('span');c.className='aw-grid-cell';c.id='GridUserControl1-cell-'+i+'-'+lines.children.length;c.innerText=document.querySelector(key).value;row.append(c);});
   lines.append(row);const total=document.querySelector('#total');total.value=Number(total.value)+Number(document.querySelector(d.amount).value);
  };
 },detailInputs);
 assert.deepEqual(await readActiveGrid(p.mainFrame()),[]);
 const add=()=>addDetails(p.mainFrame(),[{description:'設備電費',currency:'TWD',amount:10},{description:'電表租費',currency:'TWD',amount:20}],30,{reader:'activewidgets',total:'#total'});
 assert.equal((await add()).rows,2);assert.equal((await add()).rows,2);
 assert.equal(await p.locator('#total').inputValue(),'30');
 await p.locator('#lines').evaluate(e=>e.insertAdjacentHTML('beforeend','<div class="aw-grid-row">異常列</div>'));
 await assert.rejects(readActiveGrid(p.mainFrame()),/grid_cell_locator_required/);
 }finally{await b.close();}
});
