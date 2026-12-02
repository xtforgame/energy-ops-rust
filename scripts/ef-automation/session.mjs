export const LOGIN={
 user:'xpath=/html/body/form/table/tbody/tr[2]/td/table/tbody/tr[5]/td[2]/table/tbody/tr[4]/td[3]/input',
 pass:'xpath=/html/body/form/table/tbody/tr[2]/td/table/tbody/tr[5]/td[2]/table/tbody/tr[5]/td[3]/input[1]',
 button:'xpath=/html/body/form/table/tbody/tr[2]/td/table/tbody/tr[5]/td[2]/table/tbody/tr[14]/td/table/tbody/tr[2]/td[1]/input'
};
const pause=ms=>new Promise(r=>setTimeout(r,ms));
function frames(context,origin){return context.pages().flatMap(p=>p.frames()).filter(f=>{try{return new URL(f.url()).origin===origin;}catch{return false;}});}
export async function loginAndOpen(context,{url='http://ef.jv-holding.com/efnet/',type,username,password,timeoutMs=90000}){
 if(!['payment','invoice'].includes(type)||!username||!password)throw Error('缺少 EF 申請種類或對應帳號設定');
 const base=new URL(url);if(base.username||base.password||!['http:','https:'].includes(base.protocol)||!['ef.jv-holding.com','127.0.0.1','localhost','[::1]'].includes(base.hostname))throw Error('EF 登入網址不符');
 const page=await context.newPage();await page.goto(url,{waitUntil:'domcontentloaded',timeout:timeoutMs});
 let loginFrame;const deadline=Date.now()+timeoutMs;
 while(Date.now()<deadline&&!loginFrame){for(const f of frames(context,base.origin)){if(await f.locator(LOGIN.pass).isVisible().catch(()=>false)){loginFrame=f;break;}}if(!loginFrame)await pause(100);}
 if(!loginFrame)throw Error('找不到登入頁；未確認帳號身分，不沿用未知登入狀態');
 for(const selector of Object.values(LOGIN))if(await loginFrame.locator(selector).count()!==1)throw Error('登入控制項定位不唯一');
 await loginFrame.locator(LOGIN.user).fill(username);await loginFrame.locator(LOGIN.pass).fill(password);await loginFrame.locator(LOGIN.button).click();
 const code=type==='payment'?'ODMSS001':'ODMSS002',target=new RegExp('\\('+code+'\\)');
 const until=Date.now()+timeoutMs;let clicked=false;const expanded=new Set();
 while(Date.now()<until){
  const list=frames(context,base.origin);
  for(const f of list){
   if(new URL(f.url()).pathname.toLowerCase()===`/efnet/src/frm/${code}/${code}.aspx`.toLowerCase()){
    const marker='#MasterPage_MasterPageContent_'+(type==='payment'?'odmfa002a003':'odmfa012003')+'_txt';
    if(await f.locator(marker).isVisible().catch(()=>false)){if(!clicked)throw Error('MANUAL_FORM_OPEN_DETECTED');return {page:f.page(),frame:f,type,formCode:code,submitted:false};}
   }
  }
  if(!clicked){const matches=[];for(const f of list){const links=f.locator('a').filter({hasText:target});for(let i=0;i<await links.count();i++)if(await links.nth(i).isVisible().catch(()=>false))matches.push(links.nth(i));}
   if(matches.length>1)throw Error('同名表單入口不唯一，停止避免開錯');
   if(matches.length===1){await matches[0].click();clicked=true;console.log('EF: clicked '+code);}
   if(matches.length===0){
    const trees=list.filter(f=>new URL(f.url()).pathname.toLowerCase().endsWith('/frameset/tree.aspx'));
    if(trees.length>1)throw Error('AMBIGUOUS_MENU_FRAME');
    if(trees.length===1){
     const f=trees[0];
     for(const label of ['電子表單模組','電子表單清單','電費單自動化表單']){
      const links=f.locator('a').filter({hasText:new RegExp('^'+label+'$')});
      const visible=[];for(let i=0;i<await links.count();i++)if(await links.nth(i).isVisible())visible.push(links.nth(i));
      if(visible.length>1)throw Error('AMBIGUOUS_MENU_LABEL');
      if(visible.length!==1)continue;
      const a=visible[0],id=await a.getAttribute('id');
      if(!/^RESTreet[0-9]+$/.test(id||'')||expanded.has(id))continue;
      const next=label==='電子表單模組'?'電子表單清單':label==='電子表單清單'?'電費單自動化表單':null;
      if(next){const child=f.locator('a').filter({hasText:new RegExp('^'+next+'$')});let shown=false;for(let i=0;i<await child.count();i++)if(await child.nth(i).isVisible())shown=true;if(shown){expanded.add(id);continue;}}
      const toggle=f.locator('#'+id.replace('RESTreet','RESTreen'));
      if(await toggle.count()!==1||!await toggle.isVisible())throw Error('MENU_TOGGLE_NOT_FOUND');
      await toggle.click();expanded.add(id);console.log('EF: expanded '+label);await pause(500);break;
     }
    }
   }
  }
  await pause(100);
 }
 const stillLogin=(await Promise.all(frames(context,base.origin).map(f=>f.locator(LOGIN.pass).isVisible().catch(()=>false)))).some(Boolean);
 throw Error(stillLogin?'登入未完成：帳密、驗證碼或額外驗證需確認':clicked?'表單未成功開啟，請採集目前畫面':'找不到指定表單入口；請展開電子表單清單並採集選單');
}
