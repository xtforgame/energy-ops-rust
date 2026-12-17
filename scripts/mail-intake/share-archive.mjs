import fs from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fork} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const digest=b=>createHash('sha256').update(b).digest('hex');
const dates=['noticeYearMonth','billingPeriodStart','billingPeriodEnd','issuedAt'];
const taipower=new Set(['renewableSurplus','renewableNoSurplus','consumptionDevice','consumptionDeviceRental','electricityBill','consumptionBill']);
function component(v,label){
 if(typeof v!=='string'||!v.trim())throw Error(`missing_${label}`);
 if(v!==v.trim()||/[<>:"/\\|?*\x00-\x1f]/.test(v)||/[. ]$/.test(v)||/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(v)||v==='.'||v==='..')throw Error(`unsafe_${label}`);
 return v;
}
export function noticeMonth(value){
 if(typeof value!=='string')throw Error('missing_or_invalid_notice_month');
 const text=value.normalize('NFKC').trim();
 const m=text.match(/^(?:民國\s*)?(\d{2,4})\s*(?:年|[-/])\s*(\d{1,2})\s*月?$/);
 if(!m)throw Error('missing_or_invalid_notice_month');
 let year=Number(m[1]),month=Number(m[2]);if(year<1911)year+=1911;
 if(year<1912||year>9999||month<1||month>12)throw Error('missing_or_invalid_notice_month');
 return `${year}-${String(month).padStart(2,'0')}-01`;
}
// Same original, reviewed bills, one company and period. Never infer identity from filename.
function stationLabel(s){
 const code=String(s.plantNo??'').trim();
 return code ? code+' '+s.name : s.name;
}
function issueDate(value){
 if(!value)return null;
 if(!/^\d{4}-\d\d-\d\d$/.test(value)||!Number.isFinite(Date.parse(value))||new Date(value).toISOString().slice(0,10)!==value)throw Error('invalid_issue_date');
 return value.replaceAll('-','');
}
function taipeiDay(){
 return new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()).replaceAll('-','');
}
function billNameParts(doc,config){
 const {bill,application}=doc;
 if(doc.supporting||doc.invoiceKind||config.layout!=='finance')return null;
 const company=component(application.fields.find(f=>f.key==='companyName')?.value,'companyName');
 const base=company.replace(/(?:股份)?有限公司$/,'');
 const alias=config.companyAliases?.[company]||config.companyAliases?.[base]||config.companyAliases?.[base+'股份有限公司'];
 const short=component(alias||({'京承能源':'京承','辰宇能源':'辰宇','綠青能源':'綠青','綠順科技':'綠順'})[base]||base,'companyAlias');
 const codes=(bill.station.plantNos??[bill.station.plantNo]).map(n=>String(n??'').trim().slice(0,4)||'未編號');
 const prefix=[...new Set(codes)].join('、');
 const device=['consumptionDevice','consumptionDeviceRental'].includes(bill.docType)&&!/[（(]逆變器[）)]$/.test(bill.station.name);
 return {issued:issueDate(bill.issuedAt),suffix:component(`${prefix}_(${short})${bill.station.name}${device?'(逆變器)':''}.pdf`,'filename')};
}
function archiveGroup(d){
 if(!Array.isArray(d)||d.length<2||d.some(x=>x.invoiceKind))return d;
 const names=new Map(), ids=new Map();
 let key;
 for(const {bill:b,application:app} of d){
  if(!b?.stationId||b.reviewStatus!=='reviewed'||!(b.docType==='retailerSale'||taipower.has(b.docType)))return d;
  const company=component(app?.fields?.find(f=>f.key==='companyName')?.value,'companyName');
  const name=component(b.station?.name,'stationName');
  if(!b.billingPeriodStart||!b.billingPeriodEnd)return d;
  const k=JSON.stringify([company,b.docType,b.billingPeriodStart,b.billingPeriodEnd,noticeMonth(b.detailFields?.noticeYearMonth??b.noticeYearMonth)]);
  if((key&&key!==k)||(ids.has(b.stationId)&&ids.get(b.stationId)!==name)||(names.has(name)&&names.get(name)!==b.stationId))throw Error('mixed_pdf_requires_split');
  key=k;ids.set(b.stationId,name);names.set(name,b.stationId);
 }
 const list=[...names.keys()].sort((a,b)=>Number(/低壓[)）]?$/.test(a))-Number(/低壓[)）]?$/.test(b))||(a<b?-1:a>b?1:0));
 const dates=[...new Set(d.map(x=>x.bill.issuedAt).filter(Boolean))];
 if(dates.length>1&&!d[0].supporting)throw Error('conflicting_issue_dates');
 if(list.length===1)return d.map(x=>({...x,bill:{...x.bill,issuedAt:dates[0]}}));
 const name=list.join('、');
 if(name.length>120)throw Error('station_label_too_long');
 return [{...d[0],bill:{...d[0].bill,issuedAt:dates[0],station:{name,plantNos:list.map(n=>d.find(x=>x.bill.station.name===n).bill.station.plantNo),archiveLabel:list.map(n=>stationLabel(d.find(x=>x.bill.station.name===n).bill.station)).join("、")}}}];
}
export function classifyArchive(documents,config){
 documents=archiveGroup(documents);
 if(!dates.includes(config.dateField))throw Error('missing_or_invalid_dateField');
 if(!['gregorian','roc'].includes(config.yearFormat))throw Error('invalid_yearFormat');
 if(!documents?.length)throw Error('missing_bills');
 if(documents.length===1&&documents[0].invoiceKind==='rent'){
  const d=documents[0];
  if(d.ambiguous)throw Error('ambiguous_rent_invoice');
  if(d.unlinked)throw Error('unlinked_rent_invoice');
  const valid=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
  if(!valid(d.periodStart)||!valid(d.periodEnd)||d.periodEnd<d.periodStart)throw Error('invalid_rent_period');
  const root=config.layout==='finance'&&config.root?.replace(/[\\/]+$/,'').split(/[\\/]/).at(-1)!=='案場電費單據'?['案場電費單據']:[];
  return [...root,'租金發票',component(d.station,'stationName'),d.periodStart+'_'+d.periodEnd];
 }
 const routes=documents.map(({bill,application})=>{
  if(!bill?.stationId)throw Error('missing_stationId');
  if(bill.reviewStatus!=='reviewed')throw Error('awaiting_review');
  const company=component(application?.fields?.find(f=>f.key==='companyName')?.value,'companyName');
  const station=component(bill.station?.name,'stationName');
  const day=config.dateField==='noticeYearMonth'||config.layout==='finance'?noticeMonth(bill.detailFields?.noticeYearMonth ?? bill.noticeYearMonth):bill[config.dateField];
  if(typeof day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(Date.parse(day))||new Date(day).toISOString().slice(0,10)!==day)throw Error('missing_or_invalid_date');
  const year=Number(day.slice(0,4))-(config.yearFormat==='roc'?1911:0);
  if(year<1)throw Error('invalid_year');
  const ym=[String(year),day.slice(5,7)];
  let parts=taipower.has(bill.docType)?['台電電費單',...ym,company]:bill.docType==='retailerSale'?['轉供電費單',company,station,...ym]:null;
  if(parts&&config.layout==='finance'){
   const shortCompany=component(config.companyAliases?.[company]||company,'companyAlias');
   const label=taipower.has(bill.docType)?component(config.taipowerFolderLabels?.[company]||config.taipowerFolderLabel||shortCompany,'taipowerFolderLabel'):null;
   parts=taipower.has(bill.docType)?['案場電費單據','台電電費單',`${year}年電費單`,`${year}年${ym[1]}月_${label}`]:['案場電費單據','轉供電費單',shortCompany,station,`${year}年${ym[1]}月`];
  }
  if(!parts)throw Error('unknown_docType');
  return {stationId:bill.stationId,parts};
 });
 if(new Set(routes.map(r=>JSON.stringify(r))).size!==1)throw Error('mixed_pdf_requires_split');
 const parts=routes[0].parts;
 if(documents[0].invoiceKind==='bill')parts.push('發票');
 if(documents[0].supporting)parts.push('台電費用清單');
 if(config.layout==='finance'&&config.root?.replace(/[\\/]+$/,'').split(/[\\/]/).at(-1)==='案場電費單據')return parts.slice(1);
 return parts;
}
async function hashFile(file){return digest(await fs.readFile(file));}
async function directory(dir){const st=await fs.lstat(dir);if(!st.isDirectory()||st.isSymbolicLink())throw Error('unsafe_directory');}
async function ensurePath(root,parts){
 // The configured share must exist. Do not manufacture a missing drive or UNC root.
 await directory(root);
 let current=root;
 for(const part of parts){current=path.join(current,component(part,'directory'));await fs.mkdir(current).catch(e=>{if(e.code!=='EEXIST')throw e;});await directory(current);}
 return current;
}
async function archiveOriginal(job,config){
 if(!/^[a-f0-9]{64}$/.test(job.hash))throw Error('invalid_source_hash');
 if(!config.root||!path.isAbsolute(config.root))throw Error('invalid_root');
 const original=component(job.originalFilename,'filename');
 if(!/\.pdf$/i.test(original))throw Error('unsupported_filename');
 const parts=classifyArchive(job.documents,config);if(config.stampStation)parts.push('原始檔');
 const root=path.resolve(config.root);
 const stat=await fs.lstat(job.source);if(!stat.isFile()||stat.isSymbolicLink()||stat.size>100*1024*1024)throw Error('unsafe_source');
 if(await hashFile(job.source)!==job.hash)throw Error('source_hash_changed');
 const dir=await ensurePath(root,parts);
 // This also discovers pre-existing manually archived identical PDFs in the same category.
 for(const e of await fs.readdir(dir,{withFileTypes:true})){
  if(e.isFile()&&/\.pdf$/i.test(e.name)){
   const candidate=path.join(dir,e.name);
   if((await fs.stat(candidate)).size===stat.size&&await hashFile(candidate)===job.hash)return {status:'duplicate',destination:candidate};
  }
 }
 let target=path.join(dir,original),conflict=false;
 try {await fs.lstat(target);conflict=true;}catch(e){if(e.code!=='ENOENT')throw e;}
 if(conflict){target=path.join(await ensurePath(root,[...parts,'_同名不同內容',job.hash]),original);}
 try{await fs.copyFile(job.source,target,constants.COPYFILE_EXCL);}
 catch(e){
  if(e.code!=='EEXIST')throw e;
  const targetStat=await fs.lstat(target);
  if(targetStat.isFile()&&!targetStat.isSymbolicLink()&&await hashFile(target)===job.hash)return {status:'duplicate',destination:target};
  throw Error('destination_conflict_requires_review');
 }
 if(await hashFile(target)!==job.hash||await hashFile(job.source)!==job.hash)throw Error('copy_verification_failed');
 return {status:conflict?'archived_conflict':'archived',destination:target};
}

export async function archiveFile(job,config){
 job={...job,documents:archiveGroup(job.documents)};
 if(job.documents?.[0]?.invoiceKind)config={...config,stampStation:false};
 if(job.documents?.[0]?.supporting){
  const {verifyFeePages}=await import('./pdf-station-label.generated.mjs');
  await verifyFeePages(await fs.readFile(job.source),job.verifiedFeePages);
 }
 const original=await archiveOriginal(job,config);
 if(!config.stampStation)return original;
 const parts=classifyArchive(job.documents,config),root=path.resolve(config.root);
 const dir=await ensurePath(root,parts),station=component(job.documents[0].bill.station.name,'stationName');
 const metadataDir=await ensurePath(root,[...parts,'原始檔','加註紀錄']);
 const info=job.documents[0].bill.station,label=info.archiveLabel??stationLabel(info);
 const naming=billNameParts(job.documents[0],config);
 // Do not include the wall clock in identity: retrying on another day reuses the saved name.
 const identity=naming?JSON.stringify(['finance-v2',label,naming]):'flat-v1:'+label;
 const manifest=path.join(metadataDir,`${job.hash}-${digest(Buffer.from(identity)).slice(0,16)}.json`);
 let prior;try{prior=JSON.parse(await fs.readFile(manifest,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
 if(prior){
  const safeName=component(prior.filename,'filename'),dest=path.join(dir,safeName);
  try{const stat=await fs.lstat(dest);if(!stat.isFile()||stat.isSymbolicLink()||await hashFile(dest)!==prior.annotatedHash)throw Error('annotated_copy_changed');return {...original,status:'duplicate',destination:dest,originalDestination:original.destination,annotatedHash:prior.annotatedHash};}
  catch(e){if(e.code!=='ENOENT')throw e;}
 }
 const {labelStationPdf}=await import('./pdf-station-label.generated.mjs');
 let bytes;try{bytes=await labelStationPdf(await fs.readFile(job.source),label,config);}catch(e){if(/encrypted/i.test(e.message))throw Error('encrypted_pdf_annotation_failed');throw e;}
 const annotatedHash=digest(bytes);
 const preferred=naming?(naming.issued??taipeiDay())+'_'+naming.suffix:null;
 let filename=prior?.filename||preferred||component(`${station}__${job.originalFilename}`,'filename'),dest=path.join(dir,filename);
 try{const st=await fs.lstat(dest);if(!st.isFile()||st.isSymbolicLink()||await hashFile(dest)!==annotatedHash){filename=component(naming?filename.slice(0,-4)+"__"+job.hash.slice(0,12)+".pdf":`${station}__${job.hash.slice(0,12)}__${job.originalFilename}`,'filename');dest=path.join(dir,filename);}}catch(e){if(e.code!=='ENOENT')throw e;}
 // Mark complete only after the exclusive copy passes a content hash check.
 const temp=path.join(metadataDir,`${job.hash}.${process.pid}.tmp`);
 try{await fs.writeFile(temp,bytes);try{await fs.copyFile(temp,dest,constants.COPYFILE_EXCL);}catch(e){if(e.code!=='EEXIST'||await hashFile(dest)!==annotatedHash)throw Error('annotated_destination_conflict');}
  if(await hashFile(dest)!==annotatedHash)throw Error('copy_verification_failed');
  await fs.writeFile(manifest+'.tmp',JSON.stringify({filename,sourceHash:job.hash,station,label,annotatedHash},null,2));await fs.rename(manifest+'.tmp',manifest);
 }finally{await fs.unlink(temp).catch(()=>{});}
 return {status:original.status==='archived_conflict'?'archived_conflict':'archived',destination:dest,originalDestination:original.destination,annotatedHash};
}

// Bound stalled SMB operations to a child process; no Promise.race with a copy still writing.
export function runArchiveWorker(job,config,{workerUrl=import.meta.url}={}){
 return new Promise((resolve,reject)=>{
  const child=fork(fileURLToPath(workerUrl),['--copy-worker'],{stdio:['ignore','ignore','ignore','ipc'],env:{SystemRoot:process.env.SystemRoot,PATH:process.env.PATH,TEMP:process.env.TEMP}});
  let answer,timedOut=false;
  const timer=setTimeout(()=>{timedOut=true;child.kill();},Math.max(100,Math.min(config.timeoutMs??30000,120000)));
  child.on('message',v=>{answer=v;});
  child.on('error',e=>{clearTimeout(timer);reject(e);});
  child.on('exit',()=>{clearTimeout(timer);if(timedOut)reject(Error('archive_timeout'));else if(answer?.ok)resolve(answer.result);else reject(Error(answer?.error??'archive_worker_failed'));});
  child.send({job,config});
 });
}
if(process.argv.includes('--copy-worker')){
 process.once('disconnect',()=>process.exit(1));
 process.once('message',async({job,config})=>{
 try{const result=await archiveFile(job,config);process.send({ok:true,result},()=>process.exit(0));}
 catch(e){process.send({ok:false,error:e.code??e.message},()=>process.exit(1));}
 });
}

export async function archiveBatch(jobs,config,stateDir,{now=Date.now(),run=runArchiveWorker}={}){
 if(!config?.enabled)return [];
 await fs.mkdir(stateDir,{recursive:true});
 const lockPath=path.join(stateDir,'archive.lock');
 const lock=await fs.open(lockPath,'wx').catch(()=>{throw Error('archive_locked: confirm prior process stopped before recovery');});
 await lock.writeFile(JSON.stringify({pid:process.pid,at:new Date().toISOString()}));
 try{
  const statePath=path.join(stateDir,'archive-state.json');let state;
  try{state=JSON.parse(await fs.readFile(statePath,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;state={version:1,jobs:{}};}
  const report=[],started=Date.now();
  const save=async()=>{await fs.writeFile(statePath+'.tmp',JSON.stringify(state,null,2));await fs.rename(statePath+'.tmp',statePath);};
  for(const job of jobs){
   const key=job.hash;
   let parts;
   try{parts=classifyArchive(job.documents,config);component(job.originalFilename,'filename');if(!config.root)throw Error('missing_root');}
   catch(e){report.push({source:job.source,hash:key,status:'needs_metadata',reason:job.error??e.message});continue;}
   const route=JSON.stringify([config.root,...parts,config.stampStation===true,job.documents?.[0]?.bill?.station?.name,...(config.stampStation?["finance-v2",job.documents.map(d=>[d.bill?.station?.plantNo,d.bill?.issuedAt,d.bill?.docType]),config.companyAliases]:[])]);
   const prior=state.jobs[key];
   if(prior?.complete){report.push({...prior,status:prior.route===route?'already_archived':'classification_changed_needs_review'});continue;}
   if(prior?.nextRetryAt>now&&prior.route===route){report.push({...prior,status:'retry_wait'});continue;}
   if(Date.now()-started>120000){report.push({source:job.source,status:'pending_next_scan',reason:'本輪歸檔已達兩分鐘，下輪繼續'});continue;}
   const entry={source:job.source,hash:key,originalFilename:job.originalFilename,route,attempts:(prior?.attempts??0)+1,status:'copying',updatedAt:now};
   state.jobs[key]=entry;await save();
   try{Object.assign(entry,await run(job,config),{complete:true});}
   catch(e){entry.status='retry';entry.reason=e.code??e.message;entry.nextRetryAt=now+Math.min(360,Math.max(1,config.retryMinutes??30)*2**Math.min(entry.attempts-1,10))*60000;}
   await save();report.push({...entry});
  }
  await fs.writeFile(path.join(stateDir,'archive-last-run.json'),JSON.stringify({at:now,report},null,2));
  const labels={archived:'已歸檔',archived_conflict:'已隔離同名不同內容，請核對',duplicate:'相同內容，未重複複製',already_archived:'先前已歸檔',needs_metadata:'待分類／補資料',retry:'待重試',retry_wait:'等待下次重試',pending_next_scan:'下輪繼續',classification_changed_needs_review:'已歸檔分類變更，請人工核對'};
  const reasons={encrypted_pdf_annotation_failed:'原始 PDF 已保留；檔案加密，無法產生案場加註副本',missing_or_invalid_notice_month:'歸檔月份待補：請核對電費單最上方年月',awaiting_review:'平台單據尚未校對',missing_stationId:'尚未對應案場',missing_companyName:'平台申請資料缺公司名稱',missing_stationName:'平台缺案場名稱',missing_or_invalid_dateField:'尚未設定年份月份依據',missing_or_invalid_date:'選定日期缺值或無效',mixed_pdf_requires_split:'同一 PDF 涉及不同案場或分類，需要拆分',missing_root:'尚未設定公槽根路徑',unknown_docType:'此單別不屬於已支援的電費單分類',ENOENT:'公槽或來源路徑不存在／未連線',EACCES:'沒有讀寫權限',EPERM:'作業系統拒絕讀寫',archive_timeout:'公槽讀寫逾時，下輪到期重試',source_hash_changed:'來源檔內容已變更，請核對原始下載紀錄',destination_conflict_requires_review:'目的檔已存在但內容不同，請核對',copy_verification_failed:'複製後內容核對失敗，未標記成功'};
  await fs.writeFile(path.join(stateDir,'archive-last-run.txt'),report.map(r=>`${labels[r.status]??r.status}\n來源：${r.source??''}\n位置：${r.destination??''}\n原因：${reasons[r.reason]??r.reason??''}\n下次重試：${r.nextRetryAt?new Date(r.nextRetryAt).toISOString():''}\n`).join('\n'),'utf8');
  return report;
 }finally{await lock.close();await fs.unlink(lockPath);}
}
