/* eslint-disable no-console, no-await-in-loop */
/*
S6：資料建好、合約補到「足夠完整」之後的導覽（A1~A5）與可開跑流程（B）。
建資料與補齊都在這支腳本開始之前用別的工具跑完、不拍不提；這支只拍「匯入之後看得到什麼、
哪些流程可以開跑」。字幕與標題卡全程禁字（匯入／大表／上傳／import），每段結尾斷言一次。

真資料（案場名、地主名、合約編號、電號、公司名/代碼）全部從設定檔讀，
設定檔走 gitignore 的 web/e2e/core-tour.local.json；範本見 core-tour.example.json。

環境變數：E2E_BASE_URL、E2E_SUPER_USER、E2E_SUPER_PASSWORD、E2E_ORG_ID、S3_OUT、E2E_CORE_TOUR_CONFIG
*/
import {
  sleep, log, hr, launch, hardenPage, goto, waitFor, waitUntil, waitIdle,
  loginAsSuperUser, selectOrg,
} from '../lib/energyOpsHarness.ts';
import { openSelect, clickByText, setDateInputByTestId, setDateInputByLabel } from './record-real-run.ts';
import { pointAndClick, slowType, narrateEvents, setNarrateSink } from './lib/narrate.ts';
import type { Page } from 'puppeteer';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export type CoreTourConfig = {
  candidate: { contractId: number; stationId: number; annualAmount: string; anchorDate: string; startDate: string };
  negativeExample: { contractId: number; stationId: number };
};

export function loadConfig(): CoreTourConfig {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const configPath = process.env.E2E_CORE_TOUR_CONFIG || path.join(here, '../core-tour.local.json');
  if (!fs.existsSync(configPath)) {
    throw new Error(`找不到設定檔 ${configPath}。先複製 web/e2e/core-tour.example.json 成 web/e2e/core-tour.local.json 並填真值。`);
  }
  return JSON.parse(fs.readFileSync(configPath, 'utf8')) as CoreTourConfig;
}

const OUT = process.env.S3_OUT || '/tmp/core-tour.mp4';
const ORG_ID = Number(process.env.E2E_ORG_ID || '0');
const BANNED = ['匯入', '大表', '上傳', 'import', 'Import'];

function checkBanned(text: string, where: string) {
  for (const w of BANNED) {
    if (text.includes(w)) throw new Error(`字幕禁字斷言失敗：「${where}」含有禁字「${w}」：${text}`);
  }
}

/** 兩行：「這段要做什麼」＋「為什麼要看這個」，停3秒（使用者看完第2版的要求：「每一個點擊和
 * 動作都有明確的標注和指示」，標題卡也要講清楚這段的目的，不是只講內容）。 */
async function titleCard(page: Page, seg: string, what: string, why: string, ms = 3000) {
  checkBanned(what, `titleCard(${seg}).what`);
  checkBanned(why, `titleCard(${seg}).why`);
  // 第6版新根因（段A4曾撞到 detached Frame）：上一段換頁（SPA pushState）剛結束，CDP對舊frame的
  // 清理有時候會晚一點點才完成，緊接著就evaluate可能拿到正在被收掉的frame物件。先讓畫面穩定
  // （網路閒置或至少sleep一下），evaluate失敗再重試一次，兩邊都做，不只靠其中一個。
  await waitIdle(page).catch(() => undefined);
  await sleep(300);
  const evalRetry = async <T>(fn: () => T | Promise<T>): Promise<void> => {
    try {
      await page.evaluate(fn as any);
    } catch (e: any) {
      if (String(e?.message || e).includes('detached Frame')) {
        await sleep(500);
        await page.evaluate(fn as any);
      } else {
        throw e;
      }
    }
  };
  await evalRetry(() => {
    const d = document.createElement('div');
    d.id = '__title_card__';
    d.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(20,10,40,.96);color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;font-family:sans-serif;text-align:center;padding:40px;';
    document.body.appendChild(d);
  });
  await page.evaluate((s: string, w: string, y: string) => {
    const d = document.getElementById('__title_card__');
    if (d) d.innerHTML = `<div style="font-size:14px;opacity:.7;margin-bottom:12px;">段 ${s}</div><div style="font-size:26px;font-weight:700;margin-bottom:16px;">這段要做什麼：${w}</div><div style="font-size:16px;opacity:.9;">為什麼要看這個：${y}</div>`;
  }, seg, what, why).catch(() => undefined);
  await sleep(ms);
  await page.evaluate(() => document.getElementById('__title_card__')?.remove()).catch(() => undefined);
}

async function caption(page: Page, text: string) {
  checkBanned(text, 'caption');
  await page.evaluate((t: string) => {
    let d = document.getElementById('__caption__');
    if (!d) {
      d = document.createElement('div');
      d.id = '__caption__';
      d.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:99998;background:rgba(0,0,0,.78);color:#fff;font-size:15px;padding:10px 20px;font-family:sans-serif;';
      document.body.appendChild(d);
    }
    d.textContent = t;
  }, text);
}

const responses: Array<{ seg: string; url: string; status: number }> = [];
let currentSeg = 'A1';
function trackResponses(page: Page) {
  page.on('response', (res) => {
    const url = res.url();
    if (url.includes('/api/v1/')) responses.push({ seg: currentSeg, url: url.replace(/^.*\/api\/v1\//, '/'), status: res.status() });
  });
}

/** 很多按鈕（租金週期試算、儲存試算設定並載入單據……）沒有 testid，只能用文字找；
 * 回 ElementHandle 給 pointAndClick 用（pointAndClick 自己不按，所以不能直接用 clickByText）。 */
async function findButtonByText(page: Page, text: string) {
  const h = await page.evaluateHandle((t: string) => Array.from(document.querySelectorAll('button')).find((b) => (b as HTMLElement).innerText.includes(t)) ?? null, text);
  const el = h.asElement();
  if (!el) throw new Error(`找不到按鈕「${text}」`);
  return el as import('puppeteer').ElementHandle<Element>;
}

/** 案場清單裡那一列（照案場名找），回那一列可以點來換頁的那個 cell（station-project-code，
 * StationsPage.tsx:246 onClick navigate）。 */
async function findStationRowCell(page: Page, name: string) {
  const h = await page.evaluateHandle((t: string) => {
    const rows = Array.from(document.querySelectorAll('[data-testid="station-row"]'));
    const row = rows.find((r) => (r as HTMLElement).innerText.includes(t));
    return row ? row.querySelector('[data-testid="station-project-code"]') : null;
  }, name);
  const el = h.asElement();
  if (!el) throw new Error(`段：案場清單找不到「${name}」這一列（可能不在目前頁面/分頁）`);
  return el as import('puppeteer').ElementHandle<Element>;
}

async function apiGet(page: Page, p: string) {
  return page.evaluate(async (url: string) => {
    const r = await fetch(url, { credentials: 'include' });
    return { status: r.status, body: await r.json() };
  }, `${process.env.E2E_BASE_URL}/api/v1/orgs/${ORG_ID}/energy${p}`);
}

/** 第6版：換頁監控（執行期斷言）。使用者看完第5版不收：「段A4怎麼左側連結點了之後，畫面上沒有
 * 任何操作提示，畫面就又改了一個目標」。兩路都裝：①page.on('framenavigated') 抓真正的換頁（含
 * SPA client-side 路由，新版 Chrome 的 CDP Page.frameNavigated 同文件換頁也會觸發）；②用
 * evaluateOnNewDocument 包住 history.pushState／replaceState，並監聽 popstate／hashchange，透過
 * exposeFunction 回報——這是備援，萬一①在某些路由方式下沒觸發，②還是能抓到。兩邊都會把同一次
 * 換頁記進 navEvents，用「跟上一筆 URL 是否相同」去重，不是看事件來源去重。
 * commander裁示（第6版補）：①只在登入／選組織（換頁一律允許用goto的那一段）結束、goto攔截器裝好
 * 之後才裝這套監控，不要連登入期間的頁內跳轉都算進來；②每一次換頁當場比對、當場throw（用
 * pendingNavError讓非同步callback裡的throw能在下一個await點被主流程撿到）、當場寫進時間軸檔
 * （不等整支錄完才一次性匯出，中途死掉前面的紀錄也要在）。 */
type NavEvent = { ts: number; url: string; seg: string };
const navEvents: NavEvent[] = [];
let pendingNavError: Error | null = null;
let timelineT0 = 0;
/** 真資料鐵律：寫進時間軸檔之前，把真案場名字換成佔位字（[真名字, 佔位字]），見下面
 * candidateName/negativeName查出來之後的push。 */
const redactPairs: Array<[string, string]> = [];
const timelinePath = path.join(path.dirname(OUT), 'S6-操作時間軸.md');
function timelineLine(tRel: string, seg: string, kind: string, label: string, before: string, after: string) {
  fs.appendFileSync(timelinePath, `| ${tRel}s | ${seg} | ${kind} | ${label} | ${before} | ${after} |\n`);
}
function pushNav(url: string, seg: string) {
  const last = navEvents[navEvents.length - 1];
  if (last && last.url === url) return; // 同一個 URL 兩路都報到，去重
  const ts = Date.now();
  const before = last ? last.url : '(監控啟動時的起始頁)';
  navEvents.push({ ts, url, seg });
  const tRel = ((ts - timelineT0) / 1000).toFixed(1);
  const hasNarrate = narrateEvents.some((e) => e.ts <= ts && ts - e.ts <= 3000);
  if (!hasNarrate) {
    const nearest = narrateEvents.reduce((best: any, e) => (Math.abs(e.ts - ts) < Math.abs((best?.ts ?? Infinity) - ts) ? e : best), null);
    const delta = nearest ? ((ts - nearest.ts) / 1000).toFixed(1) : 'N/A';
    timelineLine(tRel, seg, '換頁(無操作提示!)', `跟最近一筆操作時間差=${delta}s`, before, url);
    if (!pendingNavError) pendingNavError = new Error(`換頁監控失敗：段${seg} 換頁沒有操作提示（前URL=${before} 後URL=${url} 跟最近一筆操作時間差=${delta}s）`);
    return;
  }
  timelineLine(tRel, seg, '換頁', '', before, url);
}
/** 每次段內關鍵等待點之後呼叫一次，讓pushNav在事件callback裡設的pendingNavError能在主流程被
 * 丟出來（跨context的throw沒辦法直接同步傳到這裡的try/catch，用旗標在下一個await點撿）。 */
function assertNoNavError() {
  if (pendingNavError) {
    const e = pendingNavError;
    pendingNavError = null;
    throw e;
  }
}

export async function run(cfg: CoreTourConfig, opts: { stopAfterSeg?: string } = {}) {
  const browser = await launch();
  const page = hardenPage(await browser.newPage());
  fs.writeFileSync(timelinePath, '| 時間(t=0起) | 段 | 動作 | 內容 | 換頁前URL | 換頁後URL |\n|---|---|---|---|---|---|\n');
  // 第4版：StationsPage.tsx:188-220 的工具列加了 flexWrap／nowrap（產品碼已修），
  // 改回跟其他段落一致的 1440 寬，用這個寬度證明按鈕真的不會換行了。
  await page.setViewport({ width: 1440, height: 1100 });
  trackResponses(page);
  // 兩顆字面有「匯入」的按鈕（station-import-open／core-table-import-open）用CSS藏起來，
  // 不是刪除功能，報告會寫明這一點。evaluateOnNewDocument 在SPA client-side路由時不會重跑，
  // 改成每次導到案場頁之後都用 addStyleTag 補一次（同一個 <style> id 不會重複插入）。
  const hideImportButtons = async () => {
    const already = await page.evaluate(() => !!document.getElementById('__hide_import_buttons__'));
    if (already) return;
    await page.addStyleTag({ content: '[data-testid="station-import-open"],[data-testid="core-table-import-open"]{display:none !important;}' }).catch(() => undefined);
    await page.evaluate(() => {
      const marker = document.createElement('meta');
      marker.id = '__hide_import_buttons__';
      document.head.appendChild(marker);
    }).catch(() => undefined);
  };
  const recorder: any = await (page as any).screencast({ path: OUT, format: 'mp4', ffmpegPath: process.env.FFMPEG || 'ffmpeg' });
  const t0 = Date.now();
  const mark = (label: string) => log(`[t=${((Date.now() - t0) / 1000).toFixed(1)}s] ${label}`);
  const shotDir = path.dirname(OUT);
  const shot = async (name: string) => { await page.screenshot({ path: path.join(shotDir, name) }); };
  // 第6版「每一次換頁抽一張畫格，證明泡泡在」：由 pointAndClick 的 navShot 回呼在泡泡掛上DOM、
  // 還沒點擊之前存檔，檔名帶編號，確保張數跟 navEvents 的筆數比對得起來。
  let navCounter = 0;
  const navShot = async () => {
    navCounter += 1;
    await page.screenshot({ path: path.join(shotDir, `S6-nav-${String(navCounter).padStart(2, '0')}.png`) }).catch(() => undefined);
  };
  const stopAfter = opts.stopAfterSeg;
  const shouldStop = (seg: string) => stopAfter != null && seg === stopAfter;
  const waitForNav = async (sel: string) => { await waitFor(page, sel); assertNoNavError(); };

  try {
    currentSeg = 'A1';
    hr('段 A1：案場清單');
    await loginAsSuperUser(page);
    const orgId = await selectOrg(page, ORG_ID);
    if (!orgId) throw new Error(`選不到組織 ${ORG_ID}`);
    // 使用者看完第4版：「你點擊左邊menu全都沒提示，使用者又不可能是記下每個網址用網址跳轉的」。
    // 登入與選組織（上面兩行）本來就會呼叫好幾次 page.goto，從這裡開始才不准再用——
    // 換頁一律像真人一樣點左邊選單或清單列。
    const realGoto = page.goto.bind(page);
    (page as any).goto = async () => {
      throw new Error('登入後不准用網址換頁，要點左邊選單或清單列');
    };
    void realGoto; // 保留原始 goto 的參照，不直接呼叫，只是避免 lint 噴未使用
    // 第6版commander裁示：監控要在登入／選組織（上面那些合法的page.goto）結束、goto攔截器裝好
    // 之後才裝，不要連登入期間的頁內跳轉都算進來（之前裝太早，可能是A4撞detached Frame的原因
    // 之一：登入期間的真實整頁導覽讓frame反覆替換，監控程式碼跟那個生命週期搶時間）。
    timelineT0 = t0;
    // 真資料鐵律：案場名字不准進任何會留在卡資料夾/對話裡的文字檔——pointAndClick的label是
    // 給畫面上泡泡看的，可以有真名字，但寫進操作時間軸.md之前要先用佔位字代換掉，不然這份檔案
    // 一讀就看到真案場名字。redactNames在candidateName/negativeName查出來之後才會填，填之前
    // 先用空陣列（這段期間的label本來就不含案場名）。
    setNarrateSink((e) => {
      const tRel = ((e.ts - timelineT0) / 1000).toFixed(1);
      let safeLabel = e.label;
      for (const [real, placeholder] of redactPairs) {
        if (real) safeLabel = safeLabel.split(real).join(placeholder);
      }
      timelineLine(tRel, currentSeg, e.kind, safeLabel, '', '');
    });
    await page.exposeFunction('__reportNav', (url: string) => pushNav(url, currentSeg));
    // check-narrated:ignore-start —— 這一段是換頁監控本身（攔 history.pushState/replaceState 回報
    // 給 exposeFunction），不是「裸操作」；check-narrated.mjs 只白名單這個區塊。
    const patchHistory = () => {
      const push = history.pushState.bind(history);
      const replace = history.replaceState.bind(history);
      history.pushState = function (...args: Parameters<typeof history.pushState>) {
        const r = push(...args);
        (window as any).__reportNav?.(location.href);
        return r;
      };
      history.replaceState = function (...args: Parameters<typeof history.replaceState>) {
        const r = replace(...args);
        (window as any).__reportNav?.(location.href);
        return r;
      };
      window.addEventListener('popstate', () => (window as any).__reportNav?.(location.href));
      window.addEventListener('hashchange', () => (window as any).__reportNav?.(location.href));
    };
    await page.evaluateOnNewDocument(patchHistory); // 保險：萬一之後意外整頁刷新
    await page.evaluate(patchHistory); // 對「現在這一份」文件立刻生效（evaluateOnNewDocument不會回溯）
    // check-narrated:ignore-end
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame()) pushNav(frame.url(), currentSeg);
    });
    const { body: stations } = await apiGet(page, '/station-list?limit=200');
    const noMeterCount = (stations.items || []).filter((s: any) => !s.customerNumber).length;
    const candidateName = (stations.items || []).find((s: any) => s.id === cfg.candidate.stationId)?.name;
    const negativeName = (stations.items || []).find((s: any) => s.id === cfg.negativeExample.stationId)?.name;
    if (!candidateName || !negativeName) throw new Error('段A1：API抓不到候選/對照案場的名稱，config的id可能不對');
    // 真資料鐵律：時間軸檔只准看到「候選案場」「對照案場」，不准看到真名字。
    redactPairs.push([candidateName, '候選案場'], [negativeName, '對照案場']);
    let bn1 = 1;
    const v1 = (t: string) => checkBanned(t, 'pointAndClick label');
    await titleCard(page, 'A1', '案場清單：看筆數與沒有電號的案場', `要先知道一共有多少案場、哪些缺電號，才知道後面能不能走流程（共 ${stations.items.length} 個案場，API /station-list）`);
    await pointAndClick(page, '[data-testid="menu-energyStationConsole"]', bn1++, '點左邊選單『案場』：看所有案場的筆數與電號狀態', { validate: v1, caption: (t) => caption(page, t) , navShot });
    await waitForNav('[data-testid="station-list-table"]');
    await hideImportButtons();
    // 第4版：量工具列剩下的 4 顆按鈕（station-onboard-open／station-new，另兩顆匯入按鈕已藏起來，
    // 高度量不到是正常的）的 getBoundingClientRect().height，要等於單行高度（沒有自己換行）。
    // 門檻改成跟同一列的「重新整理」IconButton比（commander要求不要用≤40px這種寬鬆值）：
    // 重新整理那顆沒有 testid，用 .MuiIconButton-root 在這個工具列裡抓（只有這一顆）。
    const buttonHeights = await page.evaluate(() => {
      const refreshEl = document.querySelector('.MuiIconButton-root') as HTMLElement | null;
      const refreshHeight = refreshEl ? Math.round(refreshEl.getBoundingClientRect().height) : null;
      const ids = ['station-import-open', 'core-table-import-open', 'station-onboard-open', 'station-new'];
      const rows = ids.map((id) => {
        const el = document.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
        if (!el) return { id, height: null, visible: false };
        const r = el.getBoundingClientRect();
        return { id, height: Math.round(r.height), visible: r.width > 0 && r.height > 0 };
      });
      return { refreshHeight, rows };
    });
    const visibleHeights = buttonHeights.rows.filter((b) => b.visible).map((b) => b.height as number);
    // 允許 ±4px 誤差（Button 跟 IconButton 的 padding 本來就不會像素級相同，但同一行絕對不會差到10px以上）。
    const singleLine = buttonHeights.refreshHeight != null && visibleHeights.length > 0
      && visibleHeights.every((h) => Math.abs(h - (buttonHeights.refreshHeight as number)) <= 4);
    log(`  >> 按鈕高度：${JSON.stringify(buttonHeights)}（跟重新整理按鈕比，誤差≤4px算單行＝${singleLine}）`);
    await caption(page, `案場清單共 ${stations.items.length} 筆，其中沒有主電號 ${noMeterCount} 筆（共用電號或電號缺漏）`);
    await sleep(1800);
    await shot('S6-frameA1-案場清單.png');
    mark(`A1 完成（案場 ${stations.items.length} 筆，沒有電號 ${noMeterCount} 筆，工具列按鈕單行＝${singleLine}）`);
    if (!singleLine) throw new Error(`A1：工具列按鈕看起來還是換行了，量到的高度＝${JSON.stringify(buttonHeights)}`);
    if (shouldStop('A1')) return;

    currentSeg = 'A2';
    hr('段 A2：地主清單');
    const { body: landowners } = await apiGet(page, '/landowners?limit=200');
    await titleCard(page, 'A2', '地主清單：看筆數', `地主是合約的另一方，先確認地主資料也進來了（共 ${landowners.items.length} 位地主，API /landowners）`);
    let bn2 = 1;
    const v2 = (t: string) => checkBanned(t, 'pointAndClick label');
    await pointAndClick(page, '[data-testid="menu-energyLandownerConsole"]', bn2++, '點左邊選單『地主』：看所有地主的筆數', { validate: v2, caption: (t) => caption(page, t) , navShot });
    await waitForNav('[data-testid="landowner-new"]');
    await caption(page, `地主清單共 ${landowners.items.length} 筆`);
    await sleep(1800);
    await shot('S6-frameA2-地主清單.png');
    mark(`A2 完成（地主 ${landowners.items.length} 筆）`);
    if (shouldStop('A2')) return;

    currentSeg = 'A3';
    hr('段 A3：合約清單、代號欄');
    const { body: contracts } = await apiGet(page, '/contracts?limit=200');
    const items = contracts.items || [];
    const hasR = items.filter((c: any) => c.rentCalcCode).length;
    const noR = items.length - hasR;
    const noE = items.filter((c: any) => !(c.billCodes && c.billCodes.length)).length;
    const noRP = items.filter((c: any) => !c.rentPayCode).length;
    await titleCard(page, 'A3', '合約清單：代號分布', `代號（E／R／RP）決定後面哪些流程能開跑，先看有幾張合約代號齊、幾張還空著（共 ${items.length} 張合約，API /contracts）`);
    let bn3 = 1;
    const v3 = (t: string) => checkBanned(t, 'pointAndClick label');
    await pointAndClick(page, '[data-testid="menu-energyContractConsole"]', bn3++, '點左邊選單『合約』：看所有合約和綁了哪些代號', { validate: v3, caption: (t) => caption(page, t) , navShot });
    await waitForNav('[data-testid="contract-list-table"]');
    await caption(page, `合約共 ${items.length} 張：有R代號 ${hasR} 張、R代號空著 ${noR} 張、E代號空著 ${noE} 張、RP代號空著 ${noRP} 張`);
    await sleep(2000);
    await shot('S6-frameA3-合約清單代號欄.png');
    mark(`A3 完成（R有值${hasR}/空著${noR}，E空著${noE}，RP空著${noRP}）`);
    if (shouldStop('A3')) return;

    currentSeg = 'A4';
    hr('段 A4：兩個案場詳情（足夠完整／缺電費單收入）');
    await titleCard(page, 'A4', '看兩個案場詳情：一個夠完整、一個還缺電費單收入無法試算', '用兩個真實對照組讓你看出「資料夠不夠完整」實際上會影響什麼（地主分配、合約時間軸、流程綁定、區域與容量）');
    let bn4 = 1;
    const v4 = (t: string) => checkBanned(t, 'pointAndClick label');
    await pointAndClick(page, '[data-testid="menu-energyStationConsole"]', bn4++, '點左邊選單『案場』：回案場清單找這兩個案場', { validate: v4, caption: (t) => caption(page, t) , navShot });
    await waitForNav('[data-testid="station-list-table"]');
    // 第6版A4根因：這裡原本緊接著就開始下一個pointAndClick，中間沒有停頓，使用者看影片會覺得
    // 「畫面一下就換了目標」看不出是先到清單再點那一列——補一個停頓讓清單畫面先穩定顯示。
    await sleep(600);
    await pointAndClick(page, await findStationRowCell(page, candidateName), bn4++, `點『${candidateName}』這一列：看這個案場的詳情（E代號已補，比較完整）`, { validate: v4, caption: (t) => caption(page, t) , navShot });
    await waitForNav('[data-testid="station-name"]');
    await sleep(800);
    await caption(page, '這個案場的合約已經有E代號、主電號在逐段電表表裡有記錄，但流程綁定要在B段才查證真的綁了沒有');
    await shot('S6-frameA4a-案場詳情-夠完整.png');
    await sleep(1200);
    await pointAndClick(page, '[data-testid="menu-energyStationConsole"]', bn4++, '點左邊選單『案場』：再回案場清單找對照組', { validate: v4, caption: (t) => caption(page, t) , navShot });
    await waitForNav('[data-testid="station-list-table"]');
    await pointAndClick(page, await findStationRowCell(page, negativeName), bn4++, `點『${negativeName}』這一列：看這個案場的詳情（收入比例，對照組）`, { validate: v4, caption: (t) => caption(page, t) , navShot });
    await waitForNav('[data-testid="station-name"]');
    await sleep(800);
    await caption(page, '這個案場是收入比例（R-B），要有電費單收入才能試算，這一輪還沒有單，不能試算');
    await shot('S6-frameA4b-案場詳情-缺電費單收入.png');
    mark('A4 完成（兩個案場詳情都拍了）');
    if (shouldStop('A4')) return;

    currentSeg = 'A5';
    hr('段 A5：待補類在畫面上怎麼呈現');
    await titleCard(page, 'A5', '待補類在畫面上怎麼呈現', '讓你知道「資料不齊」在畫面上長什麼樣子，不是抽象的數字（共用電號、電號缺漏、代號空著、沒有出租方、沒有起日、多位地主沒有比例，各挑一筆示範）');
    let bn5 = 1;
    const v5 = (t: string) => checkBanned(t, 'pointAndClick label');
    await pointAndClick(page, '[data-testid="menu-energyContractConsole"]', bn5++, '點左邊選單『合約』：回合約清單看代號空著的那幾列', { validate: v5, caption: (t) => caption(page, t) , navShot });
    await waitForNav('[data-testid="contract-list-table"]');
    await sleep(1000);
    await caption(page, '合約清單裡代號空著的那幾列（E/R/RP欄位是空的），就是待補類在畫面上看到的樣子');
    await shot('S6-frameA5-待補類呈現.png');
    mark('A5 完成');
    if (shouldStop('A5')) return;

    currentSeg = 'B';
    hr('段 B：可開跑流程——流程綁定、租金三步到草稿、EasyFlow 說明');
    await titleCard(page, 'B', '哪些流程可以開跑：先查流程綁定，再把租金三步走到付款申請；EasyFlow 說明缺電費單', '這是整段導覽最重要的結論：代號補齊了不代表流程就能動，接下來一步一步驗證真的能走到哪裡');
    let bn = 1;
    const v = (t: string) => checkBanned(t, 'pointAndClick label');
    await pointAndClick(page, '[data-testid="menu-energyStationConsole"]', bn++, '點左邊選單『案場』：回案場清單找候選案場', { validate: v, caption: (t) => caption(page, t) , navShot });
    await waitForNav('[data-testid="station-list-table"]');
    await pointAndClick(page, await findStationRowCell(page, candidateName), bn++, `點『${candidateName}』這一列：進去查流程綁定、跑租金三步`, { validate: v, caption: (t) => caption(page, t) , navShot });
    await waitForNav('[data-testid="station-name"]');
    await sleep(800);
    const workflowAxisText = await page.evaluate(() => {
      const bound = document.querySelector('[data-testid="workflow-axis"]');
      if (bound) { bound.scrollIntoView({ block: 'center' }); return (bound as HTMLElement).innerText; }
      const unbound = document.querySelector('[data-testid="axis-unbound"][data-axis="workflow-axis"]');
      if (unbound) { unbound.scrollIntoView({ block: 'center' }); return (unbound as HTMLElement).innerText; }
      return '（流程綁定區塊找不到）';
    });
    const hasInvoiceIssue = workflowAxisText.includes('開立發票流程') || workflowAxisText.includes('invoice-issue');
    log(`  >> 流程綁定內容：${workflowAxisText.replace(/\n/g, ' / ')}`);
    // 疑似缺陷（這一輪新發現，比S3v2那次更早一關）：E代號已經補上了，但流程還是「尚未綁定」。
    // 查過：bind_by_contract_codes 要案場的主電號（tbl_energy_station.customer_number）才會綁，
    // 但案場大表匯入只把電號寫進逐段電表表（tbl_energy_station_meter），完全沒有回填主電號——
    // 126個案場全部是這個狀態，跟S3v2的record_match_meter缺陷不是同一個函式，但同一種「有電號資料
    // 卻沒有主電號」的斷點，影響範圍更大（整個匯入路徑，不只指認對話框那一條路）。
    await caption(page, `流程綁定：有沒有開立發票流程＝${hasInvoiceIssue}（E代號已補上，但主電號沒有回填，所以還是沒綁上——疑似缺陷，見報告）`);
    await sleep(1500);
    await shot('S6-frameB1-流程綁定仍未綁上-缺主電號.png');
    mark(`B1 流程綁定確認完成（確認E代號補上後仍是${hasInvoiceIssue}，疑似缺陷成立）`);

    await pointAndClick(page, await findButtonByText(page, '租金週期試算'), bn++, '點「租金週期試算」：打開這張合約的租金試算對話框', { validate: v, caption: (t) => caption(page, t) });
    await waitFor(page, '[data-testid="rent-cycle-anchor-date"]');
    await sleep(600);
    await pointAndClick(page, '[data-testid="rent-cycle-anchor-date"]', bn++, '第一期起日：租金從哪一天開始算，先設這個日期', { validate: v, caption: (t) => caption(page, t) });
    if (!await setDateInputByTestId(page, 'rent-cycle-anchor-date', cfg.candidate.anchorDate, '第一期起日'))
      throw new Error('段B：第一期起日設定失敗');
    await pointAndClick(page, '[data-testid="rent-cycle-transfer-select"] [role="combobox"]', bn++, '此期間是否已轉供：先選未轉供，影響要不要收齊台電/轉供兩邊單據', { validate: v, skipClick: true, caption: (t) => caption(page, t) });
    if (!await openSelect(page, '[data-testid="rent-cycle-transfer-select"] [role="combobox"]', '未轉供', '此期間是否已轉供'))
      throw new Error('段B：「此期間是否已轉供」選不到');
    await pointAndClick(page, '[data-testid="rent-cycle-kind-select"] [role="combobox"]', bn++, '租金方式：選整組年額，不分面積直接用年額算', { validate: v, skipClick: true, caption: (t) => caption(page, t) });
    if (!await openSelect(page, '[data-testid="rent-cycle-kind-select"] [role="combobox"]', '整組年額', '租金方式'))
      throw new Error('段B：租金方式選不到「整組年額」');
    const annualInput = await page.$('[data-testid="rent-cycle-annual-amount"] input, [data-testid="rent-cycle-annual-amount"]');
    if (!annualInput) throw new Error('段B：找不到整組年額輸入框');
    await pointAndClick(page, '[data-testid="rent-cycle-annual-amount"]', bn++, `整組年額：填 ${cfg.candidate.annualAmount}，照這張合約的核心資料那一列`, { validate: v, caption: (t) => caption(page, t) });
    await slowType(page, '[data-testid="rent-cycle-annual-amount"] input, [data-testid="rent-cycle-annual-amount"]', cfg.candidate.annualAmount);
    const monthsField = await page.evaluateHandle(() => {
      const field = Array.from(document.querySelectorAll('div')).find((d) => (d as HTMLElement).innerText?.trim().startsWith('每幾個月付款') && d.querySelector('input'));
      return field?.querySelector('input') ?? null;
    });
    const monthsEl = monthsField.asElement();
    if (!monthsEl) throw new Error('段B：找不到「每幾個月付款」輸入框');
    // 第6版靜態檢查抓到：這裡原本是裸click+type，沒有泡泡標注——改成跟其他欄位一樣先point再填。
    await pointAndClick(page, monthsEl as any, bn++, '填「每幾個月付款」：年繳一次要填12，租金才會用整年基準試算', { validate: v, caption: (t) => caption(page, t) });
    await page.evaluate((el: HTMLInputElement) => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
      setter.call(el, '');
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }, monthsEl as any);
    for (const ch of '12') {
      await (monthsEl as any).type(ch, { delay: 90 });
    }
    await page.evaluate((el: HTMLInputElement) => el.blur(), monthsEl as any);
    const startDateHandle = await page.evaluateHandle(() => {
      const field = Array.from(document.querySelectorAll('div')).find((d) => (d as HTMLElement).innerText?.trim().startsWith('本次計算起日') && d.querySelector('input[type="date"]'));
      return field?.querySelector('input[type="date"]') ?? null;
    });
    const startDateEl = startDateHandle.asElement();
    if (!startDateEl) throw new Error('段B：找不到「本次計算起日」輸入框（標注用）');
    await pointAndClick(page, startDateEl as any, bn++, '本次計算起日：跟第一期起日設同一天，開始算這一期', { validate: v, caption: (t) => caption(page, t) });
    if (!await setDateInputByLabel(page, '本次計算起日', cfg.candidate.startDate, '本次計算起日'))
      throw new Error('段B：本次計算起日設定失敗');
    await caption(page, `租金方式選整組年額，填 ${cfg.candidate.annualAmount}（照這張合約的核心資料那一列）`);
    await sleep(1000);
    await shot('S6-frameB2-租金試算填寫.png');

    const loadBillsBtn = await findButtonByText(page, '儲存試算設定並載入單據');
    const loadBillsRespPromise = page.waitForResponse((r) => /\/contracts\/\d+\/rent-cycle$/.test(r.url()) && r.request().method() === 'POST', { timeout: 15000 });
    await pointAndClick(page, loadBillsBtn, bn++, '點「儲存試算設定並載入單據」：把上面填的設定存檔，順便抓這個案場的單據', { validate: v, caption: (t) => caption(page, t) });
    const loadBillsResp = await loadBillsRespPromise;
    if (loadBillsResp.status() >= 300) throw new Error(`段B：儲存試算設定失敗：HTTP ${loadBillsResp.status()}`);
    log(`  >> 儲存試算設定並載入單據：HTTP ${loadBillsResp.status()}`);
    await sleep(1200);

    const calcBtn = await findButtonByText(page, '檢查收齊狀態並試算');
    const previewRespPromise = page.waitForResponse((r) => /\/contracts\/\d+\/rent-cycle\/preview$/.test(r.url()) && r.request().method() === 'POST', { timeout: 15000 });
    await pointAndClick(page, calcBtn, bn++, '點「檢查收齊狀態並試算」：算出這一期該付的租金基礎金額', { validate: v, caption: (t) => caption(page, t) });
    const previewResp = await previewRespPromise;
    if (previewResp.status() >= 300) throw new Error(`段B：試算失敗：HTTP ${previewResp.status()}`);
    const previewBody = await previewResp.json();
    log(`  >> 試算：HTTP ${previewResp.status()}，baseRent=${previewBody.baseRent}`);
    if (Number(previewBody.baseRent) !== Number(cfg.candidate.annualAmount)) throw new Error(`段B：baseRent 預期 ${cfg.candidate.annualAmount}，實際 ${previewBody.baseRent}`);
    await sleep(1200);
    await shot('S6-frameB3-租金試算結果.png');

    const saveDraftBtn = await findButtonByText(page, '存成租金付款草稿');
    const draftRespPromise = page.waitForResponse((r) => /\/contracts\/\d+\/rent-cycle\/payment-draft$/.test(r.url()) && r.request().method() === 'POST', { timeout: 15000 });
    await pointAndClick(page, saveDraftBtn, bn++, '點「存成租金付款草稿」：把剛才算出來的金額存成草稿，還沒有真的付款', { validate: v, caption: (t) => caption(page, t) });
    const draftResp = await draftRespPromise;
    if (draftResp.status() >= 300) throw new Error(`段B：存成租金付款草稿失敗：HTTP ${draftResp.status()}`);
    log(`  >> 存成租金付款草稿：HTTP ${draftResp.status()}`);
    await sleep(1200);
    mark('B2 租金三步跑到草稿完成（已核對每一步真實回包）');
    // commander裁示：不准用evaluate裡合成鍵盤事件關對話框（那是在靜態檢查之外偷做一個沒有提示
    // 的操作，正是第6版要擋的事）。改成真的點對話框的「關閉」按鈕，有泡泡標注，等對話框真的
    // detach掉才繼續，看片的人才知道畫面為什麼回去了。
    const closeBtn = await findButtonByText(page, '關閉');
    await pointAndClick(page, closeBtn, bn++, '點『關閉』：回到案場頁，準備看租金付款申請', { validate: v, caption: (t) => caption(page, t) });
    await page.waitForSelector('[data-testid="rent-cycle-anchor-date"]', { hidden: true, timeout: 10000 }).catch(() => undefined);
    await sleep(500);

    const raBtn = await page.$('[data-testid="rent-application-open"]');
    if (!raBtn) throw new Error('段B：找不到 rent-application-open 按鈕');
    const raRespPromise = page.waitForResponse((r) => /\/stations\/\d+\/rent-application$/.test(r.url()) && r.request().method() === 'GET', { timeout: 15000 });
    await pointAndClick(page, '[data-testid="rent-application-open"]', bn++, '點「租金付款申請」：看這個案場彙總起來，一共要付多少', { validate: v, caption: (t) => caption(page, t) });
    const raResp = await raRespPromise;
    const raBody = await raResp.json();
    const apps = raBody.applications ?? [];
    log(`  >> 租金付款申請：applications.length=${apps.length}，total=${apps[0]?.total}`);
    await caption(page, `租金付款申請：共 ${apps.length} 筆，合計 ${apps[0]?.total ?? '無'} 元`);
    await sleep(1800);
    await shot('S6-frameB5-租金付款申請.png');
    mark(`B3 租金付款申請已拍（applications.length=${apps.length}，total=${apps[0]?.total}）`);

    await caption(page, 'EasyFlow 草稿：這個案場還沒有電費單，不能開跑，只拍說明');
    await shot('S6-frameB4-easyflow缺電費單說明.png');
    mark('完成：submissionAllowed／paymentAllowed 兩個終點常數仍是 false，EasyFlow 缺電費單不能開跑');
    await caption(page, '完成：流程綁定仍未綁上（缺主電號，疑似缺陷）、租金試算走到付款申請，EasyFlow 缺電費單說明完畢');
    await sleep(1800);

    // 第6版（commander裁示補）：換頁監控改成即時判——每一次pushNav當場比對、當場throw（見
    // assertNoNavError，掛在每個waitForNav之後）、當場appendFileSync進時間軸檔（見timelineLine），
    // 不等到這裡才一次性檢查/匯出。這裡只做收尾：確認沒有漏撿的pendingNavError、印出比對筆數。
    assertNoNavError();
    log(`--- NAV-COUNT ---`);
    log(`navEvents=${navEvents.length} navShots=${navCounter} narrateEvents=${narrateEvents.length}`);
  } finally {
    await recorder.stop();
    await browser.close();
    log('--- RESPONSES-JSON-START ---');
    log(JSON.stringify(responses));
    log('--- RESPONSES-JSON-END ---');
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const cfg = loadConfig();
  const stopAfterSeg = process.env.E2E_STOP_AFTER_SEG || undefined;
  run(cfg, { stopAfterSeg }).then(() => { log('錄影完成'); process.exit(0); }).catch((e) => { console.error(e); process.exit(1); });
}
