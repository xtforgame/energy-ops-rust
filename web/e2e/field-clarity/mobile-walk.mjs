// 手機 390×844 沿承辦入口實走（本機專用）：開預覽 → 點「填寫」跳到缺項 → 修改 → 取消；存草稿鈕可見（不按）。
// 每一步量：頁寬（documentElement.scrollWidth）、對話框內按鈕／輸入框是否完整在畫面內（left≥0、right≤390）、聚焦欄位是否在畫面內。
//   node e2e/field-clarity/mobile-walk.mjs <輸出資料夾> <標籤>
// 環境變數同 shoot.mjs：FC_APP（預設 http://127.0.0.1:5197）、FC_API、FC_ORG。
import puppeteer from 'puppeteer';
import fs from 'node:fs/promises';
import path from 'node:path';

const APP = process.env.FC_APP || 'http://127.0.0.1:5197';
const API = process.env.FC_API || 'http://127.0.0.1:10971';
const ORG = Number(process.env.FC_ORG || 9);
const W = 390;
const [outDir, tag = '實走'] = process.argv.slice(2);
if (!outDir) { console.error('usage: mobile-walk.mjs <outDir> <tag>'); process.exit(2); }
await fs.mkdir(outDir, { recursive: true });

async function names() {
  let cookie = '';
  const api = async (m, p, b) => { const r = await fetch(API + p, { method: m, headers: { 'content-type': 'application/json', cookie }, body: b ? JSON.stringify(b) : undefined }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return r.json().catch(() => null); };
  await api('POST', '/api/v1/auth/login', { username: 'admin@demo.energy', password: 'demo12345' });
  const n = new Set();
  for (const s of (await api('GET', `/api/v1/orgs/${ORG}/energy/station-list`)).items ?? []) { if (s.name) n.add(s.name); if (s.landownerName) n.add(s.landownerName); }
  const lo = await api('GET', `/api/v1/orgs/${ORG}/energy/landowners?perPage=200`);
  for (const l of lo?.items ?? []) if (l?.name) n.add(l.name);
  return [...n].filter((x) => x.length >= 2).sort((a, b) => b.length - a.length);
}
const NAMES = await names();
const mask = (page) => page.evaluate((names) => {
  const fix = (s) => { let o = s; names.forEach((n, i) => { o = o.split(n).join(`〔名稱${i + 1}〕`); }); return o.replace(/(?<!\d)\d{2}-\d{2,4}-\d{4}-\d{2}(-\d)?(?!\d)/g, '00-00-0000-00-0').replace(/(?<!\d)\d{8}(?!\d)/g, '########'); };
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) { const v = fix(n.nodeValue); if (v !== n.nodeValue) n.nodeValue = v; }
}, NAMES);

/** 量目前畫面：頁寬、對話框（或整頁）內可見的按鈕與輸入框哪些超出 390。 */
const measure = (page, scope) => page.evaluate((W, scope) => {
  const root = scope === 'dialog' ? [...document.querySelectorAll('[role=dialog]')].pop() : document.querySelector('main') ?? document.body;
  const vis = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const controls = [...root.querySelectorAll('button,a[href],input:not([type=hidden]),textarea:not([aria-hidden=true]),[role=combobox]')].filter(vis);
  // 在可橫捲容器裡的控制項不算超出（表格允許容器內橫捲）。
  const inScroller = (e) => { for (let p = e.parentElement; p && p !== root; p = p.parentElement) { const s = getComputedStyle(p); if (/(auto|scroll)/.test(s.overflowX) && p.scrollWidth > p.clientWidth) return true; } return false; };
  const out = controls.filter((e) => { const r = e.getBoundingClientRect(); return (r.right > W + 0.5 || r.left < -0.5) && !inScroller(e); })
    .map((e) => ({ tag: e.tagName, text: (e.innerText || e.getAttribute('aria-label') || e.id || '').trim().slice(0, 20), left: Math.round(e.getBoundingClientRect().left), right: Math.round(e.getBoundingClientRect().right) }));
  const a = document.activeElement; const ar = a?.getBoundingClientRect();
  return { docWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth, controls: controls.length, offscreen: out,
    focused: a && a !== document.body ? { id: a.id, tag: a.tagName, left: Math.round(ar.left), right: Math.round(ar.right), inView: ar.left >= 0 && ar.right <= W && ar.top >= 0 && ar.bottom <= window.innerHeight } : null };
}, W, scope);

const browser = await puppeteer.launch({ headless: true });
const results = [];
// 只點「文字完全相符、看得見」的按鈕或連結（避免點到含同樣字的說明文字或隱藏的同名按鈕）。
const clickText = async (page, text, within = '[role=dialog]') => {
  const handle = await page.waitForFunction((text, within) => {
    const roots = within === '[role=dialog]' ? [[...document.querySelectorAll('[role=dialog]')].pop()] : [document.body];
    return [...roots[0].querySelectorAll('button,a,[role=button]')].find((e) => e.innerText.trim() === text && e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().height > 0 && getComputedStyle(e).visibility !== 'hidden') || null;
  }, { timeout: 15000 }, text, within);
  const el = handle.asElement();
  await el.evaluate((e) => e.scrollIntoView({ block: 'center' }));
  // 先用真的觸控點擊（座標）；若畫面被撐寬導致視覺視窗偏移而點不到，記下並改用 DOM click 讓實走能繼續。
  const before = await page.evaluate(() => document.body.innerText.length + ':' + document.querySelectorAll('[role=dialog] input,[role=dialog] textarea').length + ':' + document.querySelectorAll('[role=dialog]').length);
  await el.tap(); await new Promise((r) => setTimeout(r, 500));
  const after = await page.evaluate(() => document.body.innerText.length + ':' + document.querySelectorAll('[role=dialog] input,[role=dialog] textarea').length + ':' + document.querySelectorAll('[role=dialog]').length);
  if (before === after) { tapMisses.push(text); await el.evaluate((e) => e.click()); await new Promise((r) => setTimeout(r, 500)); }
};
const tapMisses = [];
try {
  for (const flow of ['electricity', 'rent']) {
    const ctx = await browser.createBrowserContext();
    const page = await ctx.newPage();
    await page.setViewport({ width: W, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    await page.goto(APP + '/');
    await page.evaluate(async () => fetch('/api/v1/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin@demo.energy', password: 'demo12345' }) }));
    const step = async (name, scope) => {
      await new Promise((r) => setTimeout(r, 300));
      const m = await measure(page, scope);
      if (name === '取消後') m.extra = await page.evaluate(() => { const d = [...document.querySelectorAll('[role=dialog]')].pop(); const f = d.querySelector('[data-field=companyCode]'); const save = [...d.querySelectorAll('button')].find((b) => /儲存.*草稿/.test(b.innerText)); const r = save?.getBoundingClientRect(); return { companyCodeText: f?.querySelector('dd')?.textContent ?? null, inputsAfterCancel: d.querySelectorAll('[data-testid$=application-fields] input').length, saveButton: save ? { text: save.innerText.trim(), left: Math.round(r.left), right: Math.round(r.right), within: r.left >= 0 && r.right <= 390 } : null }; });
      if (m.extra && !(m.extra.companyCodeText === '待補' && m.extra.inputsAfterCancel === 0 && m.extra.saveButton?.within)) m.offscreen.push({ tag: 'CHECK', text: '取消未回復或存草稿鈕不可見', right: 0 });
      const ok = tapMisses.length === 0 && m.docWidth <= W && m.offscreen.length === 0 && (!m.focused || m.focused.tag === 'BODY' || m.focused.inView || scope !== 'dialog' || !name.includes('填寫'));
      results.push({ tag, flow, step: name, ok, tapMisses: [...tapMisses], ...m }); tapMisses.length = 0;
      console.log(ok ? 'OK  ' : 'FAIL', flow, name, `docWidth=${m.docWidth}`, `offscreen=${m.offscreen.length}`, m.offscreen.slice(0, 3).map((o) => `${o.text}(${o.right})`).join(' '), m.focused ? `focus=${m.focused.id}@${m.focused.right}${m.focused.inView ? '' : ' 不在畫面內'}` : '', results.at(-1).tapMisses.length ? `觸控點不到：${results.at(-1).tapMisses.join('、')}` : '', m.extra ? `取消後公司代碼=${m.extra.companyCodeText} 輸入框=${m.extra.inputsAfterCancel} 存草稿鈕=${m.extra.saveButton?.text}@${m.extra.saveButton?.left}-${m.extra.saveButton?.right}` : '');
      await mask(page);
      await page.screenshot({ path: path.join(outDir, `${tag}-${flow}-${results.filter((r) => r.flow === flow).length}-${name}.png`) });
    };
    try {
    if (flow === 'electricity') {
      await page.goto(`${APP}/?org=${ORG}#/energyBillConsole/3/show`, { waitUntil: 'networkidle2' });
      await page.waitForSelector('[data-testid=easyflow-prepare]');
      await step('入口頁', 'page');
      await (await page.$('[data-testid=easyflow-prepare]')).evaluate((e) => e.scrollIntoView({ block: 'center' }));
      await page.click('[data-testid=easyflow-prepare]');
      await page.waitForFunction(() => /電號/.test([...document.querySelectorAll('[role=dialog]')].pop()?.innerText ?? ''));
      await step('開預覽', 'dialog');
      await clickText(page, '填寫');
      await step('點填寫跳缺項', 'dialog');
      await page.keyboard.type('002');
      await step('編修中', 'dialog');
      await clickText(page, '取消修改');
      await step('取消後', 'dialog');
    } else {
      await page.goto(`${APP}/?org=${ORG}#/energyStationConsole/7/show`, { waitUntil: 'networkidle2' });
      await page.waitForSelector('::-p-text(預覽地主租金付款)');
      await step('入口頁', 'page');
      await clickText(page, '預覽地主租金付款', 'body');
      await page.waitForSelector('[role=dialog] input[type=date]');
      await page.evaluate(() => { const el = document.querySelector('[role=dialog] input[type=date]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, '2026-10-01'); el.dispatchEvent(new Event('input', { bubbles: true })); });
      await clickText(page, '查看該期');
      await page.waitForFunction(() => /25,200/.test([...document.querySelectorAll('[role=dialog]')].pop()?.innerText ?? ''));
      await step('開預覽', 'dialog');
      await clickText(page, '填寫');
      await step('點填寫跳缺項', 'dialog');
      await page.keyboard.type('002');
      await step('編修中', 'dialog');
      await clickText(page, '取消修改');
      await step('取消後', 'dialog');
    }
    } catch (e) {
      results.push({ tag, flow, step: '中斷', ok: false, error: String(e).split('\n')[0] });
      console.log('FAIL', flow, '中斷', String(e).split('\n')[0]);
      await mask(page).catch(() => {});
      await page.screenshot({ path: path.join(outDir, `${tag}-${flow}-中斷.png`) }).catch(() => {});
    }
    await ctx.close();
  }
} catch (e) { console.log('FAIL walk', String(e).split('\n')[0]); }
// 顯示設定（<600px 收進一顆選單）：實際切語言、主題、深淺，確認生效後還原。
{
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({ width: W, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await page.goto(APP + '/');
  await page.evaluate(async () => fetch('/api/v1/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin@demo.energy', password: 'demo12345' }) }));
  await page.goto(`${APP}/?org=${ORG}#/energyStationConsole/7/show`, { waitUntil: 'networkidle2' });
  const store = () => page.evaluate(() => Object.fromEntries(Object.keys(localStorage).filter((k) => /(^|\.)(locale|themeName|theme)$/.test(k)).map((k) => [k.split('.').pop(), localStorage.getItem(k)])));
  const bg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const barBg = () => page.evaluate(() => getComputedStyle(document.querySelector('header.MuiAppBar-root')).backgroundColor);
  const navText = () => page.evaluate(() => document.querySelector('header')?.innerText.slice(0, 40) ?? '');
  const openMenu = async () => {
    const btn = await page.waitForSelector('[data-testid=mobile-display-menu]', { visible: true, timeout: 10000 });
    const r = await btn.evaluate((e) => { const b = e.getBoundingClientRect(); return { left: Math.round(b.left), right: Math.round(b.right) }; });
    await btn.tap(); await page.waitForFunction(() => [...document.querySelectorAll('[role=menuitem]')].some((e) => e.innerText.trim() === 'Jv' && e.getBoundingClientRect().height > 0), { timeout: 10000 });
    await new Promise((r) => setTimeout(r, 400)); // 等選單展開動畫停下再點，避免點到相鄰項目
    const items = await page.evaluate((W) => [...document.querySelectorAll('[role=menuitem]')].filter((e) => e.innerText.trim() && e.getBoundingClientRect().height > 0).map((e) => { const b = e.getBoundingClientRect(); return { text: e.innerText.trim(), within: b.left >= 0 && b.right <= W }; }), W);
    return { button: r, items };
  };
  const pick = async (text) => { const h = await page.waitForFunction((t) => [...document.querySelectorAll('[role=menuitem]')].find((e) => e.innerText.trim() === t && e.getBoundingClientRect().height > 0) || null, { timeout: 10000 }, text); await h.asElement().tap(); await new Promise((r) => setTimeout(r, 800)); };
  const display = { flow: 'display', tag, steps: [] };
  const rec = async (name, extra = {}) => { const s = { step: name, docWidth: await page.evaluate(() => document.documentElement.scrollWidth), store: await store(), bodyBg: await bg(), appBarBg: await barBg(), headerText: await navText(), ...extra }; display.steps.push(s); console.log('    display', name, JSON.stringify(s).slice(0, 240)); await mask(page); await page.screenshot({ path: path.join(outDir, `${tag}-display-${display.steps.length}-${name}.png`) }); };
  try {
    const m1 = await openMenu();
    await rec('開選單', { button: m1.button, items: m1.items });
    const english = m1.items.find((i) => /English/i.test(i.text))?.text;
    if (english) { await pick(english); await rec('切英文', { navText: await page.evaluate(() => document.querySelector('[data-testid=mobile-display-menu]') ? document.body.innerText.slice(0, 80) : '') }); }
    const m2 = await openMenu(); const zh = m2.items.find((i) => /中文/.test(i.text))?.text;
    if (zh) { await pick(zh); await rec('切回中文'); }
    await openMenu(); await pick('Soft'); await rec('主題 Soft');
    const m3 = await openMenu(); const toggle = m3.items.find((i) => /深色|dark/i.test(i.text))?.text;
    if (toggle) { await pick(toggle); await rec('切深色'); }
    const m4 = await openMenu(); const back = m4.items.find((i) => /淺色|light/i.test(i.text))?.text;
    if (back) { await pick(back); await rec('切回淺色'); }
    await openMenu(); await pick('Jv'); await rec('主題還原 Jv');
    const st = display.steps;
    const s = (n) => st.find((x) => x.step === n);
    display.ok = st.every((x) => x.docWidth <= W) && st[0].items?.every((i) => i.within) && st[0].button.right <= W
      && !!english && /Organization/.test(s('切英文')?.headerText ?? '') && /組織/.test(s('切回中文')?.headerText ?? '')
      && /soft/.test(s('主題 Soft')?.store.themeName ?? '') && /dark/.test(s('切深色')?.store.theme ?? '') && s('切深色')?.bodyBg !== s('主題 Soft')?.bodyBg
      && /light/.test(s('切回淺色')?.store.theme ?? '') && s('切回淺色')?.bodyBg === s('主題 Soft')?.bodyBg && /jv/.test(s('主題還原 Jv')?.store.themeName ?? '');
  } catch (e) { display.ok = false; display.error = String(e).split('\n')[0]; }
  console.log(display.ok ? 'OK  ' : 'FAIL', 'display 語言／主題／深淺', display.error ?? '');
  results.push(display);
  await ctx.close();
}
await browser.close();
await fs.writeFile(path.join(outDir, `${tag}-mobile-walk.json`), JSON.stringify(results, null, 2));
console.log('done', results.filter((r) => !r.ok).length, 'failed of', results.length);
