import path from 'node:path';import {pathToFileURL} from 'node:url';import {createInterface} from 'node:readline/promises';
import {loginAndOpen} from './session.mjs';
const type=process.argv[2],collector=process.argv[3];
if(!['payment','invoice'].includes(type)||!collector)throw Error('用法：node open-form.mjs payment|invoice <EF採集工具目錄>');
const {chromium}=await import(pathToFileURL(path.join(collector,'node_modules/playwright-core/index.mjs')));
const prefix=type==='payment'?'EF_PAYMENT':'EF_INVOICE';
const browser=await chromium.launch({channel:'msedge',headless:false});const context=await browser.newContext({viewport:null});
try{const r=await loginAndOpen(context,{type,username:process.env[prefix+'_USER'],password:process.env[prefix+'_PASSWORD']});
 console.log('已開啟 '+r.formCode+'，停在空白表單。未填資料、未儲存、未送出。');
 const rl=createInterface({input:process.stdin,output:process.stdout});await rl.question('完成檢查後按 Enter 關閉：');rl.close();
}catch(e){console.error('登入或開表單未完成（'+e.name+'）。請檢查畫面：帳密、額外驗證、選單是否展開。未填寫或送出申請。');process.exitCode=1;const rl=createInterface({input:process.stdin,output:process.stdout});await rl.question('檢查後按 Enter 關閉：');rl.close();}finally{await context.close();await browser.close();}
