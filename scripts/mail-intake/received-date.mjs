// Explicit original-message date only. Never use download time, filesystem dates or a guessed year.
export function parseReceivedDate(value){
 const text=String(value??'').trim();
 const iso=text.match(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:[\d.]+(?:Z|[+-]\d{2}:\d{2})$/);
 if(iso){const d=new Date(text);if(!Number.isFinite(+d))return null;return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'}).format(d);}
 const match=text.match(/^(?:(?:收件|接收|收到|Received)(?:時間|日期)?[:：]?\s*)?(20\d{2})[年/.-]\s*(\d{1,2})[月/.-]\s*(\d{1,2})(?:日)?(?=\s|$)/);if(!match)return null;
 const [,y,m,d]=match;const dt=new Date(Date.UTC(+y,+m-1,+d));if(dt.getUTCFullYear()!=+y||dt.getUTCMonth()!=+m-1||dt.getUTCDate()!=+d)return null;
 return `${y}-${m.padStart(2,'0')}-${d.padStart(2,'0')}`;
}
export async function readReceivedDate(page,selectors={}){
 const texts=await page.evaluate(({rows,receivedDate})=>{
  const nodes=receivedDate?[...document.querySelectorAll(receivedDate)]:[...document.querySelectorAll(rows||'[role="option"]')].filter(e=>e.getAttribute('aria-selected')==='true').flatMap(row=>[...row.querySelectorAll('time,[datetime],[title],[aria-label]')]);
  return nodes.filter(e=>e.getClientRects().length&&!e.closest('[role="document"]')).flatMap(e=>[e.getAttribute('datetime'),e.getAttribute('title'),e.getAttribute('aria-label'),e.tagName==='TIME'?e.textContent:null]).filter(Boolean);
 },selectors);
 const dates=[...new Set(texts.map(parseReceivedDate).filter(Boolean))];return dates.length===1?{receivedDate:dates[0],receivedDateSource:'outlook-original-message-header'}:{receivedDate:null,receivedDateSource:dates.length?'ambiguous':'unavailable'};
}
