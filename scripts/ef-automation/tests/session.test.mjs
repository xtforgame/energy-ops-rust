import test from 'node:test';import assert from 'node:assert/strict';import http from 'node:http';
import {chromium} from '../../../../ef-field-collector/node_modules/playwright-core/index.mjs';
import {loginAndOpen,LOGIN} from '../session.mjs';
const html=String.raw`<html><body><script>
const paths=${JSON.stringify({user:'/html/body/form/table/tbody/tr[2]/td/table/tbody/tr[5]/td[2]/table/tbody/tr[4]/td[3]/input',pass:'/html/body/form/table/tbody/tr[2]/td/table/tbody/tr[5]/td[2]/table/tbody/tr[5]/td[3]/input[1]',login:'/html/body/form/table/tbody/tr[2]/td/table/tbody/tr[5]/td[2]/table/tbody/tr[14]/td/table/tbody/tr[2]/td[1]/input'})};
function make(p){let el=document.documentElement;for(const s of p.split('/').slice(2)){let m=s.match(/(\w+)(?:\[(\d+)\])?/),n=+(m[2]||1),kids=[...el.children].filter(x=>x.tagName.toLowerCase()===m[1]);while(kids.length<n){const c=document.createElement(m[1]);el.appendChild(c);kids.push(c);}el=kids[n-1];}return el;}
make(paths.user).type='text';make(paths.pass).type='password';const b=make(paths.login);b.type='button';b.onclick=()=>{const u=make(paths.user).value,p=make(paths.pass).value;fetch('/auth',{method:'POST',body:u+':'+p}).then(r=>{if(r.ok)location='/home';});};
</script></body></html>`;
test('two accounts isolated; provided XPath login, menu opens correct form; bad login stops',async()=>{
 const seen=[],cookies=[];const server=http.createServer(async(req,res)=>{if(req.url==='/auth'){let b='';for await(const c of req)b+=c;seen.push(b);cookies.push(req.headers.cookie??'');res.setHeader('Set-Cookie','account='+b.split(':')[0]+'; Path=/');res.statusCode=b.endsWith(':good')?200:401;res.end();return;}res.setHeader('content-type','text/html;charset=utf-8');if(req.url==='/home')res.end('<a href="/efnet/src/FRM/ODMSS001/ODMSS001.aspx">付款申請單(ODMSS001)</a><a href="/efnet/src/FRM/ODMSS002/ODMSS002.aspx">開立發票申請單(ODMSS002)</a>');else if(req.url.includes('.aspx'))res.end('<input id="MasterPage_MasterPageContent_'+(req.url.includes('002.aspx')?'odmfa012003':'odmfa002a003')+'_txt"><button>傳送</button>');else res.end(html);});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({channel:'msedge',headless:true});
 try{for(const type of ['payment','invoice']){const context=await browser.newContext();try{const result=await loginAndOpen(context,{url:`http://127.0.0.1:${server.address().port}/`,type,username:type,password:'good',timeoutMs:4000});assert.ok(result.frame.url().includes(type==='payment'?'ODMSS001':'ODMSS002'));}finally{await context.close();}}
 const c=await browser.newContext();await assert.rejects(loginAndOpen(c,{url:`http://127.0.0.1:${server.address().port}/`,type:'payment',username:'bad',password:'wrong',timeoutMs:800}),/登入/);await c.close();assert.deepEqual(seen,['payment:good','invoice:good','bad:wrong']);assert.deepEqual(cookies,['','','']);
 }finally{await browser.close();await new Promise(r=>server.close(r));}
});

test('collapsed EF menu expands before invoice click; missing target frame is not success',async()=>{
 const actions=[];
 const server=http.createServer(async(req,res)=>{
  if(req.url==='/auth'){res.end();return;}
  if(req.url.startsWith('/action/')){actions.push(req.url);res.end();return;}
  res.setHeader('content-type','text/html;charset=utf-8');
  if(req.url==='/home')res.end('<iframe src="/efnet/src/_Common/AppUtil/FrameSet/tree.aspx"></iframe>');
  else if(req.url.endsWith('/tree.aspx'))res.end(`<a id="RESTreet0">電子表單模組</a>
   <a id="RESTreet3">電子表單清單</a><a id="RESTreen3" href="#" onclick="document.getElementById('folder').hidden=false;fetch('/action/list');return false">+</a>
   <div id="folder" hidden><a id="RESTreet6">電費單自動化表單</a><a id="RESTreen6" href="#" onclick="document.getElementById('forms').hidden=false;fetch('/action/folder');return false">+</a>
   <div id="forms" hidden><a id="RESTreet8" href="/opened" onclick="fetch('/action/invoice')">(電費單自動化)開立(作廢)發票申請單(ODMSS002)</a></div></div>`);
  else if(req.url==='/opened')res.end('Clicked but actual EF form has not loaded');
  else res.end(html);
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try{
  const context=await browser.newContext();
  await assert.rejects(loginAndOpen(context,{url:`http://127.0.0.1:${server.address().port}/`,type:'invoice',username:'invoice',password:'good',timeoutMs:3500}),/表單未成功開啟/);
  assert.deepEqual(actions,['/action/list','/action/folder','/action/invoice']);
  await context.close();
 }finally{await browser.close();await new Promise(r=>server.close(r));}
});
