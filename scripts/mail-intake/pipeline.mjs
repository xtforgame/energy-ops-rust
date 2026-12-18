import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';import path from 'node:path';import {spawn} from 'node:child_process';import {pathToFileURL} from 'node:url';
import {ingestFolder,files} from './ingest-folder.mjs';import {acquireLock} from './process-lock.mjs';
const read=async p=>fs.readFile(p,'utf8').catch(e=>{if(e.code==='ENOENT')return null;throw e;});
const json=s=>JSON.parse(s.replace(/^\ufeff/,''));
let child,stopping=false;
function collect(directory){return new Promise((resolve,reject)=>{child=spawn(process.execPath,[path.join(directory,'cli.mjs'),'run'],{cwd:directory,stdio:'inherit'});child.once('error',reject);child.once('exit',code=>{child=null;resolve(code??1);});});}
export async function runCycle(config,deps={}){
 const mailConfig=json(await read(path.join(config.collectorDirectory,'config.json')));
 const file=path.join(mailConfig.outputDirectory,'last-run.json'),before=await read(file);
 const report={at:new Date().toISOString(),status:'complete',mail:{skipped:!!deps.importOnly,downloaded:null,messages:null,pendingRetries:null},platform:{completed:0,alreadyPresent:0,pending:0},platformUrl:config.baseUrl};
 if(config.serviceFile)report.platformUrl=json(await read(config.serviceFile)).webOrigin;
 const priorReady=deps.importOnly?null:await files(path.join(mailConfig.outputDirectory,'ready')).then(rows=>new Set(rows)).catch(()=>null);
 if(!deps.importOnly){
  try{report.mail.exitCode=await (deps.collect??collect)(config.collectorDirectory);}catch(e){report.mail.exitCode=1;report.mail.error=e.message;}
  const after=await read(file);
  if(after&&after!==before){try{const m=json(after);Object.assign(report.mail,{messages:m.messages??null,downloaded:m.downloaded??null,pendingRetries:m.pendingRetries??m.failed??0,failed:m.failed??0,skipped:m.skipped,existing:m.existing,contentDuplicates:m.contentDuplicates,noAttachmentDetected:m.noAttachmentDetected,
    scanIncomplete:m.scanCompleted===false,errors:(Array.isArray(m.errors)?m.errors:[]).slice(0,100).map((e,i)=>({
      name:typeof e?.name==='string'?path.basename(e.name):e?.messageId?'信件識別 '+createHash('sha256').update(String(e.messageId)).digest('hex').slice(0,12):'本輪收信異常 #'+(i+1),
      status:/逾時|timeout/i.test(e?.error??e)?'mail_timeout':e?.name?'download_failed':'mail_read_failed'
    })),status:m.status,reportPath:file});}catch{report.mail.error='本輪收信報告無法讀取';}}
  else report.mail.error??='沒有取得本輪收信結果，未使用上次數字。';
 }
 if(stopping)return {...report,status:'stopped'};
 try{
  const rows=await (deps.ingest??ingestFolder)({uploadOnly:true,priorReady,mailAudit:deps.importOnly?undefined:report.mail,folder:path.join(mailConfig.outputDirectory,'ready'),metadataDirectory:path.join(mailConfig.outputDirectory,'metadata'),stateDir:config.stateDirectory,baseUrl:config.baseUrl,orgId:config.orgId,serviceFile:config.serviceFile,username:process.env.EO_INTAKE_USER,password:process.env.EO_INTAKE_PASSWORD});
  const business=rows.filter(x=>!x.status.startsWith('archive_'));
  report.platform.completed=business.filter(x=>['prepared','rental_prepared','supporting','handed_off'].includes(x.status)).length;
  report.platform.alreadyPresent=business.filter(x=>x.status==='already_prepared').length;
  report.platform.pending=business.length-report.platform.completed-report.platform.alreadyPresent;
  report.platform.items=business.map(({name,status,batchId,message,reason,hash,mailCount})=>({name:name?path.basename(name):undefined,status,batchId,message,reason,hash,mailCount}));
  report.archive=rows.filter(x=>x.status.startsWith('archive_'));
 }catch(e){report.platform.error=e.message;}
 if(report.mail.error||report.mail.exitCode||report.mail.scanIncomplete||report.mail.failed||report.mail.pendingRetries||report.platform.error||report.platform.pending)report.status='needs_attention';
 await fs.mkdir(config.stateDirectory,{recursive:true});
 const dest=path.join(config.stateDirectory,'pipeline-last-run.json');await fs.writeFile(dest+'.tmp',JSON.stringify(report,null,2));await fs.rename(dest+'.tmp',dest);
 const display=n=>n==null?'未取得':n;
 const text=`收信與上傳結果 ${report.at}\n收信檢查 ${display(report.mail.messages)} 封；新增下載 ${display(report.mail.downloaded)} 份；信件待重試 ${display(report.mail.pendingRetries)} 封\n本輪已交給平台 ${report.platform.completed} 份；已在平台、不重送 ${report.platform.alreadyPresent} 份；待處理 ${report.platform.pending} 份\n${report.mail.error??''}\n${report.platform.error??''}\n請至平台「我的工作」核對。未自動審核、未送 EF。\n完整紀錄：${dest}\n`;
 await fs.writeFile(path.join(config.stateDirectory,'pipeline-last-run.txt'),'\ufeff'+text);
 return report;
}
async function main(){
 const args=process.argv.slice(2),at=args.indexOf('--config');if(at<0||!args[at+1])throw Error('Missing --config');
 const config=json(await read(args[at+1])),mail=json(await read(path.join(config.collectorDirectory,'config.json')));
 const release=await acquireLock(path.join(mail.outputDirectory,'.pipeline.lock'));
 const interrupt=()=>{stopping=true;child?.kill('SIGINT');};process.on('SIGINT',interrupt);process.on('SIGTERM',interrupt);
 try{
  do{
   console.log('正在收信與上傳；請勿同時操作工具的 Edge。Ctrl+C 停止。');
   const result=await runCycle(config,{importOnly:args.includes('--import-only')});
   if(stopping)break;
   console.log(await read(path.join(config.stateDirectory,'pipeline-last-run.txt')));
   if(!args.includes('--watch')){process.exitCode=result.status==='complete'?0:2;break;}
   const minutes=Number.isFinite(mail.pollMinutes)?Math.max(5,mail.pollMinutes):30;
   console.log(`${minutes} 分鐘後繼續；失敗項目保留重試。登入過期請用維護選項重新登入。`);
   const until=Date.now()+minutes*60000;while(!stopping&&Date.now()<until)await new Promise(r=>setTimeout(r,500));
  }while(!stopping);
 }finally{process.removeListener('SIGINT',interrupt);process.removeListener('SIGTERM',interrupt);await release();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)main().catch(e=>{console.error(e.message);process.exitCode=1;});
