import fs from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {allowOperation} from './form-completion.mjs';
import {installPreviewGuard} from './unified-demo.mjs';
const base='/efnet/src/_Common/AppUtil/Attachment/';
export const liveMappings={payment:{details:{reader:'activewidgets',total:'#MasterPage_MasterPageContent_odmfa002a018_txt'},attachments:{reader:'ef-popup'}},invoice:{attachments:{reader:'ef-popup'}}};
const pause=()=>new Promise(r=>setTimeout(r,100));
async function findFrame(context,origin,suffix,timeout){
 const until=Date.now()+timeout;
 while(Date.now()<until){
  const found=context.pages().flatMap(p=>p.frames()).filter(f=>{try{const u=new URL(f.url());return u.origin===origin&&u.pathname===base+suffix;}catch{return false;}});
  if(found.length>1)throw Error('attachment_frame_ambiguous');
  if(found.length===1)return found[0];await pause();
 }throw Error('attachment_frame_missing:'+suffix);
}
async function exactClick(frame,selector){const l=frame.locator(selector);if(await l.count()!==1)throw Error('attachment_control_not_unique');await l.click();}
async function fileRows(frame){await frame.locator('#DataGrid1').waitFor({state:'visible',timeout:5000});return frame.locator('#DataGrid1 tr').evaluateAll(rr=>rr.slice(1).map(r=>{
 const cells=[...r.querySelectorAll(':scope > td')];return {name:cells[3]?.textContent.trim(),size:cells[4]?.textContent.trim(),owner:cells[5]?.textContent.trim(),stage:cells[6]?.textContent.trim(),download:!!r.querySelector('[id$="_btnDownLoadFile"]')};
}));}
export async function uploadEfAttachments(context,form,files,username,{beforeAction=async()=>{},timeout=15000}={}){
 if(!files.length)throw Error('source_attachments_missing');
 if(!username)throw Error('attachment_owner_required');
 if(new Set(files.map(f=>f.name)).size!==files.length)throw Error('duplicate_attachment_names_require_review');
 const origin=new URL(form.url()).origin;
 const code=new URL(form.url()).pathname.match(/\/(ODMSS00[12])\.aspx$/i)?.[1];
 if(!code)throw Error('unexpected_form');
 await beforeAction();await exactClick(form,'#MasterPage_btnCreateToolAttachment');
 let list=await findFrame(context,origin,'UploadAttachment.aspx',timeout);
 if((await fileRows(list)).length)throw Error('existing_attachments_require_review');
 for(let i=0;i<files.length;i++){
  const file=files[i];await beforeAction();
  const bytes=await fs.readFile(file.path);
  if(bytes.length!==file.size||createHash('sha256').update(bytes).digest('hex')!==file.hash.toLowerCase())throw Error('local_attachment_changed');
  await exactClick(list,'#btnOpenUpload');
  const inputFrame=await findFrame(context,origin,'UploadAttachmentPage.aspx',timeout);
  await installPreviewGuard(inputFrame);
  const input=inputFrame.locator('#SelectFile');
  if(await input.count()!==1||await input.getAttribute('type')!=='file')throw Error('file_picker_missing');
  await input.setInputFiles(file.path);
  await beforeAction();await allowOperation(inputFrame,'#btnUpload');
  let verified=false;const until=Date.now()+timeout;
  while(Date.now()<until){
   list=await findFrame(context,origin,'UploadAttachment.aspx',timeout);
   let rows;try{rows=await fileRows(list);}catch(e){if(/context was destroyed|Frame was detached/i.test(e.message)){await pause();continue;}throw e;}
   if(rows.length>i+1)throw Error('unexpected_attachment_count');
   if(rows.length===i+1){
    for(const f of files.slice(0,i+1)){
     const hits=rows.filter(r=>r.name===f.name);
     if(hits.length!==1)throw Error('attachment_name_mismatch');const r=hits[0];
     if(Number(r.size?.replaceAll(',',''))!==f.size)throw Error('attachment_size_mismatch');
     if(!r.owner?.endsWith('('+username+')'))throw Error('attachment_owner_mismatch');
     if(r.stage!=='填表'||!r.download)throw Error('attachment_not_ready');
    }verified=true;break;
   }await pause();
  }
  if(!verified)throw Error('attachment_ambiguous_do_not_retry');
 }
 // EF_CLOSE_ATTACHMENT_V1
 if(list.page()===form.page()){
  await beforeAction();
  const close=list.locator('input#btnClose[type=button]');
  if(await close.count()!==1)throw Error('attachment_close_not_unique');
  await close.click({timeout:5000});
  await form.locator('#MasterPage_btnCreateToolSendForm').click({trial:true,timeout:5000}).catch(()=>{throw Error('form_still_blocked_after_attachment_close')});
 }
 return {status:'verified',count:files.length,form:code,owner:username};
}
// On failure gather only relevant visible grid structure and numeric totals, not credentials or hidden fields.
export async function completionDiagnostic(frame){return frame.evaluate(()=>{
 const root=document.querySelector('#GridUserControl1');
 const grid=root?[root,...root.querySelectorAll('[id],.aw-grid-row,.aw-grid-cell,.aw-grid-header')].slice(0,600).map(e=>({tag:e.tagName,id:e.id,class:e.className,text:(e.textContent||'').trim().slice(0,250)})):[];
 const total=document.querySelector('#MasterPage_MasterPageContent_odmfa002a018_txt');
 return {grid,total:total?.value,truncated:grid.length===600};
 });}
