/* eslint-disable no-console, no-await-in-loop */
/*
行事曆專用說明版實跑片（卡 20261216-1411-mpw84-energy-ops-calendar，MPW84）。

沿用 record-full-tour.ts／narrate.ts 的說明版做法：
- 每段先放章節卡（這段要做什麼、為什麼要看），再操作。
- 每次點擊先畫紅框＋編號泡泡，停 1.5～2 秒才點；底部繁中字幕同步說明。
- 登入、選組織之後禁止用網址換頁：只點左側選單、行事曆上的事件、詳情裡的「開啟…」按鈕（check-narrated.mjs 靜態檢查）。
- 每次點進來源頁，都核實際落點（網址裡的 ID、頁面上的名稱或被標示的那一列），寫進 landing.json；
  不只看按鈕的 href。看完一律點左側「行事曆」回來。

資料：只用隔離測試庫（EO_DEMO_SEED=1，示範 seed 的案場等已軟刪）與 video/calendar-shots.mjs 建的假資料
（名稱全帶「假」字），seed.json 給落點核對用的 ID。帳密由環境變數給，不進 repo、不出現在畫面上。

環境變數：E2E_BASE_URL、E2E_ORG_ID、E2E_DEMO_EMAIL／E2E_DEMO_PASSWORD（承辦）、E2E_VIEWER_EMAIL／E2E_VIEWER_PASSWORD（唯讀）、
E2E_SEED（seed.json）、S3_OUT（原始錄影）、SHOTS_DIR（畫格與 landing.json、chapters.json）。
*/
import { sleep, log, launch, hardenPage, waitFor, waitIdle, loginAs, selectOrg } from '../lib/energyOpsHarness.ts';
import { pickMultiOption } from './record-real-run.ts';
import { pointAndClick, narrateEvents } from './lib/narrate.ts';
import type { ElementHandle, Page } from 'puppeteer';
import fs from 'node:fs';
import path from 'node:path';

const OUT = process.env.S3_OUT || path.resolve('calendar-tour.mp4');
const SHOTS = process.env.SHOTS_DIR || path.dirname(OUT);
const ORG_ID = Number(process.env.E2E_ORG_ID || '0');
const EMAIL = process.env.E2E_DEMO_EMAIL || '';
const PASSWORD = process.env.E2E_DEMO_PASSWORD || '';
const VIEWER_EMAIL = process.env.E2E_VIEWER_EMAIL || '';
const VIEWER_PASSWORD = process.env.E2E_VIEWER_PASSWORD || '';
const SEED = JSON.parse(fs.readFileSync(process.env.E2E_SEED || 'seed.json', 'utf8')) as {
  sA: number; sB: number; sC: number; owner: number; contract: number; tianneng: number;
  sM?: number; manualBill?: number; scheduledEvent?: number;
};

async function titleCard(page: Page, seg: string, what: string, why: string, ms = 4200) {
  await waitIdle(page).catch(() => undefined);
  await sleep(300);
  await page.evaluate((s: string, w: string, y: string) => {
    const d = document.createElement('div');
    d.id = '__title_card__';
    d.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(32,24,64,.96);color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;font-family:"Noto Sans TC",sans-serif;text-align:center;padding:48px;';
    d.innerHTML = `<div style="font-size:18px;opacity:.75;margin-bottom:14px;letter-spacing:.1em;">${s}</div><div style="font-size:clamp(22px,5vw,34px);font-weight:700;margin-bottom:20px;line-height:1.35;">${w}</div><div style="font-size:clamp(16px,3.6vw,22px);opacity:.92;line-height:1.6;max-width:980px;">${y}</div>`;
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
      d.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:99998;pointer-events:none;background:rgba(17,17,24,.84);color:#fff;font-size:clamp(15px,3.6vw,21px);line-height:1.4;padding:10px 24px;font-family:"Noto Sans TC",sans-serif;text-align:center;';
      document.body.appendChild(d);
    }
    d.textContent = t;
  }, text);
}

/** 行事曆上某一天格子裡、標題含 text 的事件。 */
async function chip(page: Page, date: string, text: string): Promise<ElementHandle<Element>> {
  const h = await page.evaluateHandle((d: string, t: string) => Array.from(document.querySelectorAll(`[data-testid="calendar-day"][data-date="${d}"] [data-testid="calendar-event"]`))
    .find((e) => (e as HTMLElement).innerText.includes(t)) ?? null, date, text);
  const el = h.asElement();
  if (!el) throw new Error(`找不到 ${date} 的「${text}」`);
  return el as ElementHandle<Element>;
}

/** 對話框或待確認裡、文字含 text 的元素。 */
async function byText(page: Page, scope: string, selector: string, text: string): Promise<ElementHandle<Element>> {
  const h = await page.evaluateHandle((sc: string, sel: string, t: string) => Array.from(document.querySelectorAll(`${sc} ${sel}`))
    .find((e) => (e as HTMLElement).innerText.includes(t) && (e as HTMLElement).getBoundingClientRect().height > 0) ?? null, scope, selector, text);
  const el = h.asElement();
  if (!el) throw new Error(`找不到 ${scope} 裡含「${text}」的 ${selector}`);
  return el as ElementHandle<Element>;
}

export async function run() {
  if (!EMAIL || !PASSWORD || !VIEWER_EMAIL || !VIEWER_PASSWORD) throw new Error('要給承辦與唯讀兩組示範帳號（環境變數）');
  if (!ORG_ID) throw new Error('要給 E2E_ORG_ID');
  fs.mkdirSync(SHOTS, { recursive: true });
  const browser = await launch();
  const page = hardenPage(await browser.newPage());
  // 示範資料以台灣 2026/12/16 為今天。每次換頁與重新登入都在應用啟動前安裝。
  // 只平移無參數的 new Date()，保留明訂日期、認證用 Date.now() 和錄影計時。
  await page.evaluateOnNewDocument(() => {
    const NativeDate = window.Date;
    const offset = NativeDate.parse('2026-12-16T12:00:00+08:00') - NativeDate.now();
    window.Date = new Proxy(NativeDate, {
      construct(target, args, newTarget) {
        return Reflect.construct(target, args.length ? args : [target.now() + offset], newTarget);
      },
    });
  });
  await page.setViewport({ width: 1440, height: 900 });
  const recorder: any = await (page as any).screencast({ path: OUT, format: 'mp4', ffmpegPath: process.env.FFMPEG || 'ffmpeg' });
  const t0 = Date.now();
  const chapters: Array<{ t: number; title: string }> = [];
  const landings: Array<Record<string, unknown>> = [];
  const sec = () => Number(((Date.now() - t0) / 1000).toFixed(1));
  const shot = async (name: string) => page.screenshot({ path: path.join(SHOTS, name) });
  let n = 1;
  const say = (t: string) => caption(page, t);
  const point = (target: string | ElementHandle<Element>, label: string) => pointAndClick(page, target, n++, label, { skipClick: true, caption: say });
  const click = (target: string | ElementHandle<Element>, label: string) => pointAndClick(page, target, n++, label, { caption: say });
  const need = async (sel: string, ms = 15000) => { if (!await waitFor(page, sel, ms)) { await shot(`ERR-${sel.replace(/[^a-z-]/g, '')}.png`); throw new Error(`等不到 ${sel}`); } };
  const chapter = async (seg: string, what: string, why: string, ms?: number) => { chapters.push({ t: sec(), title: `${seg} ${what}` }); await titleCard(page, seg, what, why, ms); };
  /** 核實際落點：網址（page.url）與頁面內容；寫進 landing.json，不符就丟錯。 */
  const landed = async (what: string, urlPart: string, contentSel: string, contentText: string | null, extra: Record<string, unknown> = {}) => {
    await need(contentSel);
    await sleep(600);
    const url = page.url();
    const text = await page.$eval(contentSel, (e) => (e as HTMLElement).innerText).catch(() => '');
    const ok = url.includes(urlPart) && (contentText === null || text.includes(contentText));
    landings.push({ what, ok, url: url.replace(/^https?:\/\/[^/]+/, ''), expectUrl: urlPart, contentSel, contentText, foundText: text.slice(0, 160), ...extra });
    log(`  landing ${ok ? 'OK' : 'NG'} ${what} ${url}`);
    if (!ok) { await shot(`ERR-landing-${landings.length}.png`); throw new Error(`落點不對：${what}（${url}）`); }
  };
  /** 跳原單：網址要是那張單的 id，頁面要直接看得到單據內容（案場名，加上假電號或計費期至少一樣）。 */
  const landedBill = async (what: string, billId: number, station: string, meterOrPeriod: string[], extra: Record<string, unknown> = {}) => {
    await need('body');
    await sleep(900);
    const url = page.url();
    const text = await page.$eval('body', (e) => (e as HTMLElement).innerText).catch(() => '');
    const found = meterOrPeriod.filter((x) => text.includes(x));
    const ok = url.includes(`/energyBillConsole/${billId}/show`) && text.includes(station) && found.length > 0;
    landings.push({ what, ok, url: url.replace(/^https?:\/\/[^/]+/, ''), expectUrl: `/energyBillConsole/${billId}/show`, station, stationFound: text.includes(station), expectAnyOf: meterOrPeriod, found, ...extra });
    log(`  landing ${ok ? 'OK' : 'NG'} ${what} ${url} found=${found.join(',')}`);
    if (!ok) { await shot(`ERR-landing-${landings.length}.png`); throw new Error(`落點不對：${what}（${url}）`); }
  };
  const cuts: Array<{ what: string; from: number; to: number }> = [];
  const backToCalendar = async () => {
    await click('[data-testid="menu-energyCalendarConsole"]', '看完了，點左側「行事曆」回來');
    await need('[data-testid="calendar-grid"]');
    await sleep(500);
  };
  const openDetail = async (date: string, text: string, why: string) => {
    await click(await chip(page, date, text), why);
    await need('[data-testid="calendar-event-dialog"] [data-testid="calendar-detail-basis"]');
    await sleep(600);
  };
  const closeDetail = async () => { await click('[data-testid="calendar-detail-close"]', '關閉詳情'); await sleep(400); };
  const origGoto = page.goto.bind(page);
  try {
    const loginFrom = sec();
    await loginAs(page, EMAIL, PASSWORD);
    if (!await selectOrg(page, ORG_ID)) throw new Error(`選不到組織 ${ORG_ID}`);
    cuts.push({ what: '承辦登入與選組織（可剪）', from: loginFrom, to: sec() });
    (page as any).goto = async () => { throw new Error('登入後不准用網址換頁，要點左邊選單或清單列'); };

    await chapter('開場', '行事曆怎麼用：本週、本月要等什麼、收到後接著做什麼', '本片無聲，錄在本機全新隔離測試庫；畫面上的案場、受款對象、合約與電費單都是名稱帶「假」字的示範資料。<br>依序看：月曆與前後期 → ＋N → 預估與 25 日檢查 → 收件下一步與原單 → 付款、開票、收款 → 租金與合約 → 排定日與實際發生日 → 週與清單 → 篩選 → 待確認 → 唯讀角色。', 6200);

    // ── 1. 打開行事曆 ──
    await chapter('第 1 段', '打開行事曆', '左側「報表與追蹤」→「行事曆」。頁首有今天、上一期、下一期、月／週／清單；下面是四個篩選與統計卡。');
    const open = await page.evaluate(() => document.querySelector('[data-testid="menu-group-reports"]')?.getAttribute('aria-expanded'));
    if (open !== 'true') await click('[data-testid="menu-group-reports"]', '展開「報表與追蹤」');
    await click('[data-testid="menu-energyCalendarConsole"]', '點「行事曆」');
    await need('[data-testid="calendar-grid"]');
    await point('[data-testid="calendar-stats"]', '統計卡：事件、待處理、逾期、預估／試算、已完成（跟月曆上的件數一致）');
    await point('[data-testid="calendar-filters"]', '篩選：公司、案場、事件種類、狀態');
    await shot('V-01-月曆.png');

    // ── 2. 前後期與今天 ──
    await chapter('第 2 段', '月曆：今天、上一期、下一期', '像 Google 日曆一樣一格一天；前後月的日子灰底。換月後篩選照樣保留。');
    await click('[data-testid="calendar-next"]', '下一期：看下個月');
    await need('[data-testid="calendar-day"][data-date="2027-01-25"]');
    await point(await chip(page, '2027-01-25', '［推算］'), '下個月 25 日的未收檢查：依 B03 設定推算（［推算］＝只顯示、不寫表、不發通知）');
    await shot('V-02-下月推算.png');
    await click('[data-testid="calendar-today"]', '今天：回到這個月');
    await need('[data-testid="calendar-day"][data-date="2026-12-23"]');

    // ── 3. ＋N ──
    await chapter('第 3 段', '同一天很多件：＋N 展開', '格子裡最多顯示 3 筆，其餘收成「＋N」；點開看當天全部，再點任一筆看詳情。');
    await click('[data-testid="calendar-day"][data-date="2026-12-23"] [data-testid="calendar-more"]', '點「＋9」看 12/23 全部 12 件');
    await need('[data-testid="calendar-day-dialog"]');
    await point('[data-testid="calendar-day-dialog"] .MuiDialogContent-root', '當天 12 件全部列出：逾期排前面，每筆下面寫種類、狀態、下一步');
    await shot('V-03-加N展開.png');
    await click('[data-testid="calendar-day-close"]', '關閉');

    // ── 4. 預估 vs 25 日 ──
    await chapter('第 4 段', '收單預估 vs 25 日未收檢查', '12/25 有兩筆：一筆是 B03 的 25 日檢查（正式提醒，照提醒規則通知）；虛線框是依最近 12 期首次收信日推估的預估收單（日期性質＝預估，只顯示、不發通知）。同一期已經有有效單（就算是沒有收信日的手動上傳）就不再預估。');
    await openDetail('2026-12-25', '［預估］', '點虛線框的［預估］');
    await point('[data-testid="calendar-detail-basis"]', '日期依據：最近 12 期首次收信日，次月約 24～25 日（中位 24.5 取整 25），歷史 18～28 日');
    await point('[data-testid="calendar-detail-date-type"]', '日期性質：預估（依歷史推估的日子）');
    await point('[data-testid="calendar-detail-formal"]', '是否通知另外標：「只顯示、不發通知」——不寫表、不算逾期');
    await shot('V-04-預估詳情.png');
    await closeDetail();
    await openDetail('2026-12-25', '預期收到電費單', '點上面那筆 25 日檢查');
    await point('[data-testid="calendar-detail-formal"]', '這筆是「正式提醒（照提醒規則通知）」：到期轉逾期');
    await click('[data-testid="calendar-detail-source"]', '點「開啟案場電費」：直接到這個案場的電費頁籤');
    await landed('25 日檢查 → 案場電費頁籤', `/energyStationConsole/${SEED.sA}/show`, '[data-testid="station-panel-bill"]', null, { tab: await page.$eval('[data-testid="station-tab-bill"]', (e) => e.getAttribute('aria-selected')).catch(() => null) });
    await point('[data-testid="station-tab-bill"]', '落在「假案場 Q50」的「電費與電號」頁籤');
    await shot('V-05-落點-案場電費.png');
    await backToCalendar();
    if (SEED.sM) {
      // 同期已有有效手動單：不預估等待來信；25 日檢查已到齊（母場審查 1）。
      await click('[data-testid="calendar-prev"]', '上一期：回到 11 月');
      await need('[data-testid="calendar-day"][data-date="2026-11-25"]');
      const st = '[data-testid="calendar-filter-station"] [role="combobox"]';
      if (!await pickMultiOption(page, st, '假案場 手動單', '案場', 'calendar-page-header')) throw new Error('選不到「假案場 手動單」');
      await sleep(900);
      await point(await chip(page, '2026-11-25', '預期收到電費單'), '「假案場 手動單」10 月期已有有效手動上傳單（沒有收信日）：11/25 檢查已完成');
      const n20 = await page.$eval('[data-testid="calendar-day"][data-date="2026-11-20"]', (e) => e.getAttribute('data-count'));
      landings.push({ what: '手動單同期：11/20 沒有等待來信預估', ok: n20 === '0', count1120: n20 });
      if (n20 !== '0') throw new Error(`11/20 還有 ${n20} 筆`);
      await point('[data-testid="calendar-day"][data-date="2026-11-20"]', '11/20 不再出現「預估收到…等待來信」；沒有收信日也不補造實收日（這張單列在頁底待確認）');
      await shot('V-05b-手動單同期不預估.png');
      await click('[data-testid="calendar-filter-clear"]', '清除篩選');
      await click('[data-testid="calendar-today"]', '回到今天');
      await need('[data-testid="calendar-day"][data-date="2026-12-23"]');
    }

    // ── 5. 實收與下一步、原單 ──
    await chapter('第 5 段', '收到之後：下一步與原單', '實收事件的日期＝有效附件首次收信日；詳情寫下一步（校對、平台審核、付款或開票）。按「開啟原單」直接到那張電費單。');
    await openDetail('2026-12-05', '已收', '點 12/05「已收 台電用電電費單」');
    await point('[data-testid="calendar-detail-date-type"]', '日期性質：實際（有效附件首次收信日）；是否通知另列「只顯示、不發通知」，不標推算');
    await point('[data-testid="calendar-detail-next"]', '下一步：付款申請（匯款或核對自扣）');
    await click('[data-testid="calendar-detail-source"]', '點「開啟原單」');
    await landed('實收 → 電費單原單', '/energyBillConsole/', 'body', '假案場 同日十二件');
    await shot('V-06-落點-原單.png');
    await backToCalendar();

    // ── 6. 付款、開票、收款 ──
    await chapter('第 6 段', '付款、開票、收款分開看', '付款類只依單上繳費期限；開票是收到後的下一步；天能預計收款跟開票分列（開了票不等於收到錢）。');
    await openDetail('2026-12-18', '繳費期限', '點 12/18「繳費期限」');
    await point('[data-testid="calendar-detail-basis"]', '依據：電費單上的繳費期限（dueDate），不推定');
    await closeDetail();
    await openDetail('2026-12-30', '天能預計收款', '點 12/30「天能預計收款」');
    await point('[data-testid="calendar-detail-basis"]', '依據：開票申請裡承辦已存的預計收款日（與開票步驟分列）');
    await click('[data-testid="calendar-detail-source"]', '點「開啟原單」看這張天能單');
    await landedBill('天能預計收款 → 電費單原單（核假電號／計費期）', SEED.tianneng, '假案場 同日十二件', ['FAKE-TN-01', 'FAKETN01', '2026-11-01', '2026/11/01']);
    await shot('V-07-落點-天能原單.png');
    await backToCalendar();

    // ── 7. 租金與合約 ──
    await chapter('第 7 段', '租金付款日與合約到期', '租金付款日沿用租金申請頁的有效日期與來源；合約到期直接落在受款對象的合約頁籤，並標出是哪一份合約。');
    await openDetail('2026-12-28', '租金付款', '點 12/28 租金付款');
    await point('[data-testid="calendar-detail-basis"]', '依據：案場 EasyFlow 預設付款日（明訂，不是試算）');
    await click('[data-testid="calendar-detail-source"]', '點「開啟租金申請」');
    await landed('租金付款 → 案場租金頁籤', `/energyStationConsole/${SEED.sC}/show`, '[data-testid="station-panel-rent"]', null, { tab: await page.$eval('[data-testid="station-tab-rent"]', (e) => e.getAttribute('aria-selected')).catch(() => null) });
    await point('[data-testid="station-tab-rent"]', '落在「假案場 租金」的「租金規則與付款」頁籤');
    await shot('V-08-落點-租金.png');
    await backToCalendar();
    await openDetail('2026-12-29', '到期', '點 12/29 合約到期');
    await click('[data-testid="calendar-detail-source"]', '點「開啟合約」');
    await landed('合約到期 → 受款對象合約頁籤（標示該合約）', `/energyLandowners/${SEED.owner}`, `[data-testid="landowner-contract"][data-contract-id="${SEED.contract}"][data-focused="true"]`, 'FAKE-C-001');
    await point(`[data-testid="landowner-contract"][data-contract-id="${SEED.contract}"]`, '落在「合成出租方（假）」的合約頁籤，FAKE-C-001 這一列被框起來');
    await shot('V-09-落點-合約.png');
    await backToCalendar();

    // ── 7b. 排定日與實際發生日（母場審查 3） ──
    await chapter('第 7-1 段', '排定日與實際發生日分開看', '正式事件記了實際發生日，排定日仍照它原本的性質（明訂）；實際發生日另列一行。是否通知也另外標，不跟日期性質混在一起。');
    await openDetail('2026-12-26', '排定 12/26', '點 12/26 這筆已完成的正式事件');
    await point('[data-testid="calendar-detail-scheduled"]', '排定日期：2026-12-26（明訂）');
    await point('[data-testid="calendar-detail-occurred"]', '實際發生日：2026-12-22（另列，不把排定日改標成實際）');
    await point('[data-testid="calendar-detail-formal"]', '正式提醒（照提醒規則通知）');
    await shot('V-09b-排定與實際.png');
    await closeDetail();

    // ── 8. 週與清單 ──
    await chapter('第 8 段', '週檢視與清單', '週檢視每天全部列出、可以跨月；清單一次看三個月，底下可以再載入。');
    await click('[data-testid="calendar-view-week"]', '切到「週」');
    await need('[data-testid="calendar-week"]');
    await click('[data-testid="calendar-next"]', '下一週');
    await click('[data-testid="calendar-next"]', '再下一週：12/28～1/3 跨月');
    await need('[data-testid="calendar-day"][data-date="2027-01-03"]');
    await point('[data-testid="calendar-day"][data-date="2027-01-02"]', '跨月的一週：12/28～1/3 照樣排在同一週（這格是 1/2）');
    await shot('V-10-跨月週.png');
    await click('[data-testid="calendar-view-list"]', '切到「清單」');
    await need('[data-testid="calendar-list"]');
    await point('[data-testid="calendar-list-row"]', '清單：日期、事件、種類、案場、下一步、狀態');
    await point('[data-testid="calendar-list-more"]', '要看更久以後：按「再載入 3 個月」（分段查，不截斷）');
    await click('[data-testid="calendar-view-month"]', '回到月曆');
    await need('[data-testid="calendar-grid"]');

    // ── 9. 篩選與清除 ──
    await chapter('第 9 段', '篩選與清除', '選事件種類只看收單相關；換月後篩選還在，按「清除篩選」回到全部。');
    const kind = '[data-testid="calendar-filter-kind"] [role="combobox"]';
    await point('[data-testid="calendar-filter-kind"]', '事件種類：選「預估收單」');
    if (!await pickMultiOption(page, kind, '預估收單', '事件種類', 'calendar-page-header')) throw new Error('選不到「預估收單」');
    await point('[data-testid="calendar-filter-kind"]', '再選「25 日未收檢查」');
    if (!await pickMultiOption(page, kind, '25 日未收檢查', '事件種類', 'calendar-page-header')) throw new Error('選不到「25 日未收檢查」');
    await sleep(800);
    await point('[data-testid="calendar-day"][data-date="2026-12-25"]', '只剩預估收單與 25 日檢查');
    await click('[data-testid="calendar-next"]', '下一期：篩選照樣保留');
    await need('[data-testid="calendar-day"][data-date="2027-01-25"]');
    await shot('V-11-篩選保留.png');
    await click('[data-testid="calendar-filter-clear"]', '清除篩選');
    await click('[data-testid="calendar-today"]', '回到今天');
    await need('[data-testid="calendar-pending"]');

    // ── 10. 待確認 ──
    await chapter('第 10 段', '待確認：沒有期限的下一步', '沒有日期的事（例如開票待辦、待補收單設定）不假造期限、不算逾期，集中在頁底；超過 50 筆可以翻頁。');
    await point('[data-testid="calendar-pending-row"]', '待確認：沒有期限的下一步，不受日期範圍限制，跟篩選一致');
    const pendLink = await byText(page, '[data-testid="calendar-pending"]', 'a', '開啟原單');
    const pendInfo = await pendLink.evaluate((a) => {
      const row = (a as HTMLElement).closest('[data-testid="calendar-pending-row"]') as HTMLElement | null;
      return { href: a.getAttribute('href') || '', title: row?.querySelector('p, span.MuiTypography-root')?.textContent || row?.innerText || '' };
    });
    const pendId = Number((pendInfo.href.match(/energyBillConsole\/(\d+)/) || [])[1]);
    const pm = pendInfo.title.match(/（(假[^，）]+)，期 (\d{4}-\d{2}-\d{2})/);
    if (!pendId || !pm) throw new Error(`待確認列讀不到單號或案場、計費期：${JSON.stringify(pendInfo)}`);
    await click(pendLink, '點一筆的「開啟原單」');
    await landedBill('待確認 → 電費單原單（核案場與計費期／假電號）', pendId, pm[1], [pm[2], pm[2].replace(/-/g, '/'), 'FAKE-'], { pendingTitle: pendInfo.title.slice(0, 80) });
    await backToCalendar();
    await click('[data-testid="calendar-pending-next"]', '下一頁：看第 51 筆以後');
    await point('[data-testid="calendar-pending-page"]', '第 2／2 頁');
    await shot('V-12-待確認翻頁.png');

    // ── 11. 唯讀角色 ──
    await chapter('第 11 段', '不是承辦，也能點進去看', '換成唯讀角色登入：一樣看得到行事曆、點得進原單與案場；權限不變，沒有新增或修改的入口會成功。');
    (page as any).goto = origGoto;
    const viewerFrom = sec();
    await loginAs(page, VIEWER_EMAIL, VIEWER_PASSWORD);
    if (!await selectOrg(page, ORG_ID)) throw new Error('唯讀角色選不到組織');
    cuts.push({ what: '換唯讀帳號登入與選組織（可剪）', from: viewerFrom, to: sec() });
    (page as any).goto = async () => { throw new Error('登入後不准用網址換頁，要點左邊選單或清單列'); };
    const open2 = await page.evaluate(() => document.querySelector('[data-testid="menu-group-reports"]')?.getAttribute('aria-expanded'));
    if (open2 !== 'true') await click('[data-testid="menu-group-reports"]', '展開「報表與追蹤」');
    await click('[data-testid="menu-energyCalendarConsole"]', '唯讀角色點「行事曆」');
    await need('[data-testid="calendar-grid"]');
    await openDetail('2026-12-05', '已收', '點 12/05 實收');
    await click('[data-testid="calendar-detail-source"]', '唯讀角色點「開啟原單」');
    await landed('唯讀角色：實收 → 電費單原單（可讀）', '/energyBillConsole/', 'body', '假案場 同日十二件', { role: 'viewer' });
    await shot('V-13-唯讀落點.png');
    await backToCalendar();
    await openDetail('2026-12-26', '排定 12/26', '唯讀角色點 12/26 正式事件');
    await point('[data-testid="calendar-detail-scheduled"]', '唯讀角色一樣看到排定日期（明訂）');
    await point('[data-testid="calendar-detail-occurred"]', '與實際發生日分兩行');
    await shot('V-14-唯讀排定與實際.png');
    await closeDetail();

    await chapter('結尾', '看完了', '月曆／週／清單 → ＋N → 預估與 25 日（同期有單不預估）→ 收件下一步與原單 → 付款、開票、收款 → 租金與合約 → 排定日與實際發生日 → 篩選 → 待確認 → 唯讀角色。<br>手機 390 的月曆、統計與詳情另見截圖。全部資料都是示範假資料。', 4200);
    log(`完成 narrateEvents=${narrateEvents.length} landings=${landings.length}`);
  } finally {
    fs.writeFileSync(path.join(SHOTS, 'chapters.json'), JSON.stringify(chapters, null, 2));
    fs.writeFileSync(path.join(SHOTS, 'landing.json'), JSON.stringify(landings, null, 2));
    fs.writeFileSync(path.join(SHOTS, 'login-cuts.json'), JSON.stringify(cuts, null, 2));
    // screencast 的成片時間比牆鐘慢（會拉長）：停之前多等 5 秒，讓最後的結尾章節卡寫進成片，不被截掉。
    await sleep(5000);
    await recorder.stop();
    await browser.close();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  run().then(() => { log('錄影完成'); process.exit(0); }).catch((e) => { console.error(e); process.exit(1); });
}
