import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
const P='#MasterPage_MasterPageContent_';
export const detailInputs={description:P+'odmfa002b007_txt',currency:P+'odmfa002b006_ddl',amount:P+'odmfa002b005_txt',add:P+'GridUserControl1_btnType25Add'};
export function cents(v){const s=String(v).trim().replaceAll(',','');if(!/^\d+(?:\.\d{1,2})?$/.test(s))throw Error('invalid_amount');const [a,b='']=s.split('.');return BigInt(a)*100n+BigInt(b.padEnd(2,'0'));}
export function validateLines(lines,expected){
 if(!Array.isArray(lines)||!lines.length)throw Error('missing_line_items');
 for(const l of lines)if(!l.description?.trim()||!l.currency?.trim())throw Error('missing_line_fields');
 const currency=lines[0].currency;
 if(lines.some(l=>l.currency!==currency))throw Error('mixed_currency_requires_mapping');
 const sum=lines.reduce((n,l)=>n+cents(l.amount),0n);
 if(sum!==cents(expected))throw Error('line_total_mismatch');return sum;
}
async function unique(frame,s){if(!s)throw Error('remote_locator_missing');const l=frame.locator(s);if(await l.count()!==1)throw Error('control_not_unique:'+s);return l;}
async function value(l){return l.evaluate(e=>'value' in e?e.value:e.textContent);}
async function rows(frame,m){
 if(m.reader==='activewidgets')return readActiveGrid(frame);
 return frame.locator(m.rows).evaluateAll((elements,c)=>elements.map(e=>({description:e.querySelector(c.description)?.textContent?.trim(),currency:e.querySelector(c.currency)?.textContent?.trim(),amount:e.querySelector(c.amount)?.textContent?.trim()})),m.columns);
}
// Infer columns from visible headings, never assume a numeric column order.
export async function readActiveGrid(frame){
 const result=await frame.locator('#GridUserControl1').evaluate(root=>{
  const text=e=>(e?.textContent||'').replace(/\s+/g,' ').trim();
  const headers=[...root.querySelectorAll('.aw-grid-header')];
  const col=e=>e.id.match(/(?:header|cell)-(\d+)(?:-|$)/)?.[1];
  const labels={description:['申請事由'],currency:['幣別'],amount:['金額']};const indices={};
  for(const [key,names] of Object.entries(labels)){
   const hits=headers.filter(e=>names.includes(text(e.querySelector('.aw-item-text')||e)));
   if(hits.length!==1||col(hits[0])===undefined)return {error:'grid_header_locator_required'};
   indices[key]=col(hits[0]);
  }
  // ActiveWidgets keeps an empty sizing row even when there are no records.
 const all=[...root.querySelectorAll('.aw-grid-row')].filter(r=>!(
  r.id==='GridUserControl1-box-sample' && r.classList.contains('aw-row-sample') &&
  !r.querySelector('.aw-grid-cell,[id*="-cell-"]') && !text(r)
 ));
  const rr=all.filter(e=>e.getBoundingClientRect().height>0);
  if(rr.length!==all.length)return {error:'grid_hidden_rows_require_review'};
  const rows=rr.map(r=>Object.fromEntries(Object.entries(indices).map(([k,index])=>{
   const cells=[...r.querySelectorAll('.aw-grid-cell')].filter(c=>col(c)===index);
   return [k,cells.length===1?text(cells[0].querySelector('.aw-item-text')||cells[0]):null];
  })));
  if(rows.some(r=>Object.values(r).some(v=>v===null)))return {error:'grid_cell_locator_required'};
  return {rows};
 }).catch(()=>({error:'grid_not_available'}));
 if(result.error)throw Error(result.error);return result.rows;
}
function same(a,b){return a.description===b.description&&a.currency===b.currency&&cents(a.amount)===cents(b.amount);}
async function waitFor(fn,ms){const deadline=Date.now()+ms;while(Date.now()<deadline){if(await fn())return;await new Promise(r=>setTimeout(r,75));}throw Error('ambiguous_result_do_not_retry');}
// One operation-specific allow-list. Save/send are never authorized.
export async function allowOperation(frame,selector){
 const l=await unique(frame,selector);
 const id=await l.getAttribute('id');
 if(!id||/SendForm|SaveForm|Refresh/i.test(id))throw Error('forbidden_operation');
 const text=await l.evaluate(e=>e.value||e.textContent||e.title||'');
 if(!/^(確定新增|上傳|上傳檔案|開始上傳|Upload)$/i.test(text.trim()))throw Error('unverified_operation_label');
 await frame.evaluate(id=>{window.__energyAllowedSubmit=id;},id);
 try{await l.click({timeout:5000});}finally{await frame.evaluate(()=>{window.__energyAllowedSubmit=null;}).catch(()=>{});}
}
export async function addDetails(frame,lines,expected,map,{beforeAction=async()=>{},timeout=10000}={}){
 const total=validateLines(lines,expected);
 if(!map?.total||(!map.reader&&(!map.rows||!map.columns)))throw Error('detail_rows_and_total_locator_required');
 const initial=await rows(frame,map);
 // Existing rows must be a verified prefix. Never clear or append blindly.
 if(initial.length>lines.length||initial.some((r,i)=>!same(r,lines[i])))throw Error('existing_rows_conflict');
 for(let i=initial.length;i<lines.length;i++){
  await beforeAction();
  await (await unique(frame,detailInputs.description)).fill(lines[i].description);
  await (await unique(frame,detailInputs.currency)).selectOption({label:lines[i].currency});
  await (await unique(frame,detailInputs.amount)).fill(String(lines[i].amount));
  // Native EF postbacks may add a row even when the response is lost. Click only once.
  await allowOperation(frame,detailInputs.add);
  await waitFor(async()=>{
   const now=await rows(frame,map);
   if(now.length>i+1)throw Error('unexpected_extra_rows');
   if(now.length===i+1){if(now.some((r,j)=>!same(r,lines[j])))throw Error('added_row_mismatch');return true;}return false;
  },timeout);
 }
 await waitFor(async()=>{const actual=await value(await unique(frame,map.total));return actual?.trim()&&cents(actual)===total;},timeout).catch(()=>{throw Error('ef_total_mismatch');});
 return {status:'verified',rows:lines.length,total:String(expected),currency:lines[0].currency};
}
export async function downloadAttachments(api,refs,dir){
 await fs.mkdir(dir,{recursive:true});const files=[];const seen=new Map();
 for(const a of refs){
  if(!Number.isSafeInteger(a.id)||a.id<1||!/^([a-f0-9]{64})$/i.test(a.hash||'')||!a.originalFilename)throw Error('attachment_metadata_missing');
  if(seen.has(a.id)){if(seen.get(a.id)!==a.hash)throw Error('attachment_version_conflict');continue;}seen.set(a.id,a.hash);
  const bytes=await api.download(a.id);if(!bytes.length||createHash('sha256').update(bytes).digest('hex').toLowerCase()!==a.hash.toLowerCase())throw Error('attachment_hash_mismatch');
  const folder=path.join(dir,String(a.id));await fs.mkdir(folder,{recursive:true});
  const name=path.basename(a.originalFilename.replaceAll('\\','/')).replace(/[<>:"/\\|?*\x00-\x1f]/g,'_');
  if(!name||name==='.'||name==='..'||/[. ]$/.test(name)||/^(CON|PRN|AUX|NUL|COM\d|LPT\d)(\.|$)/i.test(name))throw Error('invalid_attachment_name');
  const file=path.join(folder,name);await fs.writeFile(file,bytes);files.push({id:a.id,path:file,name,hash:a.hash,size:bytes.length});
 }return files;
}
async function uploaded(frame,m){return frame.locator(m.rows).evaluateAll((els,c)=>els.map(e=>({name:e.querySelector(c.name)?.textContent?.trim(),status:e.querySelector(c.status)?.textContent?.trim()})),m.columns);}
export async function uploadAttachments(frame,files,map,{beforeAction=async()=>{},timeout=15000}={}){
 if(!files.length)return {status:'no_files',count:0};
 if(!map?.input||!map?.rows||!map?.columns||!map?.successText)throw Error('attachment_locator_required');
 const input=await unique(frame,map.input);
 if(await input.getAttribute('type')!=='file')throw Error('not_file_input');
 const existing=await uploaded(frame,map);
 if(existing.length)throw Error('existing_attachments_require_review');
 if(new Set(files.map(f=>f.name)).size!==files.length)throw Error('duplicate_attachment_names_require_id_locator');
 for(const [i,file] of files.entries()){
  await beforeAction();const bytes=await fs.readFile(file.path);if(createHash('sha256').update(bytes).digest('hex')!==file.hash.toLowerCase())throw Error('local_attachment_changed');
  await input.setInputFiles(file.path);
  if(map.uploadButton)await allowOperation(frame,map.uploadButton);
  await waitFor(async()=>{
   const found=await uploaded(frame,map);
   if(found.length>i+1)throw Error('unexpected_attachment_count');
   return found.length===i+1&&files.slice(0,i+1).every(f=>found.filter(r=>r.name===f.name&&r.status===map.successText).length===1);
  },timeout);
 }return {status:'verified',count:files.length};
}
