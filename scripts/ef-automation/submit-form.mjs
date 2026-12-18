import fs from 'node:fs/promises';import path from 'node:path';
const SEND='MasterPage_btnCreateToolSendForm';
const success=/^(?:表單)?(?:已)?(?:傳送|送出)成功[！!。.]?(?:\s|$)/;
export function completeFill(r){return r?.status==='ui_filled_business_unverified'&&r.completion?.verified===true&&Array.isArray(r.pending)&&!r.pending.length&&r.fields?.length>0&&r.fields.every(f=>['matched_ui','preserved'].includes(f.status));}

// An EF workflow diagram is a receipt only when it belongs to this new form.
const compact=s=>String(s??'').normalize('NFKC').replace(/\s+/g,'');
function workflowReceipts(text,code){
 const s=compact(text);
 if(!/第1關(?:\(關號\d+\))?/.test(s)||!/(未簽核|待簽核|簽核中|已簽核)/.test(s)||!/(支號|流程角色|關號)/.test(s))return [];
 const label=code==='ODMSS002'?'發票申請單':'付款申請單';
 return [...s.matchAll(/單據[:：]?(ODMSS00[12])([^:]{0,95}?)\((\d{12})\)/gi)]
   .filter(m=>m[1].toUpperCase()===code&&m[2].includes(label)).map(m=>m[3]);
}
async function visibleFrames(page,origin){
 return (await Promise.all(page.frames().map(async f=>{
   try{
    if(await f.evaluate(()=>window.origin)!==origin)return;
    if(f.parentFrame()){const el=await f.frameElement();try{if(!await el.isVisible())return;}finally{await el.dispose();}}
    return {frame:f,url:f.url(),...await f.evaluate(()=>({
     text:document.body?.innerText??'',
     values:[...document.querySelectorAll('input:not([type=hidden]):not([type=password]),textarea')].filter(x=>x.getClientRects().length).map(x=>x.value),
     create:!!document.querySelector('#MasterPage_btnCreateToolSendForm')?.getClientRects().length
    }))};
   }catch{return;}
 }))).filter(Boolean);
}
function formalReceipt(row,code,result){
 const text=compact(row.text);
 if(row.create||!text.includes('單別:'+code)||!text.includes(code==='ODMSS002'?'發票申請單':'付款申請單'))return;
 const match=text.match(/單號:(\d{12})(?!\d)/);
 if(!match)return;
 const fields=result.fields;
 const values=row.values.map(compact);
 for(const label of ['公司代碼','申請人',code==='ODMSS002'?'項目說明':'申請摘要']){
   const value=compact(fields.find(x=>x.label===label)?.actual);
   if(!value||!values.includes(value))return;
 }
 return match[1];
}
// Only this verified form's observed SendForm control is enabled. Save/delete remain guarded.
export async function submitApprovedForm({opened,policy,result,attemptDir,timeoutMs=30000}){
 if(!completeFill(result))throw Error('fill_not_verified');
 const frame=opened.frame,page=frame.page(),url=new URL(frame.url());
 if(!['ef.jv-holding.com','localhost','127.0.0.1'].includes(url.hostname)||!/^\/efnet\/src\/frm\/ODMSS00[12]\/ODMSS00[12]\.aspx$/i.test(url.pathname))throw Error('wrong_submission_form');
 const code=url.pathname.split('/').at(-2).toUpperCase();
 if(!url.pathname.toUpperCase().endsWith('/'+code+'.ASPX')||(result.completion.attachments?.form&&result.completion.attachments.form!==code))throw Error('submission_form_mismatch');
 const initial=await visibleFrames(page,url.origin);
 const existing=new Set(initial.flatMap(r=>compact(r.text).match(/\d{12}/g)||[]));
 if(!initial.some(r=>r.frame===frame))throw Error('submission_frame_not_visible');
 const control=frame.locator('#'+SEND);if(await control.count()!==1||!await control.isVisible()||!await control.isEnabled())throw Error('submission_control_unavailable');
 const before=await frame.locator('body').innerText();let message=null;let unexpectedDialog=null;
 policy.submission={page,handle:async d=>{const text=d.message().trim();if(d.type()==='alert'&&success.test(text)){message=text;await d.accept();}else if(d.type()==='confirm'&&/^(?:確定|是否確定|您確定).{0,16}(?:傳送|送出).{0,16}[?？]$/.test(text)){await d.accept();}else{unexpectedDialog=text;await d.dismiss();}}};
 await frame.evaluate(id=>{window.__energyAuthorizedSend=id;},SEND);
 const popups=new Set(),onPopup=p=>popups.add(p);
 page.on('popup',onPopup);
 let clicked=false;
 try{
  // Marked before action: a timeout is never grounds to click a second time.
  clicked=true;await control.click({timeout:timeoutMs});const until=Date.now()+timeoutMs;
  while(Date.now()<until){
   if(unexpectedDialog)break;
   const candidates=new Set();
   const rows=(await Promise.all([page,...popups].filter(p=>!p.isClosed()).map(p=>visibleFrames(p,url.origin)))).flat();
   for(const row of rows){
    const previous=initial.find(x=>x.frame===row.frame);
    if(row.frame!==frame&&previous&&previous.url===row.url&&!(row.frame===page.mainFrame()&&frame.isDetached()))continue;
    if(!message&&row.text!==before)message=row.text.split(/\r?\n/).map(x=>x.trim()).find(x=>success.test(x)&&!before.includes(x));
    for(const id of workflowReceipts(row.text,code))candidates.add(id);
    const formal=formalReceipt(row,code,result);
    if(formal)candidates.add(formal);
   }
   if(message&&/ODMSS00[12]/i.test(message)&&!message.toUpperCase().includes(code))return {status:'unknown',reason:'wrong_receipt_form',attempted:true,observedAt:new Date().toISOString()};
   for(const m of compact(message).matchAll(/(?:表單編號|單號):(\d{12})(?!\d)/g))candidates.add(m[1]);
   if(unexpectedDialog)break;
   if(candidates.size>1||[...candidates].some(id=>existing.has(id)))return {status:'unknown',reason:'ambiguous_or_existing_receipt',attempted:true,observedAt:new Date().toISOString()};
   if(candidates.size===1){
    const [receipt]=candidates;
    return {status:'confirmed',form:code,message:message||code+' 已送出，單號 '+receipt,receipt,observedAt:new Date().toISOString(),source:'EF receipt'};
   }
   await new Promise(r=>setTimeout(r,150));
  }
  if(message&&!unexpectedDialog)return {status:'unknown',attempted:true,reason:'missing_form_number',form:code,message,receipt:null,observedAt:new Date().toISOString(),source:'EF explicit success message'};
  return {status:'unknown',reason:unexpectedDialog?'unrecognized_EF_dialog':'no_explicit_success_response',dialog:unexpectedDialog,attempted:clicked,observedAt:new Date().toISOString()};
 }catch(e){return {status:'unknown',reason:e.message,attempted:clicked,observedAt:new Date().toISOString()};}
 finally{page.off('popup',onPopup);policy.submission=null;await frame.evaluate(()=>delete window.__energyAuthorizedSend).catch(()=>{});if(attemptDir){await fs.mkdir(attemptDir,{recursive:true});await page.screenshot({path:path.join(attemptDir,'after-submit.png'),fullPage:true}).catch(()=>{});}}
}
