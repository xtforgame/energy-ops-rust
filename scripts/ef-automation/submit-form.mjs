import fs from 'node:fs/promises';import path from 'node:path';
const SEND='MasterPage_btnCreateToolSendForm';
const success=/^(?:表單)?(?:已)?(?:傳送|送出)成功[！!。.]?(?:\s|$)/;
export function completeFill(r){return r?.status==='ui_filled_business_unverified'&&r.completion?.verified===true&&Array.isArray(r.pending)&&!r.pending.length&&r.fields?.length>0&&r.fields.every(f=>['matched_ui','preserved'].includes(f.status));}
// Only this verified form's observed SendForm control is enabled. Save/delete remain guarded.
export async function submitApprovedForm({opened,policy,result,attemptDir,timeoutMs=30000}){
 if(!completeFill(result))throw Error('fill_not_verified');
 const frame=opened.frame,page=frame.page(),url=new URL(frame.url());
 if(!['ef.jv-holding.com','localhost','127.0.0.1'].includes(url.hostname)||!/^\/efnet\/src\/frm\/ODMSS00[12]\/ODMSS00[12]\.aspx$/i.test(url.pathname))throw Error('wrong_submission_form');
 const control=frame.locator('#'+SEND);if(await control.count()!==1||!await control.isVisible()||!await control.isEnabled())throw Error('submission_control_unavailable');
 const before=await frame.locator('body').innerText();let message=null;let unexpectedDialog=null;
 policy.submission={page,handle:async d=>{const text=d.message().trim();if(d.type()==='alert'&&success.test(text)){message=text;await d.accept();}else if(d.type()==='confirm'&&/^(?:確定|是否確定|您確定).{0,16}(?:傳送|送出).{0,16}[?？]$/.test(text)){await d.accept();}else{unexpectedDialog=text;await d.dismiss();}}};
 await frame.evaluate(id=>{window.__energyAuthorizedSend=id;},SEND);
 let clicked=false;
 try{
  // Marked before action: a timeout is never grounds to click a second time.
  clicked=true;await control.click({timeout:timeoutMs});const until=Date.now()+timeoutMs;
  while(Date.now()<until){
   if(unexpectedDialog)break;
   const text=await frame.locator('body').innerText({timeout:1000}).catch(()=>'');
   if(!message&&text!==before){const line=text.split(/\r?\n/).map(x=>x.trim()).find(x=>success.test(x)&&!before.includes(x));if(line)message=line;}
   if(message){const receipt=message.match(/(?:單號|流程編號|表單編號)\s*[:：]\s*([A-Za-z0-9-]+)/)?.[1]||null;return {status:'confirmed',message,receipt,observedAt:new Date().toISOString(),source:'EF explicit success message'};}
   await new Promise(r=>setTimeout(r,150));
  }
  return {status:'unknown',reason:unexpectedDialog?'unrecognized_EF_dialog':'no_explicit_success_response',dialog:unexpectedDialog,attempted:clicked,observedAt:new Date().toISOString()};
 }catch(e){return {status:'unknown',reason:e.message,attempted:clicked,observedAt:new Date().toISOString()};}
 finally{policy.submission=null;await frame.evaluate(()=>delete window.__energyAuthorizedSend).catch(()=>{});if(attemptDir){await fs.mkdir(attemptDir,{recursive:true});await page.screenshot({path:path.join(attemptDir,'after-submit.png'),fullPage:true}).catch(()=>{});}}
}
