// 欄位分級實測（本機專用）：電費 EF 付款預覽、案場租金付款預覽 × 完整／缺值／唯讀 × 桌面 1440／手機 390。
// 只連本機後端與 vite；不連正式 EF、不送出付款。截圖前在頁面內把案場名、地主名、電號、統編、長數字帳號換成代稱。
//   node e2e/field-clarity/shoot.mjs setup                 # 在示範組織補測資（EF 預設、租金規則），可重複執行
//   node e2e/field-clarity/shoot.mjs legacy                # 用目前畫面存一份租金草稿（修前跑＝舊版既有草稿）
//   node e2e/field-clarity/shoot.mjs shoot <輸出資料夾> <標籤>  # 拍照並輸出 metrics.json
// 環境變數：FC_APP（預設 http://127.0.0.1:5197）、FC_API（預設 http://127.0.0.1:10971）、FC_ORG（預設 9）
import puppeteer from 'puppeteer';
import fs from 'node:fs/promises';
import path from 'node:path';

const APP = process.env.FC_APP || 'http://127.0.0.1:5197';
const API = process.env.FC_API || 'http://127.0.0.1:10971';
const ORG = Number(process.env.FC_ORG || 9);
const E = `/api/v1/orgs/${ORG}/energy`;
const ADMIN = { username: 'admin@demo.energy', password: 'demo12345' };
const VIEWER = { username: 'viewer@demo.energy', password: 'demo12345' };
const RULE = (payee) => ({ payee, calculationType: 'fixed', fixedAmount: '8000', fixedUnit: 'month', taxMode: 'added', taxPercent: '5', rounding: 'total', cycleMonths: 3, cycleAnchor: '2026-01-01', validFrom: '2026-01-01', validTo: null, status: 'confirmed', ruleSource: '合成測試規則（欄位分級驗證）', basis: 'untaxed', percent: '', transfer: false, invoiceTiming: 'later', leaseEvidence: { status: 'missing', attachmentIds: [] }, paymentDeadline: '次月15日前付款（合成）' });
const PERIOD = '2026-10-01';

async function session(cred) {
  let cookie = '';
  const api = async (method, p, body) => {
    const r = await fetch(API + p, { method, headers: { 'content-type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; }
    return { status: r.status, data: d };
  };
  const login = await api('POST', '/api/v1/auth/login', cred);
  if (login.status !== 200) throw Error(`login ${cred.username}: ${login.status}`);
  return api;
}

async function setup() {
  const api = await session(ADMIN);
  // 電費完整情境：案場 4（電費單 #4）補公司名稱與公司代碼的案場預設。
  const ef = await api('PUT', `${E}/stations/4/easyflow-defaults`, { companyName: '合成付款公司', companyCode: '002', applicant: null, department: null, expectedReceiptDays: null, paymentMethod: null, paymentTerms: null, voucherStatus: null, contractOption: null });
  console.log('EF defaults station 4', ef.status);
  // 租金：案場 7（缺值）、8（既有草稿／完整）、6（新版草稿流程）各一條固定租金 8000／月、季付、外加 5%。
  for (const sid of [6, 7, 8]) {
    const rules = await api('GET', `${E}/stations/${sid}/rent-rules`);
    if (!(rules.data.items ?? []).length) console.log('rule', sid, (await api('POST', `${E}/stations/${sid}/rent-rules`, RULE('合成地主甲'))).status);
  }
  // 案場 6 有案場預設公司代碼，用來驗證「本次修改」與「案場預設」並存。
  console.log('EF defaults station 6', (await api('PUT', `${E}/stations/6/easyflow-defaults`, { companyName: null, companyCode: '002', applicant: null, department: null, expectedReceiptDays: null, paymentMethod: null, paymentTerms: null, voucherStatus: null, contractOption: null })).status);
  for (const sid of [6, 7, 8]) {
    const p = await api('GET', `${E}/stations/${sid}/rent-payment?periodStart=${PERIOD}`);
    const it = p.data.items?.[0];
    console.log('rent', sid, it?.grossRent, it?.periodStart, it?.periodEnd, 'missing', JSON.stringify(it?.application?.missingFields), 'state', it?.application?.state);
  }
}

async function maskNames(api) {
  const names = new Set();
  const st = await api('GET', `${E}/station-list`);
  for (const s of st.data.items ?? []) { if (s.name) names.add(s.name); if (s.landownerName) names.add(s.landownerName); }
  const lo = await api('GET', `${E}/landowners?perPage=200`);
  for (const l of lo.data.items ?? lo.data ?? []) if (l?.name) names.add(l.name);
  return [...names].filter((n) => n.length >= 2).sort((a, b) => b.length - a.length);
}

async function mask(page, names) {
  await page.evaluate((names) => {
    const alias = new Map(names.map((n, i) => [n, `〔名稱${i + 1}〕`]));
    const fix = (s) => {
      let out = s;
      for (const [n, a] of alias) out = out.split(n).join(a);
      return out.replace(/\b\d{2}-\d{2}-\d{4}-\d{2}-\d\b/g, '00-00-0000-00-0').replace(/\b\d{11}\b/g, '00000000000')
        .replace(/(?<!\d)\d{8}(?!\d)/g, '########').replace(/(?<!\d)\d{12,16}(?!\d)/g, '############');
    };
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) { const v = fix(n.nodeValue); if (v !== n.nodeValue) n.nodeValue = v; }
    for (const el of document.querySelectorAll('input,textarea')) { if (el.type === 'date') continue; const v = fix(el.value); if (v !== el.value) el.value = v; }
  }, names);
}

async function login(page, cred) {
  await page.goto(APP + '/', { waitUntil: 'domcontentloaded' });
  const status = await page.evaluate(async (cred) => (await fetch('/api/v1/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(cred) })).status, cred);
  if (status !== 200) throw Error('browser login ' + status);
}

async function metrics(page) {
  return page.evaluate(() => {
    const dlg = [...document.querySelectorAll('[role=dialog]')].pop();
    if (!dlg) return null;
    const visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };
    const controls = [...dlg.querySelectorAll('input:not([type=hidden]),textarea,select,[role=combobox]')].filter(visible).filter((el) => !(el.tagName === 'TEXTAREA' && el.getAttribute('aria-hidden') === 'true'));
    const inView = (el) => { const r = el.getBoundingClientRect(); return r.top < window.innerHeight && r.bottom > 0; };
    const content = dlg.querySelector('.MuiDialogContent-root');
    const text = dlg.innerText;
    const count = (s) => text.split(s).length - 1;
    return {
      enabledInputs: controls.filter((c) => !c.disabled).length,
      disabledInputs: controls.filter((c) => c.disabled).length,
      firstScreenEnabledInputs: controls.filter((c) => !c.disabled && inView(c)).length,
      firstScreenDisabledInputs: controls.filter((c) => c.disabled && inView(c)).length,
      outlinedBoxes: dlg.querySelectorAll('.MuiPaper-outlined').length,
      contentHeight: content?.scrollHeight ?? null, viewHeight: content?.clientHeight ?? null,
      labelRepeats: { 付款方式: count('付款方式'), 公司名稱: count('公司名稱'), 公司代碼: count('公司代碼') },
      buttons: [...dlg.querySelectorAll('button')].filter(visible).map((b) => b.innerText.trim()).filter(Boolean),
    };
  });
}

async function openBill(page, billId) {
  await page.goto(`${APP}/?org=${ORG}#/energyBillConsole/${billId}/show`, { waitUntil: 'networkidle2' });
  await page.waitForSelector('[data-testid=easyflow-prepare]', { timeout: 30000 });
  await page.click('[data-testid=easyflow-prepare]');
  await page.waitForFunction(() => { const d = [...document.querySelectorAll('[role=dialog]')].pop(); return d && /電號|尚未對到案場/.test(d.innerText) && !/正在查詢/.test(d.innerText); }, { timeout: 30000 });
}

async function openRent(page, sid) {
  await page.goto(`${APP}/?org=${ORG}#/energyStationConsole/${sid}/show`, { waitUntil: 'networkidle2' });
  const btn = await page.waitForSelector('::-p-text(預覽地主租金付款)', { timeout: 30000 });
  await btn.click();
  const date = await page.waitForSelector('[role=dialog] input[type=date]', { timeout: 15000 });
  await date.click(); await page.keyboard.type(PERIOD.replace(/-/g, ''));
  await page.evaluate((v) => { const el = document.querySelector('[role=dialog] input[type=date]'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); }, PERIOD);
  const go = await page.waitForSelector('[role=dialog] ::-p-text(查看該期)');
  await go.click();
  await page.waitForFunction(() => { const d = [...document.querySelectorAll('[role=dialog]')].pop(); return d && /25,?200/.test(d.innerText) && !/計算中/.test(d.innerText); }, { timeout: 30000 });
}

async function capture(page, file) {
  await page.screenshot({ path: file + '-首屏.png' });
  await page.addStyleTag({ content: '.MuiDialog-container{height:auto!important}.MuiDialog-paper{max-height:none!important}.MuiDialogContent-root{overflow:visible!important}' });
  await new Promise((r) => setTimeout(r, 300));
  await page.screenshot({ path: file + '-全頁.png', fullPage: true });
}

const SCENARIOS = [
  { key: 'electricity-complete', cred: ADMIN, open: (p) => openBill(p, 4), note: '電費單 #4（付款，案場已設公司名稱／代碼預設），可審核' },
  { key: 'electricity-missing', cred: ADMIN, open: (p) => openBill(p, 3), note: '電費單 #3（付款，缺公司名稱、公司代碼），可審核' },
  { key: 'electricity-readonly', cred: VIEWER, open: (p) => openBill(p, 4), note: '電費單 #4，以唯讀角色 viewer 開啟' },
  { key: 'electricity-invoice', cred: ADMIN, open: (p) => openBill(p, 2), note: '電費單 #2（開立發票型別；該單目前流程階段不可編修）' },
  { key: 'rent-complete', cred: ADMIN, open: (p) => openRent(p, 8), note: '案場 8，2026Q4 固定租金 25,200，已有承辦草稿' },
  { key: 'rent-missing', cred: ADMIN, open: (p) => openRent(p, 7), note: '案場 7，2026Q4 固定租金 25,200，缺公司代碼與付款日' },
  { key: 'rent-readonly', cred: VIEWER, open: (p) => openRent(p, 7), note: '案場 7，以唯讀角色 viewer 開啟' },
];
const VIEWPORTS = [{ key: 'desktop', width: 1440, height: 900 }, { key: 'mobile', width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }];

async function shoot(outDir, tag) {
  await fs.mkdir(outDir, { recursive: true });
  const names = await maskNames(await session(ADMIN));
  const browser = await puppeteer.launch({ headless: true });
  const results = [];
  try {
    for (const vp of VIEWPORTS) for (const sc of SCENARIOS) {
      const ctx = await browser.createBrowserContext();
      const page = await ctx.newPage();
      await page.setViewport(vp);
      const errors = []; page.on('pageerror', (e) => errors.push(String(e)));
      try {
        await login(page, sc.cred);
        await sc.open(page);
        await new Promise((r) => setTimeout(r, 500));
        const m = await metrics(page);
        await mask(page, names);
        const file = path.join(outDir, `${tag}-${sc.key}-${vp.key}`);
        await capture(page, file);
        results.push({ tag, scenario: sc.key, viewport: vp.key, note: sc.note, ...m, errors });
        console.log('OK', tag, sc.key, vp.key, JSON.stringify(m));
      } catch (e) {
        results.push({ tag, scenario: sc.key, viewport: vp.key, failed: String(e), errors });
        console.log('FAIL', tag, sc.key, vp.key, String(e));
        await page.screenshot({ path: path.join(outDir, `${tag}-${sc.key}-${vp.key}-失敗.png`) }).catch(() => {});
      } finally { await ctx.close(); }
    }
  } finally { await browser.close(); }
  await fs.writeFile(path.join(outDir, `${tag}-metrics.json`), JSON.stringify(results, null, 2));
}

// 以「目前畫面」存一份租金草稿：修前執行時，舊版前端會把全部欄位送出（＝既有草稿的樣子）。
async function legacy() {
  const browser = await puppeteer.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 900 });
    await login(page, ADMIN);
    await openRent(page, 8);
    const fill = async (label, value) => {
      const el = await page.waitForSelector(`[role=dialog] ::-p-aria(${label})`);
      await el.click({ count: 3 }); await page.keyboard.press('Backspace'); await el.type(value);
    };
    await fill('1. 公司名稱（負責付款公司）', '合成付款公司');
    await fill('公司代碼', '002');
    await fill('8. 請安排於指定時間付款', '2027-01-15');
    const save = await page.waitForSelector('[role=dialog] ::-p-text(儲存租金申請草稿)');
    const [resp] = await Promise.all([page.waitForResponse((r) => r.url().includes('/rent-payment/application')), save.click()]);
    console.log('legacy draft save', resp.status());
  } finally { await browser.close(); }
  const api = await session(ADMIN);
  const it = (await api('GET', `${E}/stations/8/rent-payment?periodStart=${PERIOD}`)).data.items[0];
  console.log('station 8 draft', it.application.state, 'rev', it.application.draftRevision, JSON.stringify(it.application.fields), 'missing', JSON.stringify(it.application.missingFields));
}

const setValue = (page, selector, value) => page.evaluate((selector, value) => {
  const el = document.querySelector(selector);
  if (!el) throw Error('no element ' + selector);
  const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}, selector, value);
const clickText = async (page, text) => { const el = await page.waitForSelector(`[role=dialog] ::-p-text(${text})`, { timeout: 15000 }); await el.click(); };
const domSources = (page) => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-testid=rent-application-fields] [data-field]')].map((el) => [el.getAttribute('data-field'), { text: el.querySelector('dd')?.textContent ?? '', source: el.querySelector('[data-source]')?.textContent ?? null, state: el.getAttribute('data-state') }])));

// 鍵盤：從對話框開頭按 Tab 到第一個「填寫」，Enter 後焦點應落在該欄輸入框。
async function keyboard(outDir) {
  await fs.mkdir(outDir, { recursive: true });
  const names = await maskNames(await session(ADMIN));
  const browser = await puppeteer.launch({ headless: true });
  const out = [];
  try {
    for (const vp of VIEWPORTS) for (const sc of [{ key: 'electricity-missing', open: (p) => openBill(p, 3) }, { key: 'rent-missing', open: (p) => openRent(p, 7) }]) {
      const ctx = await browser.createBrowserContext(); const page = await ctx.newPage(); await page.setViewport(vp);
      try {
        await login(page, ADMIN); await sc.open(page);
        await page.evaluate(() => { const d = [...document.querySelectorAll('[role=dialog]')].pop(); d.setAttribute('tabindex', '-1'); d.focus(); });
        let tabs = 0;
        for (; tabs < 80; tabs++) { await page.keyboard.press('Tab'); if (await page.evaluate(() => document.activeElement?.textContent?.trim() === '填寫')) break; }
        const pendingKey = await page.evaluate(() => document.activeElement?.closest('[data-pending]')?.getAttribute('data-pending'));
        await page.keyboard.press('Enter'); await new Promise((r) => setTimeout(r, 400));
        const focused = await page.evaluate(() => ({ id: document.activeElement?.id, tag: document.activeElement?.tagName }));
        await mask(page, names);
        await page.screenshot({ path: path.join(outDir, `鍵盤-${sc.key}-${vp.key}.png`) });
        const r = { scenario: sc.key, viewport: vp.key, tabsToFirstFill: tabs + 1, pendingKey, focusedAfterEnter: focused, ok: !!pendingKey && focused.id?.endsWith(`-field-${pendingKey}`) };
        out.push(r); console.log(r.ok ? 'OK' : 'FAIL', JSON.stringify(r));
      } catch (e) { out.push({ scenario: sc.key, viewport: vp.key, failed: String(e) }); console.log('FAIL', sc.key, vp.key, String(e)); } finally { await ctx.close(); }
    }
  } finally { await browser.close(); }
  await fs.writeFile(path.join(outDir, '鍵盤-results.json'), JSON.stringify(out, null, 2));
}

// 租金草稿：存檔後重開、再次修改、清空、舊版既有草稿（案場 6 新流程；案場 8 是修前舊畫面存的草稿）。
async function draftflow(outDir) {
  await fs.mkdir(outDir, { recursive: true });
  const api = await session(ADMIN);
  const names = await maskNames(api);
  const snap = async (sid) => { const it = (await api('GET', `${E}/stations/${sid}/rent-payment?periodStart=${PERIOD}`)).data.items[0]; return { state: it.application.state, draftRevision: it.application.draftRevision, missing: it.application.missingFields, fields: it.application.fields, fieldSources: it.application.fieldSources }; };
  const tasksBefore = (await api('GET', `${E}/ef-tasks`)).data.items?.length ?? null;
  const browser = await puppeteer.launch({ headless: true });
  const steps = [];
  try {
    const page = await browser.newPage(); await page.setViewport({ width: 1440, height: 900 });
    await login(page, ADMIN);
    const save = async () => { await Promise.all([page.waitForResponse((r) => r.url().includes('/rent-payment/application') && r.request().method() === 'POST'), clickText(page, '儲存租金申請草稿')]); await new Promise((r) => setTimeout(r, 500)); };
    const shot = async (name) => { await mask(page, names); await page.screenshot({ path: path.join(outDir, `草稿-${name}.png`), fullPage: false }); };
    const reopen = async (sid) => { await clickText(page, '關閉'); await new Promise((r) => setTimeout(r, 300)); await openRent(page, sid); await new Promise((r) => setTimeout(r, 300)); };
    const step = async (name, sid) => { const s = { step: name, ui: await domSources(page), api: await snap(sid) }; steps.push(s); console.log(name, 'rev', s.api.draftRevision, 'missing', JSON.stringify(s.api.missing), 'ui', JSON.stringify(Object.fromEntries(Object.entries(s.ui).map(([k, v]) => [k, v.source])))); await shot(name); };

    await openRent(page, 6);
    await step('0-開啟（缺公司名稱與付款日）', 6);
    await clickText(page, '修改本期申請');
    await setValue(page, '#rent-field-companyName', '合成付款公司');
    await setValue(page, '#rent-field-paymentDate', '2027-01-15');
    await save();
    await step('1-第一次存檔後', 6);
    await reopen(6);
    await step('2-關閉後重開', 6);
    await clickText(page, '修改本期申請');
    await setValue(page, '#rent-field-companyCode', '009');
    await save();
    await step('3-再次修改公司代碼', 6);
    await clickText(page, '修改本期申請');
    await setValue(page, '#rent-field-companyCode', '');
    await save();
    await reopen(6);
    await step('4-清空公司代碼後重開（回到案場預設）', 6);
    await reopen(8);
    await step('5-修前舊畫面存的既有草稿', 8);
  } finally { await browser.close(); }
  const tasksAfter = (await api('GET', `${E}/ef-tasks`)).data.items?.length ?? null;
  await fs.writeFile(path.join(outDir, '草稿-results.json'), JSON.stringify({ tasksBefore, tasksAfter, steps }, null, 2));
  console.log('EF tasks before/after', tasksBefore, tasksAfter);
}

// 舊版既有草稿（案場 8，修前舊畫面把全部欄位存進草稿）：值照常讀出；與預設相同的欄位標預設來源。
async function legacycheck(outDir) {
  await fs.mkdir(outDir, { recursive: true });
  const api = await session(ADMIN);
  const names = await maskNames(api);
  const browser = await puppeteer.launch({ headless: true });
  try {
    const page = await browser.newPage(); await page.setViewport({ width: 1440, height: 900 });
    await login(page, ADMIN); await openRent(page, 8); await new Promise((r) => setTimeout(r, 300));
    const ui = await domSources(page);
    const it = (await api('GET', `${E}/stations/8/rent-payment?periodStart=${PERIOD}`)).data.items[0];
    const out = { ui, api: { state: it.application.state, draftRevision: it.application.draftRevision, missing: it.application.missingFields, fields: it.application.fields, fieldSources: it.application.fieldSources } };
    console.log('legacy', JSON.stringify(Object.fromEntries(Object.entries(ui).map(([k, v]) => [k, v.source]))));
    await mask(page, names);
    await page.screenshot({ path: path.join(outDir, '草稿-5-修前舊畫面存的既有草稿.png') });
    await fs.writeFile(path.join(outDir, '草稿-legacy-results.json'), JSON.stringify(out, null, 2));
  } finally { await browser.close(); }
}

const [cmd, a, b] = process.argv.slice(2);
if (cmd === 'legacycheck') { await legacycheck(a); process.exit(0); }
if (cmd === 'setup') await setup();
else if (cmd === 'legacy') await legacy();
else if (cmd === 'shoot') await shoot(a, b);
else if (cmd === 'keyboard') await keyboard(a);
else if (cmd === 'draftflow') await draftflow(a);
else { console.error('usage: setup | legacy | shoot <outDir> <tag> | keyboard <outDir> | draftflow <outDir>'); process.exit(2); }
