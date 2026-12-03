import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createInterface} from 'node:readline/promises';
import {loginAndOpen} from './session.mjs';
import {fillInvoiceDemo,validateDemo,invoiceFrameReady} from './invoice-demo-fill.mjs';
const [collector,dataPath,outputPath]=process.argv.slice(2);
if(!collector||!dataPath||!outputPath)throw Error('缺少執行環境、JSON或輸出位置');
const data=validateDemo(JSON.parse((await fs.readFile(dataPath,'utf8')).replace(/^\ufeff/,'')));
const out=path.resolve(outputPath,new Date().toISOString().replace(/[:.]/g,'-'));
await fs.mkdir(out,{recursive:true});
const {chromium}=await import(pathToFileURL(path.join(collector,'node_modules/playwright-core/index.mjs')));
const browser=await chromium.launch({channel:'msedge',headless:false});
const context=await browser.newContext({viewport:null});context.setDefaultTimeout(7000);
const rl=createInterface({input:process.stdin,output:process.stdout});
const events=[];let report={mode:'demo',navigation:'pending',saved:false,submitted:false};
context.on('page',p=>p.on('dialog',async d=>{events.push({event:'dialog',type:d.type(),message:d.message()});await d.dismiss();}));
async function diagnostic(){
 const frames=[];
 for(const p of context.pages())for(const f of p.frames()){
  let location='';try{const u=new URL(f.url());location=u.origin+u.pathname;}catch{}
  frames.push({name:f.name(),location,invoiceReady:await invoiceFrameReady(f)});
 }
 await fs.writeFile(path.join(out,'result.json'),JSON.stringify({...report,frames,events},null,2));
}
try{
 let selected;
 try{
  const r=await loginAndOpen(context,{type:'invoice',username:process.env.EF_INVOICE_USER,password:process.env.EF_INVOICE_PASSWORD});
  selected=r.frame;report.navigation='automatic';
 }catch(e){
  report.navigation='failed';report.navigationError=e.name;
  await diagnostic();
  console.log('自動開表未通過。診斷：'+path.join(out,'result.json'));
  console.log('可先手動開啟ODMSS002測填寫；此輪會標記人工協助，不算自動導航成功。');
  const answer=await rl.question('手動開表後輸入 F 再按Enter填示範；直接Enter結束：');
  if(answer.trim().toUpperCase()==='F'){
   const matches=[];for(const p of context.pages())for(const f of p.frames())if(await invoiceFrameReady(f))matches.push(f);
   if(matches.length!==1)throw Error('找不到唯一的ODMSS002表單，未填資料');
   selected=matches[0];report.navigation='manual_assisted';
  }
 }
 if(selected){
  console.log('開始填入固定示範資料，禁止儲存或送出。');
  const filled=await fillInvoiceDemo(selected,data,{onProgress:message=>console.log(message)});
  report={...report,...filled};
  console.log('填寫結果：'+report.status+'（只確認畫面值，不代表EF業務驗證通過）');
  try{await selected.page().screenshot({path:path.join(out,'filled.png'),fullPage:true,timeout:10000});}catch{report.screenshot='failed';}
 }
 await diagnostic();
 console.log('結果保留在：'+out);
 await rl.question('請保留畫面檢查；完成後按Enter關閉，不儲存、不送出：');
}catch(e){
 report.error=e.name;report.status='failed';await diagnostic().catch(()=>{});
 console.error('本輪未完成。請查看result.json，不要重複送件。');
 await rl.question('按Enter關閉：');process.exitCode=1;
}finally{rl.close();await context.close();await browser.close();}
