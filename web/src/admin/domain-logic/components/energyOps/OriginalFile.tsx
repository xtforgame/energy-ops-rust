import type { MouseEvent } from 'react';
export function OriginalFile({url,name}:{url?:string|null;name:string}){
 if(!url)return <>{name}</>;
 return <button type="button" style={{cursor:'pointer',font:'inherit',textAlign:'left',color:'#503f92',textDecoration:'underline',background:'none',border:0,padding:0}} onClick={ev=>showEnergyPdf(ev,url,name)}>查看原檔｜{name}</button>
}
async function showEnergyPdf(event:MouseEvent,url:string,name:string){
 event.stopPropagation();
 const win=window.open('','_blank');
 if(!win){window.alert('請允許此平台開啟新分頁，再按查看原檔。');return}
 win.opener=null;
 const doc=win.document;
 doc.title=name||'原始文件';
 doc.body.textContent='正在讀取原始 PDF…';
 try{
  const path=new URL(url,location.href);
  if(path.origin!==location.origin)throw Error('無法確認附件位置');
  const r=await fetch(path,{credentials:'same-origin',cache:'no-store',redirect:'error'});
  if(!r.ok)throw Error(r.status===403?'帳號沒有此附件的閱讀權限':r.status===401?'請重新登入平台':'讀取附件失敗 HTTP '+r.status);
  const file=await r.blob();
  if(win.closed||win.document!==doc)return;
  if(!(await file.slice(0,1024).text()).includes('%PDF-'))throw Error('未取得可預覽的 PDF，請核對附件格式或登入狀態');
  const src=(win as Window & typeof globalThis).URL.createObjectURL(new Blob([file],{type:'application/pdf'}));
  const frame=doc.createElement('iframe'),link=doc.createElement('a');
  frame.style.cssText='display:block;width:100%;height:calc(100vh - 58px);border:0';
  frame.title='PDF 原檔';frame.src=src;
  link.textContent='下載原檔';link.href=src;link.download=name||'原檔.pdf';
  doc.body.replaceChildren(doc.createTextNode(doc.title+'　'),link,frame);
 }catch(err){if(!win.closed)doc.body.textContent=err instanceof Error?err.message:'原檔暫時無法開啟'}
}
