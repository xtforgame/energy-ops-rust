/* eslint-disable no-console, no-await-in-loop */
/*
卡 20261209-0450 示範片（依 S6 方式）：案場列表分開電費／租金兩條線、從列表一格直接補資料、首次建檔分步存與續作、受款人待核實。
- 每段先放標題卡（這段要做什麼／為什麼要看），再操作；所有點擊先畫紅框＋編號泡泡，停 1.5～2 秒再點（narrate.ts）。
- 登入與選組織之後禁止用網址換頁，只點左側選單或列表列（check-narrated.mjs 靜態檢查）。
- 無聲；錄在本機專用測試庫（個人地主姓名已遮蔽），輸入的案場、地主、合約編號都標「測試值」。
- 帳密不進 repo：E2E_DEMO_EMAIL／E2E_DEMO_PASSWORD 由環境變數給（測試帳號，自訂建檔角色）。

環境變數：E2E_BASE_URL、E2E_ORG_ID、E2E_DEMO_EMAIL、E2E_DEMO_PASSWORD、S3_OUT（輸出 mp4）
*/
import { sleep, log, launch, hardenPage, waitFor, waitIdle, loginAs, selectOrg } from '../lib/energyOpsHarness.ts';
import { openSelect, setDateInputByTestId } from './record-real-run.ts';
import { pointAndClick, slowType, narrateEvents } from './lib/narrate.ts';
import type { ElementHandle, Page } from 'puppeteer';
import path from 'node:path';

const OUT = process.env.S3_OUT || '/tmp/site-lanes.mp4';
const ORG_ID = Number(process.env.E2E_ORG_ID || '0');
const EMAIL = process.env.E2E_DEMO_EMAIL || '';
const PASSWORD = process.env.E2E_DEMO_PASSWORD || '';
const BENCH = '高雄路竹三爺二期(三型)';

async function titleCard(page: Page, seg: string, what: string, why: string, ms = 3800) {
  await waitIdle(page).catch(() => undefined);
  await sleep(300);
  await page.evaluate((s: string, w: string, y: string) => {
    const d = document.createElement('div');
    d.id = '__title_card__';
    d.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(20,10,40,.96);color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;font-family:sans-serif;text-align:center;padding:48px;';
    d.innerHTML = `<div style="font-size:18px;opacity:.75;margin-bottom:14px;">${s}</div><div style="font-size:clamp(22px,5vw,34px);font-weight:700;margin-bottom:20px;line-height:1.35;">${w}</div><div style="font-size:clamp(16px,3.6vw,22px);opacity:.92;line-height:1.5;">${y}</div>`;
    document.body.appendChild(d);
  }, seg, what, why);
  await sleep(ms);
  await page.evaluate(() => document.getElementById('__title_card__')?.remove()).catch(() => undefined);
}

async function caption(page: Page, text: string) {
  await page.evaluate((t: string) => {
    let d = document.getElementById('__caption__');
    if (!d) {
      d = document.createElement('div');
      d.id = '__caption__';
      d.style.cssText = 'position:fixed;left:0;right:0;top:0;z-index:99998;pointer-events:none;background:rgba(0,0,0,.82);color:#fff;font-size:clamp(15px,3.6vw,22px);line-height:1.4;padding:12px 24px;font-family:sans-serif;';
      document.body.appendChild(d);
    }
    d.textContent = t;
  }, text);
}

/** 列表裡某個案場那一列的元素（找不到就丟錯，不默默跳過）。 */
async function inRow(page: Page, name: string, selector: string): Promise<ElementHandle<Element>> {
  const h = await page.evaluateHandle((t: string, sel: string) => {
    const row = Array.from(document.querySelectorAll('[data-testid="station-row"]')).find((r) => (r as HTMLElement).innerText.includes(t));
    return row ? row.querySelector(sel) : null;
  }, name, selector);
  const el = h.asElement();
  if (!el) throw new Error(`列表找不到「${name}」的 ${selector}`);
  return el as ElementHandle<Element>;
}

async function select(page: Page, label: string, option: string, n: number, why: string) {
  const combo = await page.evaluateHandle((l: string) => Array.from(document.querySelectorAll('[role="combobox"]'))
    .find((e) => e.closest('.MuiFormControl-root')?.querySelector('label')?.textContent?.includes(l)) ?? null, label);
  const el = combo.asElement() as ElementHandle<Element> | null;
  if (!el) throw new Error(`找不到下拉「${label}」`);
  await pointAndClick(page, el, n, why, { skipClick: true, caption: (t) => caption(page, t) });
  const id = await el.evaluate((e) => { const x = `__combo_${Date.now()}`; e.setAttribute('data-demo', x); return x; });
  if (!await openSelect(page, `[data-demo="${id}"]`, option, label)) throw new Error(`下拉「${label}」選不到「${option}」`);
}

export async function run() {
  const browser = await launch();
  const page = hardenPage(await browser.newPage());
  await page.setViewport({ width: 1280, height: 800 });
  const recorder: any = await (page as any).screencast({ path: OUT, format: 'mp4', ffmpegPath: '/opt/homebrew/bin/ffmpeg' });
  const t0 = Date.now();
  const mark = (s: string) => log(`[t=${((Date.now() - t0) / 1000).toFixed(1)}s] ${s}`);
  const shot = async (name: string) => page.screenshot({ path: path.join(path.dirname(OUT), name) });
  let n = 1;
  // harness 的 waitFor 逾時只回 false；這裡等不到就先存一張畫面再丟錯，方便查原因。
  const need = async (sel: string) => { if (!await waitFor(page, sel, 15000)) { await shot(`V-ERR-${sel.replace(/[^a-z-]/g, '')}.png`); throw new Error(`等不到 ${sel}`); } };
  try {
    await loginAs(page, EMAIL, PASSWORD);
    if (!await selectOrg(page, ORG_ID)) throw new Error(`選不到組織 ${ORG_ID}`);
    (page as any).goto = async () => { throw new Error('登入後不准用網址換頁，要點左邊選單或清單列'); };

    await titleCard(page, '開場', '案場建檔：電費、租金分兩條線看', '本片無聲。測試資料（個人姓名已遮蔽），輸入值都標「測試值」。<br>先看列表怎麼說「輪到誰、下一步」，再從列表直接補資料、分步建新案場。', 5000);

    // A：列表
    await titleCard(page, '第 1 段', '案場列表：每個案場分開電費與租金', '「已啟用」不等於能跑：電費看收單送審與付款交接，租金看能不能排期；每格都寫文字，顏色只是輔助。');
    await pointAndClick(page, '[data-testid="menu-energyStationConsole"]', n++, '點左側「案場」', { caption: (t) => caption(page, t) });
    await need('[data-testid="station-row"]');
    await pointAndClick(page, await inRow(page, BENCH, '[data-testid="lane-bill"]'), n++, '電費：可以收單送審；付款交接還缺公司代碼等案場預設', { skipClick: true, caption: (t) => caption(page, t) });
    await pointAndClick(page, await inRow(page, BENCH, '[data-testid="lane-rent"]'), n++, '租金：有合約（R-B），還沒有租金規則，所以不會排期', { skipClick: true, caption: (t) => caption(page, t) });
    await pointAndClick(page, await inRow(page, BENCH, '[data-testid="site-turn"]'), n++, '輪到誰：建檔人員；按鈕就是下一步', { skipClick: true, caption: (t) => caption(page, t) });
    await shot('V-A-列表一格.png'); mark('A 列表');

    // B：從列表直接建規則（只存待確認，不填沒有來源的參數）
    await titleCard(page, '第 2 段', '從列表一格直接進任務：建立租金規則', '案場、合約、租金代號、受款對象都已帶入，不必再選、不必換頁。<br>這裡沒有合約條款來源，只「先存待確認」，不補造比例或金額。');
    await pointAndClick(page, await inRow(page, BENCH, '[data-testid="site-action-rentRule"]'), n++, '點「建立租金規則」', { caption: (t) => caption(page, t) });
    await need('[data-testid="task-known"]');
    await pointAndClick(page, '[data-testid="task-known"]', n++, '已帶入：案場、合約、R-B、受款對象', { skipClick: true, caption: (t) => caption(page, t) });
    await shot('V-B-建規則面板.png');
    await pointAndClick(page, '[data-testid="rule-save-pending"]', n++, '先存待確認（草稿）：下次從同一格接著做', { caption: (t) => caption(page, t) });
    await sleep(1500);
    await pointAndClick(page, await inRow(page, BENCH, '[data-testid="lane-rent"]'), n++, '租金格變成「規則待確認」，按鈕變「續作租金規則」', { skipClick: true, caption: (t) => caption(page, t) });
    mark('B 建規則草稿');

    // B2：補電費代號只改代號（驗收 1）
    await titleCard(page, '第 2 段（續）', '補電費代號：只改代號', '合約的其他欄位、掛的案場與地主都不動；如果別人剛改過代號，這次不存並提示重開。');
    await pointAndClick(page, await inRow(page, BENCH, '[data-testid="station-name-link"]'), n++, '點案場名進詳情', { caption: (t) => caption(page, t) });
    await need('[data-testid="station-lanes"] [data-testid="site-action-billCode"]');
    await pointAndClick(page, '[data-testid="station-lanes"] [data-testid="site-action-billCode"]', n++, '頁首同一份兩條線；點「補電費代號」', { caption: (t) => caption(page, t) });
    await need('[data-testid="bill-code-E-A"]');
    await pointAndClick(page, '[data-testid="task-purpose"]', n++, '現行送審不需要代號；代號決定自動建立哪種工作流綁定', { skipClick: true, caption: (t) => caption(page, t) });
    await pointAndClick(page, '[data-testid="bill-code-E-A"]', n++, '勾 E-A（測試值）', { caption: (t) => caption(page, t) });
    await pointAndClick(page, '[data-testid="bill-code-save"]', n++, '只存代號', { caption: (t) => caption(page, t) });
    await sleep(1500);
    await pointAndClick(page, '[data-testid="task-after"]', n++, '存完：其他合約欄位與案場、地主關聯不變', { skipClick: true, caption: (t) => caption(page, t) });
    await shot('V-B2-補電費代號.png');
    await pointAndClick(page, '[data-testid="bill-code-done"]', n++, '完成', { caption: (t) => caption(page, t) });
    await pointAndClick(page, '[data-testid="menu-energyStationConsole"]', n++, '回左側「案場」', { caption: (t) => caption(page, t) });
    await need('[data-testid="station-row"]');
    mark('B2 補電費代號');

    // C：首次建檔分步存與續作
    await titleCard(page, '第 3 段', '新案場分步建檔：案場 → 地主 → 合約', '每一步各自存；中途離開，列表會顯示「建檔第 N 步」，點了接著做。');
    await pointAndClick(page, '[data-testid="station-new"]', n++, '點「新增案場（分步建檔）」', { caption: (t) => caption(page, t) });
    await need('[data-testid="newsite-name"]');
    await pointAndClick(page, '[data-testid="newsite-name"]', n++, '第 1 步只要案場名稱；電號還沒併網可先空著', { skipClick: true, caption: (t) => caption(page, t) });
    await slowType(page, '[data-testid="newsite-name"]', '示範案場（測試值）');
    await pointAndClick(page, '[data-testid="newsite-save"]', n++, '存，下一步：地主', { caption: (t) => caption(page, t) });
    await need('[data-testid="landowner-search"]');
    await pointAndClick(page, '[data-testid="task-cancel"]', n++, '先離開（模擬今天做到這裡）', { caption: (t) => caption(page, t) });
    await sleep(1200);
    await pointAndClick(page, await inRow(page, '示範案場（測試值）', '[data-testid="site-onboarding-step"]'), n++, '列表記得做到哪：建檔第 2 步：補地主', { skipClick: true, caption: (t) => caption(page, t) });
    await pointAndClick(page, await inRow(page, '示範案場（測試值）', '[data-testid="site-action-landowner"]'), n++, '點「補地主」接著做', { caption: (t) => caption(page, t) });
    await need('[data-testid="landowner-search"]');
    await pointAndClick(page, '[data-testid="landowner-search"]', n++, '先找既有地主，找不到才建新', { skipClick: true, caption: (t) => caption(page, t) });
    await slowType(page, '[data-testid="landowner-search"]', '示範地主（測試值）');
    await sleep(800);
    await select(page, '新地主類型', '公司', n++, '新地主只問類型');
    await pointAndClick(page, '[data-testid="landowner-add-new"]', n++, '建新地主；只有一位時自動 100%', { caption: (t) => caption(page, t) });
    await pointAndClick(page, '[data-testid="landowner-save"]', n++, '存地主，自動進第 3 步：合約', { caption: (t) => caption(page, t) });
    await need('[data-testid="contract-no"]');
    await pointAndClick(page, '[data-testid="task-known"]', n++, '地主已帶入，不必再選', { skipClick: true, caption: (t) => caption(page, t) });
    await pointAndClick(page, '[data-testid="contract-no"]', n++, '填合約編號（測試值）', { skipClick: true, caption: (t) => caption(page, t) });
    await slowType(page, '[data-testid="contract-no"]', 'DEMO-TEST-001');
    await pointAndClick(page, '[data-testid="contract-valid-from"]', n++, '填合約起日（測試值）', { skipClick: true, caption: (t) => caption(page, t) });
    if (!await setDateInputByTestId(page, 'contract-valid-from', '2026-12-01', '合約起日')) throw new Error('起日填不進去');
    await select(page, '租金類型', 'R-A', n++, '租金類型自己選；不知道可選「還不知道」');
    await pointAndClick(page, '[data-testid="contract-lease-file"]', n++, '沒有租約影本也能存：不擋試算與排期，付款交接時才列出', { skipClick: true, caption: (t) => caption(page, t) });
    await pointAndClick(page, '[data-testid="contract-save"]', n++, '存合約，建檔完成', { caption: (t) => caption(page, t) });
    await sleep(1800);
    await pointAndClick(page, await inRow(page, '示範案場（測試值）', '[data-testid="lane-rent"]'), n++, '租金格變成下一步：建立租金規則（R-A，建完就能排期）', { skipClick: true, caption: (t) => caption(page, t) });
    await shot('V-C-建檔完成.png'); mark('C 分步建檔');

    // D：受款人待核實
    await titleCard(page, '第 4 段', '出租方與土地所有權人不同：待核實', '這種案場系統不代選收款人，列出兩邊名單，等資產管理核實。');
    await pointAndClick(page, '[data-testid="site-filter-waitOthers"]', n++, '篩選「等別人」', { caption: (t) => caption(page, t) });
    await sleep(800);
    const flag = await page.evaluateHandle(() => document.querySelector('[data-flag="payeeUnverified"]'));
    await pointAndClick(page, flag.asElement() as ElementHandle<Element>, n++, '受款人待核實：寫出合約出租方與分配表土地所有權人', { skipClick: true, caption: (t) => caption(page, t) });
    await shot('V-D-受款人待核實.png'); mark('D 待核實');

    // E：建檔首頁
    await titleCard(page, '第 5 段', '建檔工作：只列我能處理的事', '依權限給按鈕；「補完就能跑」的排前面，等別人、等單放在另外的頁籤。', 3500);
    await pointAndClick(page, '[data-testid="menu-energyOnboardingConsole"]', n++, '點左側「建檔工作」', { caption: (t) => caption(page, t) });
    await need('[data-testid="home-mine"]');
    await pointAndClick(page, '[data-testid="home-counts"]', n++, '要我補的案場數；同一份判定，和列表一致', { skipClick: true, caption: (t) => caption(page, t) });
    await shot('V-E-建檔首頁.png');
    await titleCard(page, '結尾', '看完了', '列表兩條線、從列表直接補、分步存與續作、受款人待核實、建檔首頁。<br>真人判讀（10 秒說出輪到誰）仍待同仁實測。', 3500);
    mark(`完成 narrateEvents=${narrateEvents.length}`);
  } finally {
    await recorder.stop();
    await browser.close();
  }
}

/** 手機片（驗收 3）：390 寬，每個案場先看一句話與下一步，細節展開才看。 */
export async function runMobile() {
  const browser = await launch();
  const page = hardenPage(await browser.newPage());
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const recorder: any = await (page as any).screencast({ path: OUT, format: 'mp4', ffmpegPath: '/opt/homebrew/bin/ffmpeg' });
  const shot = async (name: string) => page.screenshot({ path: path.join(path.dirname(OUT), name) });
  const need = async (sel: string) => { if (!await waitFor(page, sel, 15000)) { await shot(`V-ERR-m-${sel.replace(/[^a-z-]/g, '')}.png`); throw new Error(`等不到 ${sel}`); } };
  let n = 1;
  try {
    await loginAs(page, EMAIL, PASSWORD);
    if (!await selectOrg(page, ORG_ID)) throw new Error(`選不到組織 ${ORG_ID}`);
    (page as any).goto = async () => { throw new Error('登入後不准用網址換頁，要點選單或清單列'); };
    await titleCard(page, '手機', '手機：每個案場先看一句話與下一步', '受款雙方名單、交接缺件細目收在「展開說明」。<br>測試資料，個人姓名已遮蔽。', 4500);
    const menuBtn = await page.evaluateHandle(() => document.querySelector('header button'));
    await pointAndClick(page, menuBtn.asElement() as ElementHandle<Element>, n++, '打開選單', { caption: (t) => caption(page, t) });
    await need('[data-testid="menu-energyStationConsole"]');
    await pointAndClick(page, '[data-testid="menu-energyStationConsole"]', n++, '點「案場」', { caption: (t) => caption(page, t) });
    await need('[data-testid="station-row"]');
    const first = '仁武特殊教育學校第1期';
    await pointAndClick(page, await inRow(page, first, '[data-testid="mobile-bill"]'), n++, '電費一句話：可收單送審；交接缺 5 項', { skipClick: true, caption: (t) => caption(page, t) });
    await pointAndClick(page, await inRow(page, first, '[data-testid="mobile-rent"]'), n++, '租金一句話：受款人待核實，等資產管理', { skipClick: true, caption: (t) => caption(page, t) });
    await pointAndClick(page, await inRow(page, first, '[data-testid^="site-action-"]'), n++, '我的下一步就在這裡', { skipClick: true, caption: (t) => caption(page, t) });
    await shot('V-M-手機列表.png');
    await pointAndClick(page, await inRow(page, first, '[data-testid="mobile-details"] > summary'), n++, '要看細節才展開', { caption: (t) => caption(page, t) });
    await sleep(600);
    await pointAndClick(page, await inRow(page, first, '[data-testid="mobile-details"] [data-flag="payeeUnverified"]'), n++, '受款雙方名單在這裡', { skipClick: true, caption: (t) => caption(page, t) });
    await shot('V-M-展開說明.png');
    await pointAndClick(page, await inRow(page, first, '[data-testid^="site-action-"]'), n++, '點下一步，直接開任務', { caption: (t) => caption(page, t) });
    await need('[data-testid="task-known"]');
    await pointAndClick(page, '[data-testid="task-known"]', n++, '已帶入的資料不必再選', { skipClick: true, caption: (t) => caption(page, t) });
    await shot('V-M-任務.png');
    await titleCard(page, '結尾', '手機版看完了', '先看一句話與下一步，細節再展開。', 3000);
    log(`手機片完成 narrateEvents=${narrateEvents.length}`);
  } finally {
    await recorder.stop();
    await browser.close();
  }
}

if (import.meta.url === `file://${process.argv[1]}` && process.env.DEMO_MOBILE === '1') {
  runMobile().then(() => { log('手機片錄影完成'); process.exit(0); }).catch((e) => { console.error(e); process.exit(1); });
} else if (import.meta.url === `file://${process.argv[1]}`) {
  run().then(() => { log('錄影完成'); process.exit(0); }).catch((e) => { console.error(e); process.exit(1); });
}
