const prefix='#MasterPage_MasterPageContent_odmfa012';
const definitions={companyCode:['003','公司代碼'],applicationDate:['004','申請日期'],department:['005','申請部門'],applicant:['006','申請人'],counterpartyName:['008','收款對象'],amount:['010','未稅金額'],summary:['011','項目說明'],expectedReceiptDate:['012','預計收款日'],counterpartyTaxId:['020','統一編號']};
export function validateDemo(data){
 if(data?.demo!==true||!data.fields||typeof data.fields!=='object'||Array.isArray(data.fields))throw Error('只接受demo=true的示範JSON');
 for(const [key,value] of Object.entries(data.fields))if(!Object.hasOwn(definitions,key)||typeof value!=='string')throw Error('示範JSON欄位或型別不符：'+key);
 if(!data.fields.summary?.includes('示範')||!data.fields.summary?.includes('勿送出'))throw Error('項目說明必須標示示範勿送出');
 if(!/^[0-9]+(?:\.[0-9]{1,2})?$/.test(data.fields.amount??''))throw Error('示範金額格式不符');
 for(const key of ['applicationDate','expectedReceiptDate'])if(data.fields[key]&&!/^[0-9]{4}\/[0-9]{2}\/[0-9]{2}$/.test(data.fields[key]))throw Error('日期需YYYY/MM/DD');
 return data;
}
export async function invoiceFrameReady(frame){
 try{
  const u=new URL(frame.url());
  if(!['ef.jv-holding.com','127.0.0.1','localhost','[::1]'].includes(u.hostname)||!['http:','https:'].includes(u.protocol))return false;
  if(!/\/ODMSS002\/ODMSS002\.aspx$/i.test(u.pathname))return false;
  return await frame.locator(prefix+'003_txt').isVisible();
 }catch{return false;}
}
export async function fillInvoiceDemo(frame,data,{settleMs=500,onProgress=()=>{}}={}){
 validateDemo(data);
 if(!await invoiceFrameReady(frame))throw Error('不是已確認的ODMSS002表單，未填寫');
 // Demo mode blocks known toolbar save/send actions and native form submission.
 // It does not bypass lookup controls or claim server-side business validation.
 const guard=()=>frame.evaluate(()=>{
  if(window.__energyDemoGuard)return;
  window.__energyDemoGuard=true;
  document.addEventListener('submit',e=>{e.preventDefault();e.stopImmediatePropagation();},true);
  document.addEventListener('click',e=>{
   if(e.target.closest?.('#MasterPage_btnCreateToolSendForm,#MasterPage_btnCreateToolSaveForm,#MasterPage_btnCreateToolRefresh')){
    e.preventDefault();e.stopImmediatePropagation();
   }
  },true);
 });
 await guard();
 const report={mode:'demo',formCode:'ODMSS002',status:'incomplete',fields:[],saved:false,submitted:false,attachments:'not_implemented',businessValidation:'not_verified'};
 const action=frame.locator(prefix+'007_ctrolRadio0');
 if(await action.count()!==1||!await action.isVisible())throw Error('找不到唯一的開立發票選項');
 await action.check({timeout:5000});
 for(const [key,[suffix,label]] of Object.entries(definitions)){
  if(!await invoiceFrameReady(frame))throw Error('填寫途中表單已變更，停止');
  await guard();
  const control=frame.locator(prefix+suffix+'_txt');
  const item={key,label,requested:data.fields[key]??null,status:'pending'};
  try{
   if(await control.count()!==1||!await control.isVisible())throw Error('missing_control');
   item.before=await control.inputValue({timeout:5000});
   if(!data.fields[key]){
    item.actual=item.before;
    item.status=key==='counterpartyTaxId'?'optional_preserved':item.before?'preserved':'missing_value';
   }else{
    if(!await control.isEditable())throw Error('readonly_or_disabled');
    const max=await control.getAttribute('maxlength');
    if(max!==null&&Number(max)>=0&&data.fields[key].length>Number(max))throw Error('exceeds_maxlength');
    await control.fill(data.fields[key],{timeout:5000});
    await control.blur({timeout:5000});
    await new Promise(r=>setTimeout(r,settleMs));
    item.actual=await control.inputValue({timeout:5000});
    item.status=item.actual===data.fields[key]?'matched_ui':'mismatch';
   }
  }catch(e){item.status='failed';item.reason=['missing_control','readonly_or_disabled','exceeds_maxlength'].includes(e.message)?e.message:e.name;}
  report.fields.push(item);onProgress(label+'：'+item.status);
 }
 await new Promise(r=>setTimeout(r,settleMs));
 // Recheck every value after all blur/change events; later controls may clear earlier ones.
 for(const item of report.fields){
  if(['failed','missing_value','mismatch'].includes(item.status))continue;
  try{
   const actual=await frame.locator(prefix+definitions[item.key][0]+'_txt').inputValue({timeout:5000});
   if(actual!==(item.requested||item.before)){item.status='mismatch';item.actual=actual;}
  }catch{item.status='failed';item.reason='final_readback_failed';}
 }
 report.invoiceActionChecked=await action.isChecked().catch(()=>false);
 report.status=report.invoiceActionChecked&&report.fields.every(x=>['matched_ui','preserved','optional_preserved'].includes(x.status))?'filled_pending_business_validation':'incomplete';
 return report;
}
