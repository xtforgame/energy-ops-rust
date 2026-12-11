const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));

export function installDialogPolicy(context){
 const policy={operator:false};
 const attach=page=>page.on('dialog',dialog=>{
  if(policy.submission?.page===page){void policy.submission.handle(dialog).catch(()=>{});return;}
  // Only a human's leave-page request may be accepted. Never accept save/submit confirmations.
  if(policy.operator){
   if(dialog.type()==='beforeunload')void dialog.accept().catch(()=>{});
  }else void dialog.dismiss().catch(()=>{});
 });
 context.pages().forEach(attach);context.on('page',attach);
 return policy;
}

export async function handoffToOperator({browser,context,page,policy}){
 policy.operator=true;
 let action='window_closed';let control;
 try{
  if(!browser.isConnected()||page?.isClosed())return {action,saved:false,submitted:false};
  control=await context.newPage();
  await control.goto('data:text/html;charset=utf-8,'+encodeURIComponent(`<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><title>EF 填表控制</title><style>body{font:20px sans-serif;max-width:760px;margin:60px auto;line-height:1.8}button{padding:15px;margin:12px;font-size:19px}</style><h1>本張已停止自動填寫，請核對 EF</h1><p>EF 表單在另一個分頁。工具不會自動儲存或送出，也不會判定您是否手動完成送件。</p><p>結束本張會關閉這次開啟的 EF 視窗與附件視窗；尚未儲存的輸入可能消失。平台原始資料與填表紀錄會保留。</p><label><input id="ack" type="checkbox">我確認可以關閉本張 EF，了解未儲存內容可能消失。</label><p><button id="next" disabled>結束本張，繼續下一張</button><button id="stop" disabled>結束本張並暫停工具</button></p><p>不按按鈕時，工具會等您核對，不會覆蓋目前表單。</p><script>window.handoffAction=null;document.getElementById('ack').onchange=e=>document.querySelectorAll('button').forEach(b=>b.disabled=!e.target.checked);for(const action of ['next','stop'])document.getElementById(action).onclick=()=>{window.handoffAction=action;document.querySelectorAll('button').forEach(b=>b.disabled=true);};</script></html>`));
  while(browser.isConnected()&&!page?.isClosed()&&!control.isClosed()){
   const selected=await control.evaluate(()=>window.handoffAction).catch(()=>null);
   if(['next','stop'].includes(selected)){action=selected;break;}
   await delay(250);
  }
 }finally{
  // Close only this task's browser, including attachment popups. Await closure before claiming again.
  if(browser.isConnected()){
   let timer;
   try{await Promise.race([browser.close(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('EF視窗未能關閉，已停止取下一件，請檢查目前視窗。')),15000);})]);}
   finally{clearTimeout(timer);}
  }
 }
 return {action,saved:false,submitted:false};
}
