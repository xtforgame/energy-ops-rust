import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {createInterface} from 'node:readline/promises';
import {loginAndOpen} from './session.mjs';
import {readFields,dataOperations,locatePayee,locateVoucher,checkCompany,checkCounterparty} from './csv-fields.mjs';
const prefix='#MasterPage_MasterPageContent_';
export function operations(type){
 const base=type==='payment'?'odmfa002a':'odmfa012';
 const list=['003','004','005','006'].map((s,i)=>({label:['公司','申請日期','部門','申請人'][i],selector:prefix+base+s+'_txt',kind:'preserve'}));
 if(type==='invoice')return list.concat([
  {label:'開立發票',selector:prefix+'odmfa012007_ctrolRadio0',kind:'radio'},
  {label:'收款對象',selector:prefix+'odmfa012008_txt',value:'示範收款對象'},
  {label:'未稅金額',selector:prefix+'odmfa012010_txt',value:'100'},
  {label:'項目說明',selector:prefix+'odmfa012011_txt',value:'【示範勿送出】電費開立發票測試，100元非正式請款'},
  {label:'預計收款日',selector:prefix+'odmfa012012_txt',value:'2026/12/10'}
 ]);
 if(type!=='payment')throw Error('Unknown form type');
 return list.concat([
  ...[['費用種類','030',0],['合約選項','010',0],['付款對象類型','013',1],['付款方式','020',1],['付款條件','022',0],['憑證後補','027',0]].map(([label,s,i])=>({label,selector:prefix+base+s+'_ctrolRadio'+i,kind:'radio'})),
  {label:'申請摘要',semantic:true,value:'【示範勿送出】案場電表租費測試'},
  {label:'費用說明',semantic:true,value:'固定示範金額100元，非正式請款'},
  {label:'廠商名稱',semantic:true,value:'示範付款對象'},
  {label:'申請事由（明細輸入區）',selector:prefix+'odmfa002b007_txt',value:'【示範勿送出】電表租費'},
  {label:'幣別',selector:prefix+'odmfa002b006_ddl',kind:'select',value:'TWD'},
  {label:'明細金額',selector:prefix+'odmfa002b005_txt',value:'100'}
 ]);
}
export async function installPreviewGuard(frame){
 await frame.evaluate(()=>{
  if(window.__unifiedDemoGuard)return;window.__unifiedDemoGuard=true;
  document.addEventListener('submit',e=>{if(e.submitter?.id&&(e.submitter.id===window.__energyAllowedSubmit||e.submitter.id===window.__energyAuthorizedSend))return;e.preventDefault();e.stopImmediatePropagation();},true);
  document.addEventListener('click',e=>{
   const el=e.target.closest?.('button,input[type=submit],input[type=image],a');
   if(el&&el.id===window.__energyAuthorizedSend&&el.id==='MasterPage_btnCreateToolSendForm')return;
   if(el&&el.id===window.__energyAllowedSubmit&&!/SendForm|SaveForm|Refresh/.test(el.id))return;
   if(el&&(/btnCreateTool(SendForm|SaveForm|Refresh)|btnType25Add|Button9|Button7/.test(el.id)||/儲存|送出|傳送|確定新增|確定修改|刪除/.test(el.textContent||el.value||''))){e.preventDefault();e.stopImmediatePropagation();}
  },true);
 });
}
export function controlText(value,tag){return tag==='INPUT'?String(value).replace(/[\r\n]+/g,' '):value;}
export async function fillDemo(frame,type,wait=350,fields,{completeDetails=false}={}){
 dataOperations(type,fields);
 const code=type==='payment'?'ODMSS001':'ODMSS002',u=new URL(frame.url());
 if(!['ef.jv-holding.com','127.0.0.1','localhost'].includes(u.hostname)||!u.pathname.toLowerCase().endsWith('/'+code.toLowerCase()+'/'+code.toLowerCase()+'.aspx'))throw Error('Wrong form');
 await installPreviewGuard(frame);
 const report={type,mode:'csv_preview',saved:false,submitted:false,fields:[],pending:type==='payment'?['明細僅填入輸入區，未按確定新增；總額與伺服器明細尚未驗證','廠商查詢關聯、附件尚未驗證']:['收款對象查詢關聯、附件尚未驗證']};
 const ops=dataOperations(type,fields).filter(o=>!completeDetails||!['明細申請事由','幣別','明細金額','尚有其他明細，未新增到EF'].includes(o.label));
 for(const op of ops){
  if(op.kind==='missing'){report.fields.push({label:op.label,status:'missing_value'});continue;}
  if(op.label==='付款對象')await locatePayee(frame);
  if(op.label==='憑證內容')await locateVoucher(frame);
  const c=op.semantic?frame.getByLabel(op.label,{exact:true}):frame.locator(op.selector);
  const item={label:op.label,status:'pending'};
  try{
   if(await c.count()!==1||!await c.isVisible())throw Error('missing_or_ambiguous_control');
   if(op.kind==='preserve'){item.actual=await c.inputValue();item.status=item.actual?'preserved':'missing_value';}
   else{
    if(op.kind==='radio')await c.check({timeout:5000});
    else if(op.kind==='select')await c.selectOption({label:op.value},{timeout:5000});
    else {op.value=controlText(op.value,await c.evaluate(el=>el.tagName));await c.fill(op.value,{timeout:5000});await c.blur();}
    await new Promise(r=>setTimeout(r,wait));
    item.actual=op.kind==='radio'?await c.isChecked():op.kind==='select'?await c.locator('option:checked').innerText():await c.inputValue();
    item.status=item.actual===(op.kind==='radio'?true:op.value)?'matched_ui':'mismatch';
   }
  }catch(e){item.status='failed';item.reason=e.message==='missing_or_ambiguous_control'?e.message:e.name;}
  report.fields.push(item);
 }
 for(const [i,op] of ops.entries()){
  const item=report.fields[i];if(!['matched_ui','preserved'].includes(item.status))continue;
  try{
   const c=op.semantic?frame.getByLabel(op.label,{exact:true}):frame.locator(op.selector);
   const actual=op.kind==='radio'?await c.isChecked():op.kind==='select'?await c.locator('option:checked').innerText():await c.inputValue();
   if(actual!==item.actual){item.status='mismatch';item.actual=actual;}
  }catch{item.status='failed';}
 }
 report.fields.push(await checkCompany(frame,type,fields));
 if(await checkCounterparty(frame,type,fields).catch(()=>false)){
  report.pending=report.pending.map(s=>/^(廠商|收款對象)查詢關聯、附件尚未驗證$/.test(s)?'附件尚未驗證':s);
 }
 report.status=report.fields.every(x=>['matched_ui','preserved'].includes(x.status))?'ui_filled_business_unverified':'partial_fill';
 return report;
}
async function run(){
 const [type,collector,csvPath]=process.argv.slice(2);if(!['payment','invoice'].includes(type)||!collector||!csvPath)throw Error('請提供平台CSV檔案路徑');
 const fields=readFields(await fs.readFile(csvPath,'utf8'));dataOperations(type,fields);
 const {chromium}=await import(pathToFileURL(path.join(collector,'node_modules/playwright-core/index.mjs')));
 const out=path.join(path.dirname(fileURLToPath(import.meta.url)),'diagnostics-unified',new Date().toISOString().replace(/[:.]/g,'-'));
 await fs.mkdir(out,{recursive:true});
 const browser=await chromium.launch({channel:'msedge',headless:false});const context=await browser.newContext({viewport:null});context.setDefaultTimeout(7000);
 const rl=createInterface({input:process.stdin,output:process.stdout});
 const report={type,navigation:'pending',saved:false,submitted:false};
 context.on('page',p=>p.on('dialog',d=>d.dismiss()));
 try{
  const key=type==='payment'?'EF_PAYMENT':'EF_INVOICE';
  const result=await loginAndOpen(context,{type,username:process.env[key+'_USER'],password:process.env[key+'_PASSWORD']});
  report.navigation='automatic';Object.assign(report,await fillDemo(result.frame,type,350,fields));
  for(const f of report.fields)console.log(f.label+'：'+f.status);
  console.log('填寫結果：'+report.status+'；未儲存、未送出。');
  try{await result.page.screenshot({path:path.join(out,'filled.png'),fullPage:true});}catch{}
 }catch(e){report.status='failed';report.error=e.name;console.error('未完成：'+e.name+'；請保留畫面供檢查');process.exitCode=1;}
 finally{
  report.frames=context.pages().flatMap(p=>p.frames()).map(f=>{try{const u=new URL(f.url());return {name:f.name(),url:u.origin+u.pathname};}catch{return {name:f.name()};}});
  await fs.writeFile(path.join(out,'result.json'),JSON.stringify(report,null,2));
  console.log('診斷：'+path.join(out,'result.json'));
  await rl.question('請檢查畫面，不要儲存或送出；按Enter關閉：');rl.close();await browser.close();
 }
}
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url)await run();

// csv-input-v1
