// 量手機 390px 下頁面是否被撐寬（innerWidth＞390 代表有元素超出）：node e2e/field-clarity/page-width.mjs /energyStationConsole/7/show
import puppeteer from 'puppeteer';
const b=await puppeteer.launch({headless:true});const p=await b.newPage();await p.setViewport({width:390,height:844,isMobile:true,hasTouch:true,deviceScaleFactor:2});
await p.goto('http://127.0.0.1:5197/');await p.evaluate(async()=>fetch('/api/v1/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username:'admin@demo.energy',password:'demo12345'})}));
await p.goto('http://127.0.0.1:5197/?org=9#'+process.argv[2],{waitUntil:'networkidle2'});await new Promise(r=>setTimeout(r,1500));
console.log(JSON.stringify(await p.evaluate(()=>{const W=390;const all=[...document.body.querySelectorAll('*')].filter(e=>e.getBoundingClientRect().right>W+1);
// 只列最深的（子元素都不溢出的）
const leaf=all.filter(e=>![...e.children].some(c=>c.getBoundingClientRect().right>W+1));
return {innerWidth:window.innerWidth,docWidth:document.documentElement.scrollWidth,leaf:leaf.slice(0,10).map(e=>({tag:e.tagName,testid:e.closest('[data-testid]')?.getAttribute('data-testid'),cls:String(e.className?.baseVal??e.className??'').slice(0,50),right:Math.round(e.getBoundingClientRect().right),text:(e.innerText||'').slice(0,25)}))};}),null,1));
await b.close();
