// Local platform + synthetic EF. Never contacts the customer's EF host.
import {chromium} from '../../ef-field-collector/node_modules/playwright-core/index.mjs';
import fs from 'node:fs/promises';import path from 'node:path';import http from 'node:http';import assert from 'node:assert/strict';import {fileURLToPath} from 'node:url';
import {Platform,processTask,taskFields,fillApprovedTask} from './ef-automation/task-worker.mjs';
import {dataOperations} from './ef-automation/csv-fields.mjs';
import {LOGIN,loginAndOpen} from './ef-automation/session.mjs';
import {detailInputs} from './ef-automation/form-completion.mjs';
import {liveMappings} from './ef-automation/ef-live-completion.mjs';
const out=fileURLToPath(new URL('../output/rental-entry-20261204/',import.meta.url));
const session=JSON.parse(await fs.readFile(path.join(out,'session.json'),'utf8')),handoff=JSON.parse(await fs.readFile(path.join(out,'handoff.json'),'utf8'));
process.env.EF_PLATFORM_USER=session.user;process.env.EF_PLATFORM_PASSWORD=session.password;
const api=new Platform({url:'http://127.0.0.1:5192/',org:handoff.orgId});await api.preflight();const {task}=await api.claim('local-rental-browser-test');assert(task,'expected queued rental task');
const fields=taskFields(task.payload);assert.equal(fields.amount,'25200');assert.equal(fields.companyCode,'002');assert.equal(fields.payee,'手動建檔地主');
let submitted=0,authenticated=0;const uploaded=[];
const attachmentBase='/efnet/src/_Common/AppUtil/Attachment/';
const loginHtml=`<html><body><script>const paths=${JSON.stringify(LOGIN)};function make(p){let el=document.documentElement;for(const s of p.replace('xpath=','').split('/').slice(2)){const m=s.match(/(\\w+)(?:\\[(\\d+)\\])?/),n=+(m[2]||1);let kids=[...el.children].filter(x=>x.tagName.toLowerCase()===m[1]);while(kids.length<n){const c=document.createElement(m[1]);el.appendChild(c);kids.push(c);}el=kids[n-1];}return el;}make(paths.user).type='text';make(paths.pass).type='password';const b=make(paths.button);b.type='button';b.onclick=()=>fetch('/auth',{method:'POST',body:make(paths.user).value+':'+make(paths.pass).value}).then(r=>{if(r.ok)location='/home';});</script></body></html>`;
function formHtml(){let html='<form action="/save" method="post"><table>';
 for(const [i,o] of dataOperations('payment',fields).entries()){
  if(o.label==='付款對象')continue;
  const id=o.selector?.slice(1)||'semantic'+i;
  if(o.label==='廠商'){html+=`<tr><td><input type=radio id="${id}">廠商<input id=vendor></td></tr>`;continue;}
  html+='<tr><td>'+(o.semantic?`<label for="${id}">${o.label}</label>`:'')+(o.kind==='select'?`<select id="${id}"><option>TWD</option></select>`:`<input id="${id}" type="${o.kind==='radio'?'radio':'text'}" value="${o.kind==='preserve'?'default':''}">`)+(o.label==='公司代碼'?'<span id=company-name></span>':'')+'</td></tr>';
 }
 return html+`</table><button id="${detailInputs.add.slice(1)}">確定新增</button><div id=GridUserControl1><span class=aw-grid-header id=GridUserControl1-header-0>申請事由</span><span class=aw-grid-header id=GridUserControl1-header-1>幣別</span><span class=aw-grid-header id=GridUserControl1-header-2>金額</span><div id=details></div></div><input id=MasterPage_MasterPageContent_odmfa002a018_txt value=0><img id=MasterPage_btnCreateToolAttachment title=附件 style="width:30px;height:30px" onclick="window.open('${attachmentBase}UploadAttachment.aspx')"><button id=MasterPage_btnCreateToolSaveForm>儲存</button><button id=MasterPage_btnCreateToolSendForm>送出</button></form><script>
 const inputs=${JSON.stringify(detailInputs)};document.querySelector('input').onblur=()=>document.querySelector('#company-name').textContent='京承能源股份有限公司';
 document.querySelector(inputs.add).onclick=e=>{e.preventDefault();const row=document.createElement('div');row.className='aw-grid-row';const n=document.querySelectorAll('.aw-grid-row').length;['description','currency','amount'].forEach((k,i)=>{const cell=document.createElement('span');cell.className='aw-grid-cell '+k;cell.id='GridUserControl1-cell-'+i+'-'+n;cell.textContent=document.querySelector(inputs[k]).value;row.append(cell);});document.querySelector('#details').append(row);document.querySelector('#MasterPage_MasterPageContent_odmfa002a018_txt').value=[...document.querySelectorAll('.amount')].reduce((s,c)=>s+Math.round(Number(c.textContent)*100),0)/100;};</script>`;
}
const server=http.createServer(async(req,res)=>{res.setHeader('content-type','text/html;charset=utf-8');if(req.url==='/auth'){let body='';for await(const c of req)body+=c;if(body!=='demo-reviewer:local-only'){res.statusCode=401;}else authenticated++;res.end();return;}
 if(req.url==='/test-upload'){let body='';for await(const c of req)body+=c;uploaded.push(JSON.parse(body));res.end();return;}
 if(req.method==='POST'){submitted++;res.end('unexpected save');return;}
 if(req.url.endsWith('/UploadAttachment.aspx')){res.end(`<input type=image id=btnOpenUpload style="width:30px;height:30px" onclick="window.open('${attachmentBase}UploadAttachmentPage.aspx');return false"><table id=DataGrid1><tr><th>序號</th><th>刪除</th><th>下載</th><th>檔案名稱</th><th>檔案大小</th><th>上傳者</th><th>上傳時機</th><th>修改日期</th></tr>${uploaded.map((r,i)=>`<tr><td>${i}</td><td></td><td><input type=image id=DataGrid1_ctl${i+2}_btnDownLoadFile></td><td>${r.name}</td><td>${r.size}</td><td>測試人員(demo-reviewer)</td><td>填表</td><td>2026/12/04</td></tr>`).join('')}</table>`);return;}
 if(req.url.endsWith('/UploadAttachmentPage.aspx')){res.end(`<form><input type=file multiple id=SelectFile><input type=submit id=btnUpload value=上傳檔案></form><script>document.querySelector('form').onsubmit=async e=>{e.preventDefault();const f=document.querySelector('#SelectFile').files[0];await fetch('/test-upload',{method:'POST',body:JSON.stringify({name:f.name,size:f.size})});window.opener.location.reload();window.close();};</script>`);return;}
 res.end(req.url==='/home'?'<a href="/efnet/src/FRM/ODMSS001/ODMSS001.aspx">付款申請單(ODMSS001)</a>':req.url.endsWith('.aspx')?formHtml():loginHtml);});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({channel:'msedge',headless:true});let fills=0;
const map=liveMappings.payment;
try{
 const context=await browser.newContext();
 const attemptDir=path.join(out,'worker',String(task.id));await fs.mkdir(attemptDir,{recursive:true});
 const result=await processTask(api,task,path.join(out,'worker-state'),async(f,recheck)=>{
  fills++;const opened=await loginAndOpen(context,{url:`http://127.0.0.1:${server.address().port}/`,type:'payment',username:'demo-reviewer',password:'local-only',timeoutMs:5000});
  const result=await fillApprovedTask({chromium,context,opened,fields:f,task,api,attemptDir,map,username:'demo-reviewer',recheck,wait:0});
  assert.equal(await opened.frame.locator('#vendor').inputValue(),'手動建檔地主');assert.equal(await opened.frame.locator(map.details.total).inputValue(),'25200');
  await opened.frame.locator('#MasterPage_btnCreateToolSaveForm').click();await opened.frame.locator('#MasterPage_btnCreateToolSendForm').click();assert.equal(submitted,0);
  await opened.page.screenshot({path:path.join(out,'ef-filled-local.png'),fullPage:true});return result;
 });
 await fs.writeFile(path.join(out,'worker-result.json'),JSON.stringify({result,authenticated,submitted,fills},null,2));
 assert.equal(result.state,'awaiting_manual_submit',JSON.stringify(result));assert.equal(authenticated,1);assert.equal(result.result.completion.attachments.count,3);assert.equal(submitted,0);
 const list=await fetch(api.base+`/api/v1/orgs/${handoff.orgId}/energy/ef-tasks`,{headers:{cookie:api.cookie}}).then(r=>r.json());assert.equal(list.items[0].state,'awaiting_manual_submit');
 assert.equal((await api.claim('second-local-worker')).task,null);assert.equal(fills,1);
 console.log('PASS actual rental task -> automatic mock login/open -> fields/details/3 attachments -> awaiting_manual_submit; no save/send, no second claim');
}finally{await browser.close();await new Promise(r=>server.close(r));}
