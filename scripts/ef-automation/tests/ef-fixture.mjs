import http from 'node:http';import {dataOperations} from '../csv-fields.mjs';import {detailInputs} from '../form-completion.mjs';import {LOGIN} from '../session.mjs';
export const mapping={details:{rows:'#details tbody tr',columns:{description:'.description',currency:'.currency',amount:'.amount'},total:'#total'},attachments:{input:'#upload',rows:'#files tbody tr',columns:{name:'.name',status:'.status'},successText:'上傳完成'}};
const esc=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');
export async function startEfFixture(){let current,behavior='success';const events=[];
 const server=http.createServer(async(req,res)=>{
  res.setHeader('Content-Type','text/html;charset=utf-8');
  if(req.url==='/auth'){let b='';for await(const c of req)b+=c;events.push({event:'login',account:b.split(':')[0],cookie:req.headers.cookie||''});res.end();return;}
  if(req.url==='/send'){events.push({event:'send',amount:current.amount,type:current.applicationType});res.end('ok');return;}
  if(req.url==='/home'){res.end('<a href="/efnet/src/FRM/ODMSS001/ODMSS001.aspx">付款(ODMSS001)</a><a href="/efnet/src/FRM/ODMSS002/ODMSS002.aspx">開票(ODMSS002)</a>');return;}
  if(!req.url.includes('.aspx')){res.end(`<html><body><script>const paths=${JSON.stringify(Object.fromEntries(Object.entries(LOGIN).map(([k,v])=>[k,v.replace('xpath=','')])))};function make(p){let el=document.documentElement;for(const s of p.split('/').slice(2)){let m=s.match(/(\\w+)(?:\\[(\\d+)\\])?/),n=+(m[2]||1),kids=[...el.children].filter(x=>x.tagName.toLowerCase()===m[1]);while(kids.length<n){const c=document.createElement(m[1]);el.appendChild(c);kids.push(c);}el=kids[n-1];}return el;}make(paths.user).type='text';make(paths.pass).type='password';const b=make(paths.button);b.type='button';b.onclick=()=>fetch('/auth',{method:'POST',body:make(paths.user).value+':'+make(paths.pass).value}).then(()=>location='/home');</script></body></html>`);return;}
  const type=current.applicationType;let html='<h1>本地模擬EF，非客戶網站</h1><table>';
  for(const [i,o] of dataOperations(type,current).entries()){
   if(['付款對象','憑證內容','明細申請事由','幣別','明細金額','尚有其他明細，未新增到EF'].includes(o.label))continue;
   const id=o.selector?.slice(1)||'semantic'+i;
   if(o.label==='廠商'||o.selector?.endsWith('027_ctrolRadio1')){html+=`<tr><td>${esc(o.label)}<input type="radio" id="${id}"><input type="text"></td></tr>`;continue;}
   html+=`<tr><td>${esc(o.label)}${o.semantic?`<label for="${id}">${esc(o.label)}</label>`:''}${o.kind==='select'?`<select id="${id}"><option>TWD</option></select>`:`<input id="${id}" type="${o.kind==='radio'?'radio':'text'}" value="${o.kind==='preserve'?'default':''}">`}${o.label==='公司代碼'?`<span>${esc(current.companyName)}</span>`:''}</td></tr>`;
  }
  html+='</table>';
  if(type==='payment')html+=`<input id="${detailInputs.description.slice(1)}"><select id="${detailInputs.currency.slice(1)}"><option>TWD</option></select><input id="${detailInputs.amount.slice(1)}"><button id="${detailInputs.add.slice(1)}">確定新增</button><table id="details"><tbody></tbody></table><input id="total" value="0">`;
  html+='<input type="file" id="upload" hidden><table id="files"><tbody></tbody></table><button id="MasterPage_btnCreateToolSendForm">傳送</button><button id="MasterPage_btnCreateToolSaveForm">儲存</button>';
  html+=`<script>const inputs=${JSON.stringify(detailInputs)};if(document.querySelector(inputs.add))document.querySelector(inputs.add).onclick=e=>{e.preventDefault();const tr=document.createElement('tr');for(const k of ['description','currency','amount']){const td=document.createElement('td');td.className=k;td.textContent=document.querySelector(inputs[k]).value;tr.append(td);}document.querySelector('#details tbody').append(tr);document.querySelector('#total').value=[...document.querySelectorAll('.amount')].reduce((s,c)=>s+Math.round(Number(c.textContent)*100),0)/100;};document.querySelector('#upload').onchange=e=>{const row=document.createElement('tr');const n=document.createElement('td');n.className='name';n.textContent=e.target.files[0].name;const s=document.createElement('td');s.className='status';s.textContent='上傳完成';row.append(n,s);document.querySelector('#files tbody').append(row);};document.querySelector('#MasterPage_btnCreateToolSendForm').onclick=()=>{if(confirm('確定要傳送表單嗎？'))fetch('/send',{method:'POST'}).then(()=>{${behavior==='success'?"alert('表單傳送成功 單號：202612180123');":"document.body.dataset.result='lost';"}});};</script>`;
  res.end(html);
 });await new Promise(r=>server.listen(0,'127.0.0.1',r));return {url:'http://127.0.0.1:'+server.address().port+'/',events,set:(fields,mode='success')=>{current=fields;behavior=mode;},close:()=>new Promise(r=>server.close(r))};
}
