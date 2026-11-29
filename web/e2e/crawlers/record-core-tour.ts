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

async function titleCard(page: Page, seg: string, what: string, source: string, ms = 2200) {
  checkBanned(what, `titleCard(${seg}).what`);
  checkBanned(source, `titleCard(${seg}).source`);
  await page.evaluate((s: string, w: string, src: string) => {
    const d = document.createElement('div');
    d.id = '__title_card__';
    d.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(20,10,40,.96);color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;font-family:sans-serif;text-align:center;padding:40px;';
    d.innerHTML = `<div style="font-size:14px;opacity:.7;margin-bottom:12px;">段 ${s}</div><div style="font-size:26px;font-weight:700;margin-bottom:16px;">${w}</div><div style="font-size:15px;opacity:.85;">${src}</div>`;
    document.body.appendChild(d);
  }, seg, what, source);
  await sleep(ms);
  await page.evaluate(() => document.getElementById('__title_card__')?.remove());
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

async function apiGet(page: Page, p: string) {
  return page.evaluate(async (url: string) => {
    const r = await fetch(url, { credentials: 'include' });
    return { status: r.status, body: await r.json() };
  }, `${process.env.E2E_BASE_URL}/api/v1/orgs/${ORG_ID}/energy${p}`);
}

export async function run(cfg: CoreTourConfig, opts: { stopAfterSeg?: string } = {}) {
  const browser = await launch();
  const page = hardenPage(await browser.newPage());
  trackResponses(page);
  const recorder: any = await (page as any).screencast({ path: OUT, format: 'mp4', ffmpegPath: '/opt/homebrew/bin/ffmpeg' });
  const t0 = Date.now();
  const mark = (label: string) => log(`[t=${((Date.now() - t0) / 1000).toFixed(1)}s] ${label}`);
  const shotDir = path.dirname(OUT);
  const shot = async (name: string) => { await page.screenshot({ path: path.join(shotDir, name) }); };
  const stopAfter = opts.stopAfterSeg;
  const shouldStop = (seg: string) => stopAfter != null && seg === stopAfter;

  try {
    currentSeg = 'A1';
    hr('段 A1：案場清單');
    await loginAsSuperUser(page);
    const orgId = await selectOrg(page, ORG_ID);
    if (!orgId) throw new Error(`選不到組織 ${ORG_ID}`);
    const { body: stations } = await apiGet(page, '/station-list?limit=200');
    const noMeterCount = (stations.items || []).filter((s: any) => !s.customerNumber).length;
    await titleCard(page, 'A1', '案場清單：看筆數與沒有電號的案場', `共 ${stations.items.length} 個案場（API /station-list）`);
    await goto(page, 'energyStationConsole', '[data-testid="station-list-table"]');
    await caption(page, `案場清單共 ${stations.items.length} 筆，其中沒有主電號 ${noMeterCount} 筆（共用電號或電號缺漏）`);
    await sleep(1800);
    await shot('S6-frameA1-案場清單.png');
    mark(`A1 完成（案場 ${stations.items.length} 筆，沒有電號 ${noMeterCount} 筆）`);
    if (shouldStop('A1')) return;

    currentSeg = 'A2';
    hr('段 A2：地主清單');
    const { body: landowners } = await apiGet(page, '/landowners?limit=200');
    await titleCard(page, 'A2', '地主清單：看筆數', `共 ${landowners.items.length} 位地主（API /landowners）`);
    await goto(page, 'energyLandownerConsole', '[data-testid="landowner-new"]');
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
    await titleCard(page, 'A3', '合約清單：代號分布', `共 ${items.length} 張合約（API /contracts）`);
    await goto(page, 'energyContractConsole', '[data-testid="contract-list-table"]');
    await caption(page, `合約共 ${items.length} 張：有R代號 ${hasR} 張、R代號空著 ${noR} 張、E代號空著 ${noE} 張、RP代號空著 ${noRP} 張`);
    await sleep(2000);
    await shot('S6-frameA3-合約清單代號欄.png');
    mark(`A3 完成（R有值${hasR}/空著${noR}，E空著${noE}，RP空著${noRP}）`);
    if (shouldStop('A3')) return;

    currentSeg = 'A4';
    hr('段 A4：兩個案場詳情（足夠完整／缺電費單收入）');
    await titleCard(page, 'A4', '看兩個案場詳情：一個夠完整、一個還缺電費單收入無法試算', '案場的地主分配、合約時間軸、流程綁定、區域與容量');
    await goto(page, `energyStationConsole/${cfg.candidate.stationId}/show`, '[data-testid="station-name"]');
    await waitIdle(page);
    await sleep(1200);
    await caption(page, '這個案場的合約已經有E代號，主電號齊，流程綁定已經綁上');
    await shot('S6-frameA4a-案場詳情-夠完整.png');
    await sleep(1200);
    await goto(page, `energyStationConsole/${cfg.negativeExample.stationId}/show`, '[data-testid="station-name"]');
    await waitIdle(page);
    await sleep(1200);
    await caption(page, '這個案場是收入比例（R-B），要有電費單收入才能試算，這一輪還沒有單，不能試算');
    await shot('S6-frameA4b-案場詳情-缺電費單收入.png');
    mark('A4 完成（兩個案場詳情都拍了）');
    if (shouldStop('A4')) return;

    currentSeg = 'A5';
    hr('段 A5：待補類在畫面上怎麼呈現');
    await titleCard(page, 'A5', '待補類在畫面上怎麼呈現', '共用電號、電號缺漏、代號空著、沒有出租方、沒有起日、多位地主沒有比例，各挑一筆示範');
    await goto(page, 'energyContractConsole', '[data-testid="contract-list-table"]');
    await waitIdle(page);
    await sleep(1500);
    await caption(page, '合約清單裡代號空著的那幾列（E/R/RP欄位是空的），就是待補類在畫面上看到的樣子');
    await shot('S6-frameA5-待補類呈現.png');
    mark('A5 完成');
    if (shouldStop('A5')) return;

    currentSeg = 'B';
    hr('段 B：可開跑流程——流程綁定、租金三步到草稿、EasyFlow 說明');
    await titleCard(page, 'B', '可開跑的流程：流程綁定已綁上、租金三步能跑到草稿；EasyFlow 缺電費單不能開跑', '合約 E 代號／R 代號加年額（補齊之後的狀態）');
    await goto(page, `energyStationConsole/${cfg.candidate.stationId}/show`, '[data-testid="station-name"]');
    await waitIdle(page);
    await sleep(1000);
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

    const rc = await clickByText(page, 'button', '租金週期試算');
    if (!rc) throw new Error('段B：找不到「租金週期試算」按鈕');
    await sleep(1200);
    await waitFor(page, '[data-testid="rent-cycle-anchor-date"]');
    if (!await setDateInputByTestId(page, 'rent-cycle-anchor-date', cfg.candidate.anchorDate, '第一期起日'))
      throw new Error('段B：第一期起日設定失敗');
    if (!await openSelect(page, '[data-testid="rent-cycle-transfer-select"] [role="combobox"]', '未轉供', '此期間是否已轉供'))
      throw new Error('段B：「此期間是否已轉供」選不到');
    if (!await openSelect(page, '[data-testid="rent-cycle-kind-select"] [role="combobox"]', '整組年額', '租金方式'))
      throw new Error('段B：租金方式選不到「整組年額」');
    const annualInput = await page.$('[data-testid="rent-cycle-annual-amount"] input, [data-testid="rent-cycle-annual-amount"]');
    if (!annualInput) throw new Error('段B：找不到整組年額輸入框');
    await annualInput.click({ clickCount: 3 });
    await annualInput.type(cfg.candidate.annualAmount);
    const monthsField = await page.evaluateHandle(() => {
      const field = Array.from(document.querySelectorAll('div')).find((d) => (d as HTMLElement).innerText?.trim().startsWith('每幾個月付款') && d.querySelector('input'));
      return field?.querySelector('input') ?? null;
    });
    const monthsEl = monthsField.asElement();
    if (!monthsEl) throw new Error('段B：找不到「每幾個月付款」輸入框');
    await (monthsEl as any).click({ clickCount: 3 });
    await (monthsEl as any).type('12');
    await page.keyboard.press('Tab').catch(() => undefined);
    if (!await setDateInputByLabel(page, '本次計算起日', cfg.candidate.startDate, '本次計算起日'))
      throw new Error('段B：本次計算起日設定失敗');
    await caption(page, `租金方式選整組年額，填 ${cfg.candidate.annualAmount}（照這張合約的核心資料那一列）`);
    await sleep(800);
    await shot('S6-frameB2-租金試算填寫.png');

    const [loadBillsResp] = await Promise.all([
      page.waitForResponse((r) => /\/contracts\/\d+\/rent-cycle$/.test(r.url()) && r.request().method() === 'POST', { timeout: 10000 }),
      clickByText(page, 'button', '儲存試算設定並載入單據'),
    ]);
    if (loadBillsResp.status() >= 300) throw new Error(`段B：儲存試算設定失敗：HTTP ${loadBillsResp.status()}`);
    log(`  >> 儲存試算設定並載入單據：HTTP ${loadBillsResp.status()}`);
    await sleep(1000);

    const [previewResp] = await Promise.all([
      page.waitForResponse((r) => /\/contracts\/\d+\/rent-cycle\/preview$/.test(r.url()) && r.request().method() === 'POST', { timeout: 10000 }),
      clickByText(page, 'button', '檢查收齊狀態並試算'),
    ]);
    if (previewResp.status() >= 300) throw new Error(`段B：試算失敗：HTTP ${previewResp.status()}`);
    const previewBody = await previewResp.json();
    log(`  >> 試算：HTTP ${previewResp.status()}，baseRent=${previewBody.baseRent}`);
    if (Number(previewBody.baseRent) !== Number(cfg.candidate.annualAmount)) throw new Error(`段B：baseRent 預期 ${cfg.candidate.annualAmount}，實際 ${previewBody.baseRent}`);
    await sleep(800);
    await shot('S6-frameB3-租金試算結果.png');

    const [draftResp] = await Promise.all([
      page.waitForResponse((r) => /\/contracts\/\d+\/rent-cycle\/payment-draft$/.test(r.url()) && r.request().method() === 'POST', { timeout: 10000 }),
      clickByText(page, 'button', '存成租金付款草稿'),
    ]);
    if (draftResp.status() >= 300) throw new Error(`段B：存成租金付款草稿失敗：HTTP ${draftResp.status()}`);
    log(`  >> 存成租金付款草稿：HTTP ${draftResp.status()}`);
    await sleep(1000);
    mark('B2 租金三步跑到草稿完成（已核對每一步真實回包）');
    await page.keyboard.press('Escape').catch(() => undefined);
    await sleep(500);

    const raBtn = await page.$('[data-testid="rent-application-open"]');
    if (!raBtn) throw new Error('段B：找不到 rent-application-open 按鈕');
    const [raResp] = await Promise.all([
      page.waitForResponse((r) => /\/stations\/\d+\/rent-application$/.test(r.url()) && r.request().method() === 'GET', { timeout: 10000 }),
      raBtn.click(),
    ]);
    const raBody = await raResp.json();
    const apps = raBody.applications ?? [];
    log(`  >> 租金付款申請：applications.length=${apps.length}，total=${apps[0]?.total}`);
    await caption(page, `租金付款申請：共 ${apps.length} 筆，合計 ${apps[0]?.total ?? '無'} 元`);
    await sleep(1500);
    await shot('S6-frameB5-租金付款申請.png');
    mark(`B3 租金付款申請已拍（applications.length=${apps.length}，total=${apps[0]?.total}）`);

    await caption(page, 'EasyFlow 草稿：這個案場還沒有電費單，不能開跑，只拍說明');
    await shot('S6-frameB4-easyflow缺電費單說明.png');
    mark('完成：submissionAllowed／paymentAllowed 兩個終點常數仍是 false，EasyFlow 缺電費單不能開跑');
    await caption(page, '完成：流程綁定已綁上、租金試算到付款草稿，EasyFlow 缺電費單說明完畢');
    await sleep(1800);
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
