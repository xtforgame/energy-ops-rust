/* eslint-disable no-console, no-await-in-loop */
/*
全流程有說明版導覽片：全站 UI 重構第 2 批（卡 20261216-0757-ui-phase2-sitewide）。

沿用 record-site-lanes.ts 的說明版做法：
- 每段先放標題卡（這段要做什麼、為什麼要看），再操作。
- 每次點擊先畫紅框＋編號泡泡，停 1.5～2 秒才點（narrate.ts），底部字幕同步說明。
- 登入、選組織之後禁止用網址換頁，只能點左側選單、清單列或畫面上的按鈕（check-narrated.mjs 靜態檢查）。

走完的流程：
1. 4 群側欄。
2. 5 步案場 Wizard：建假案場＋假電號 → 建假地主 → 假合約（R-B 卡片、電費代號、付款方式）→ 租金規則草稿 → EasyFlow 總覽 → 完成並查看案場。
3. 送件頁上傳本片自畫的假電費單 PDF。
4. 開 MPW70 全視窗 OCR 校對工作台，核對原檔與欄位並送審。
5. 走訪日常作業：我的工作（開抽屜看剛送審的那張）、電費單、流程單（含詳情）、EasyFlow 交接。
6. 走訪主檔：受款對象（含詳情頁籤）、合約。
7. 走訪報表與設定：報表、公槽歸檔、行事曆、儀表板、提醒設定、通知。

紅線（BmainR1E）：
- 只用隔離測試庫（EO_DEMO_SEED=1；錄影前把 seed 自帶的案場、地主、合約軟刪）與本片自建的假資料：
  「示範漁電案場 Z」、假電號 DEMO-Z-0001、「示範地主乙（測試）」、合約 DEMO-TOUR-001、自畫的「DEMO ELECTRICITY BILL - FAKE DATA」PDF。
- 本機的假辨識服務（fake-tpr）回的是真範本的辨識值，本片不用它：上傳後由「外部辨識管線回寫」介面
  （POST /ingest-items/:id/recognition）送入假單自己的值與座標。字幕會講明。
- 不需要任何外部真檔；程式、字幕、畫面都不出現真實客戶的案場名、地主名、電號、金額明細或帳密。
- 帳密不進 repo：E2E_DEMO_EMAIL／E2E_DEMO_PASSWORD 由環境變數給（隔離測試庫的示範帳號）。

環境變數：
- E2E_BASE_URL、E2E_ORG_ID（示範組織 id；prep 之後沒有案場，要明給）、E2E_DEMO_EMAIL、E2E_DEMO_PASSWORD
- S3_OUT：輸出原始錄影；之後用 ffmpeg 轉成 H.264／yuv420p／+faststart
- SHOTS_DIR：關鍵畫面截圖與自畫假單 PDF 的資料夾，預設是 S3_OUT 所在的資料夾
*/
import { sleep, log, launch, hardenPage, waitFor, waitIdle, loginAs, selectOrg } from '../lib/energyOpsHarness.ts';
import { openSelect, pickMultiOption, setDateInputByTestId } from './record-real-run.ts';
import { pointAndClick, slowType, narrateEvents } from './lib/narrate.ts';
import type { ElementHandle, Page } from 'puppeteer';
import fs from 'node:fs';
import path from 'node:path';

const OUT = process.env.S3_OUT || path.resolve('full-tour.mp4');
const SHOTS = process.env.SHOTS_DIR || path.dirname(OUT);
const ORG_ID = Number(process.env.E2E_ORG_ID || '0');
const EMAIL = process.env.E2E_DEMO_EMAIL || '';
const PASSWORD = process.env.E2E_DEMO_PASSWORD || '';

/** 本片自建的示範資料（全部是假值）。 */
const SITE = '示範漁電案場 Z';
const METER = 'DEMO-Z-0001';
const OWNER = '示範地主乙（測試）';
const CONTRACT_NO = 'DEMO-TOUR-001';
const SEARCH = '示範漁電案場 Z';
const PDF_NAME = 'demo-fake-bill-full-tour.pdf';

/* ───────────── 自畫的假電費單（595×842 pt，Helvetica；數字全假） ───────────── */
const PAGE_W = 595; const PAGE_H = 842;
const FIELDS: Array<[string, string, string, number, number, number]> = [
  ['accountNumber', 'Customer No.', METER, 300, 700, 16],
  ['billingStartDate', 'Period from', '2026-10-01', 300, 660, 14],
  ['billingEndDate', 'Period to', '2026-10-31', 300, 630, 14],
  ['purchaseKwh', 'Purchase kWh', '12,345', 300, 560, 14],
  ['purchaseEnergyFee', 'Purchase fee (TWD)', '54,321', 300, 520, 18],
  ['billNumber', 'Bill No.', 'DEMO-TOUR-0001', 300, 470, 14],
  ['dueDate', 'Due date', '2026-11-20', 300, 440, 14],
];
const textW = (t: string, size: number) => [...t].reduce((w, c) => w + (/[0-9]/.test(c) ? 0.556 : c === '-' || c === ',' ? 0.333 : /[A-Z]/.test(c) ? 0.68 : 0.5), 0) * size;

function fakeBillPdf(): Buffer {
  const esc = (t: string) => t.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const parts = [
    '1 w 0.5 0.5 0.5 RG 40 40 515 762 re S',
    'BT /F1 22 Tf 60 770 Td (DEMO ELECTRICITY BILL - FAKE DATA) Tj ET',
    'BT /F1 10 Tf 60 750 Td (Card ui-phase2-sitewide full tour. Not a real bill. No real customer data.) Tj ET',
  ];
  for (const [, label, v, x, y, size] of FIELDS) {
    parts.push(`BT /F1 12 Tf 70 ${y} Td (${esc(label)}) Tj ET`);
    parts.push(`BT /F1 ${size} Tf ${x} ${y} Td (${esc(v)}) Tj ET`);
  }
  for (let i = 0; i < 24; i += 1) parts.push(`BT /F1 7 Tf 60 ${400 - i * 11} Td (Fine print line ${i + 1}: demo tariff note 0.${1000 + i * 37} TWD per kWh, sample only.) Tj ET`);
  const content = parts.join('\n');
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>`,
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n'; const off: number[] = [];
  objs.forEach((b, i) => { off.push(Buffer.byteLength(pdf, 'binary')); pdf += `${i + 1} 0 obj\n${b}\nendobj\n`; });
  const x = Buffer.byteLength(pdf, 'binary');
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  off.forEach((o) => { pdf += `${String(o).padStart(10, '0')} 00000 n \n`; });
  pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
  return Buffer.from(pdf, 'binary');
}

/** 外部辨識管線要回寫的結果：值就是上面畫的字，座標照畫字的位置算（原檔預覽上框得準）。 */
function fakeRecognition() {
  const fields: Record<string, unknown> = {};
  for (const [key, , v, x, y, size] of FIELDS) {
    const pad = 3;
    fields[key] = {
      value: /Kwh|Fee/.test(key) ? Number(v.replace(/,/g, '')) : v,
      rawValue: v,
      status: 'pdf_text',
      evidence: {
        pageNumber: 1, region: 'demo', rawText: v, source: 'pdf_text',
        box: { x: (x - pad) / PAGE_W, y: (PAGE_H - y - size * 0.95 - pad) / PAGE_H, width: (textW(v, size) + pad * 2) / PAGE_W, height: (size * 1.25 + pad * 2) / PAGE_H },
      },
    };
  }
  return {
    sourceFileId: 'demo-full-tour', sourceFileName: PDF_NAME, status: 'succeeded', issues: [],
    record: { templateId: 'renewable_purchase', extractionMethod: 'pdf_text', reviewStatus: 'needs_review', fields },
  };
}

/* ───────────── 畫面上的說明層（overlay，不改產品碼） ───────────── */
async function titleCard(page: Page, seg: string, what: string, why: string, ms = 3800) {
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

/** 某個 testid 的列裡、innerText 含 name 的那一列裡的元素（找不到就丟錯，不默默跳過）。 */
async function inRow(page: Page, rowTestId: string, name: string, selector: string): Promise<ElementHandle<Element>> {
  const h = await page.evaluateHandle((rt: string, t: string, sel: string) => {
    const row = Array.from(document.querySelectorAll(`[data-testid="${rt}"]`))
      .find((r) => (r as HTMLElement).innerText.includes(t) && (r as HTMLElement).getBoundingClientRect().height > 0);
    if (!row) return null;
    return sel ? row.querySelector(sel) : row;
  }, rowTestId, name, selector);
  const el = h.asElement();
  if (!el) throw new Error(`找不到「${name}」那一列（${rowTestId}）的 ${selector || '列本身'}`);
  return el as ElementHandle<Element>;
}

/** 依欄名找下拉（MUI Select），先標注再交給 openSelect 開與選。 */
async function comboByLabel(page: Page, label: string): Promise<{ el: ElementHandle<Element>; sel: string }> {
  const combo = await page.evaluateHandle((l: string) => Array.from(document.querySelectorAll('[role="combobox"]'))
    .find((e) => e.closest('.MuiFormControl-root')?.querySelector('label')?.textContent?.includes(l)) ?? null, label);
  const el = combo.asElement() as ElementHandle<Element> | null;
  if (!el) throw new Error(`找不到下拉「${label}」`);
  const id = await el.evaluate((e) => { const x = `__combo_${Date.now()}`; e.setAttribute('data-demo', x); return x; });
  return { el, sel: `[data-demo="${id}"]` };
}

export async function run() {
  if (!EMAIL || !PASSWORD) throw new Error('要給 E2E_DEMO_EMAIL／E2E_DEMO_PASSWORD（隔離測試庫的示範帳號）');
  if (!ORG_ID) throw new Error('要給 E2E_ORG_ID（示範組織 id）');
  fs.mkdirSync(SHOTS, { recursive: true });
  const pdfPath = path.join(SHOTS, PDF_NAME);
  fs.writeFileSync(pdfPath, fakeBillPdf());

  const browser = await launch();
  const page = hardenPage(await browser.newPage());
  await page.setViewport({ width: 1440, height: 900 });
  const recorder: any = await (page as any).screencast({ path: OUT, format: 'mp4', ffmpegPath: process.env.FFMPEG || '/opt/homebrew/bin/ffmpeg' });
  const t0 = Date.now();
  const mark = (s: string) => log(`[t=${((Date.now() - t0) / 1000).toFixed(1)}s] ${s}`);
  const shot = async (name: string) => page.screenshot({ path: path.join(SHOTS, name) });
  let n = 1;
  const say = (t: string) => caption(page, t);
  const point = (target: string | ElementHandle<Element>, label: string) => pointAndClick(page, target, n++, label, { skipClick: true, caption: say });
  const click = (target: string | ElementHandle<Element>, label: string) => pointAndClick(page, target, n++, label, { caption: say });
  // harness 的 waitFor 逾時只回 false；這裡等不到就先存一張畫面再丟錯，方便查原因。
  const need = async (sel: string, ms = 15000) => { if (!await waitFor(page, sel, ms)) { await shot(`T-ERR-${sel.replace(/[^a-z-]/g, '')}.png`); throw new Error(`等不到 ${sel}`); } };
  const has = (sel: string, ms = 8000) => waitFor(page, sel, ms);
  const pick = async (label: string, option: string, why: string) => {
    const { el, sel } = await comboByLabel(page, label);
    await pointAndClick(page, el, n++, why, { skipClick: true, caption: say });
    if (!await openSelect(page, sel, option, label)) throw new Error(`下拉「${label}」選不到「${option}」`);
  };
  const pickMulti = async (label: string, option: string, why: string) => {
    const { el, sel } = await comboByLabel(page, label);
    await pointAndClick(page, el, n++, why, { skipClick: true, caption: say });
    if (!await pickMultiOption(page, sel, option, label, 'wizard-stepper')) throw new Error(`多選「${label}」選不到「${option}」`);
  };
  /** 展開側欄某一群（已展開就不動）。 */
  const openGroup = async (key: string, why: string) => {
    const open = await page.evaluate((k: string) => document.querySelector(`[data-testid="menu-group-${k}"]`)?.getAttribute('aria-expanded'), key);
    if (open !== 'true') { await click(`[data-testid="menu-group-${key}"]`, why); await sleep(500); }
  };
  try {
    await loginAs(page, EMAIL, PASSWORD);
    if (!await selectOrg(page, ORG_ID)) throw new Error(`選不到組織 ${ORG_ID}`);
    (page as any).goto = async () => { throw new Error('登入後不准用網址換頁，要點左邊選單或清單列'); };

    await titleCard(page, '開場', '全流程導覽：從建檔到送審，再走一遍全站', '本片無聲，錄在本機全新隔離測試庫；畫面上的案場、地主、電號、合約編號與電費單都是本片自建的示範假資料。<br>依序看：4 群側欄 → 5 步建檔 Wizard → 上傳電費單 → 全視窗校對送審 → 日常作業 → 主檔 → 報表與設定。', 5600);

    // ── 1. 4 群側欄 ──
    await titleCard(page, '第 1 段', '左側導覽：4 群', '「日常作業」「案場與主檔」每天要用，預設展開；「報表與追蹤」「系統與設定」預設收合，點標題才展開，展開狀態會記住。');
    await point('[data-testid="menu-group-daily-wrap"]', '日常作業：我的工作、送件、電費單、EasyFlow 交接');
    await point('[data-testid="menu-group-masters-wrap"]', '案場與主檔：建檔工作、案場、受款對象、合約');
    await point('[data-testid="menu-group-reports"]', '報表與追蹤、系統與設定：預設收合，等一下會展開走訪');
    await shot('T-01-四群側欄.png'); mark('1 側欄');

    // ── 2. 5 步 Wizard ──
    await titleCard(page, '第 2 段', '新增案場：5 步直線 Wizard', '案場與電號 → 地主與分配 → 合約與類型範本 → 租金規則 → EasyFlow 與總覽。<br>每一步「儲存並下一步」存完就落庫；頂部 Stepper 永遠看得到全局。');
    await click('[data-testid="menu-energyStationConsole"]', '點左側「案場」');
    await need('[data-testid="station-page-header"]');
    await point('[data-testid="station-page-header"]', '統一頁首：標題、兩條線總數，右側是篩選與「新增案場」');
    await click('[data-testid="station-new"]', '點「新增案場」');
    await need('[data-testid="wizard-stepper"]');
    await point('[data-testid="wizard-stepper"]', '5 步 Stepper：目前在第 1 步');
    await point('[data-testid="newsite-name"]', 'Step 1：案場名稱（示範假名）');
    await slowType(page, '[data-testid="newsite-name"]', SITE);
    await point('[data-testid="newsite-customerNumber"]', '電號必填且唯一（示範假電號）');
    await slowType(page, '[data-testid="newsite-customerNumber"]', METER);
    await shot('T-02a-Wizard第1步.png');
    await click('[data-testid="newsite-save"]', '儲存並下一步 →');
    await need('[data-testid="landowner-search"]');
    await point('[data-testid="wizard-step-1"]', 'Step 1 打勾；現在是 Step 2：地主與分配');
    await point('[data-testid="landowner-search"]', '先搜尋既有地主（防重複），找不到就在這裡直接新建');
    await slowType(page, '[data-testid="landowner-search"]', OWNER);
    await sleep(900);
    await pick('新地主類型', '個人', '新地主只問類型：個人');
    await click('[data-testid="landowner-add-new"]', `建新地主「${OWNER}」；只有一位時自動分配 100%`);
    await sleep(600);
    await click('[data-testid="landowner-save"]', '儲存並下一步 →');
    await need('[data-testid="contract-rent-code"]');
    await point('[data-testid="task-known"]', 'Step 3：案場與地主自動帶入');
    await click('[data-testid="contract-rent-card-R-B"]', '租金類型選 R-B 售電收入比例（示範）');
    await point('[data-testid="contract-no"]', '合約編號（示範假編號）');
    await slowType(page, '[data-testid="contract-no"]', CONTRACT_NO);
    await point('[data-testid="contract-valid-from"]', '合約起日（示範值）');
    if (!await setDateInputByTestId(page, 'contract-valid-from', '2026-01-01', '合約起日')) throw new Error('起日填不進去');
    await click('[data-testid="task-more"] > summary', '展開「更多合約設定（選填）」：電費代號、付款方式、租約影本');
    await sleep(500);
    await pickMulti('電費代號', 'E-A', '電費代號 E-A 台電開票：綁上之後流程才知道怎麼走');
    await pick('付款方式', 'RP-4', '付款方式 RP-4 個人地主');
    await shot('T-02b-Wizard第3步合約.png');
    await click('[data-testid="contract-save"]', '儲存並下一步 →');
    await need('[data-testid="rr-progress"]', 20000);
    await point('[data-testid="rr-progress"]', 'Step 4：和租金規則頁同一套 3 階段表單');
    await point('[data-testid="rr-input-percent"]', '租金比例（%）：示範值');
    await slowType(page, '[data-testid="rr-input-percent"]', '8');
    await point('[data-testid="rr-field-taxMode"]', '稅額處理也在這一步；條款還沒核對完就先存草稿');
    await shot('T-02c-Wizard第4步租金規則.png');
    await click('[data-testid="rr-save-draft"]', '先存待確認 →');
    await need('[data-testid="task-easyflow"]', 20000);
    await point('[data-testid="wizard-readiness"]', 'Step 5：電費線、租金線的最新就緒摘要');
    await click('[data-testid="wizard-skip"]', 'EasyFlow 預設是選填：略過，直接完成');
    await need('[data-testid="wizard-finish"]');
    await point('[data-testid="wizard-finish"]', '收尾：建檔進度與兩條線');
    await click('[data-testid="wizard-open-station"]', '完成並查看案場');
    await need('[data-testid="station-hero"]');
    await point('[data-testid="station-hero"]', '案場詳情英雄卡：名稱、狀態、建檔進度、電號');
    await point('[data-testid="station-lanes"]', '電費線｜租金線：現在能不能跑、缺什麼');
    await shot('T-02d-案場詳情.png'); mark('2 Wizard');

    // ── 3. 送件：上傳自畫假單 ──
    await titleCard(page, '第 3 段', '送件：上傳電費單', '示範環境收不到信，改用手動上傳。<br>上傳的是本片自己畫的假電費單（DEMO ELECTRICITY BILL - FAKE DATA），電號就是剛剛建的示範假電號。');
    await click('[data-testid="menu-energyIngestConsole"]', '點左側「送件」');
    await need('[data-testid="ingest-page-header"]');
    await point('[data-testid="ingest-page-header"]', '統一頁首：送件批次數與待處理批數');
    await point('[data-testid="intake-dropzone"]', '上傳區：拖檔進來，或按「新增送件」選檔');
    await point('[data-testid="ingest-new"]', '選檔（示範假單 PDF）');
    const input = await page.$('[data-testid="intake-file-input"]');
    if (!input) throw new Error('找不到上傳欄位');
    await (input as ElementHandle<HTMLInputElement>).uploadFile(pdfPath);
    await need('[data-testid="intake-item"]', 30000);
    const batchMatch = /energyIngestConsole\/(\d+)/.exec(page.url());
    if (!batchMatch) throw new Error(`上傳後沒進批次頁：${page.url()}`);
    const batchId = Number(batchMatch[1]);
    await point('[data-testid="intake-item"]', '上傳完成，進到這一批的頁面');
    mark(`3 上傳 batch=${batchId}`);

    // 外部辨識管線回寫（假辨識服務回的是真範本的值，本片不用它）
    await titleCard(page, '第 3 段（續）', '辨識結果：由外部辨識管線回寫', '示範環境沒有接真的辨識服務。<br>這一步由錄影腳本扮演「外部辨識管線」，把這張假單自己的欄位值與位置回寫給系統（正式環境由辨識服務自動完成）。', 1500);
    const supplied = await page.evaluate(async (bid: number, ocr: unknown) => {
      const E = `/api/v1/orgs/${(window as any).__demoOrgId}/energy`;
      const until = Date.now() + 30000;
      let itemId: number | null = null; let status = '';
      while (Date.now() < until) {
        const b = await (await fetch(`${E}/ingest-batches/${bid}`, { credentials: 'include' })).json();
        const it = (b.items ?? [])[0];
        // 上傳完成（有 attachment）就回寫；假辨識服務在環境腳本裡設成一直「處理中」，不會先把它標成失敗。
        if (it && it.status !== 'uploading') { itemId = it.id; status = it.status; break; }
        await new Promise((r) => setTimeout(r, 1000));
      }
      if (!itemId) return { ok: false, status, itemId };
      const r = await fetch(`${E}/ingest-items/${itemId}/recognition`, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ocrRaw: ocr }) });
      return { ok: r.ok, http: r.status, before: status, itemId };
    }, batchId, fakeRecognition());
    log(`  >> 外部管線回寫：${JSON.stringify(supplied)}`);
    if (!supplied.ok) throw new Error(`回寫辨識結果失敗：${JSON.stringify(supplied)}`);
    await sleep(1500);
    await click('[data-testid="ingest-back"]', '回送件清單：這一批已辨識完成');
    await need('[data-testid="batch-row"]');
    await point('[data-testid="ingest-batches"]', '送件批次卡：還有待處理的批次標金色，篩選膠囊可只看待處理');
    await shot('T-03-送件清單.png');
    await click('[data-testid="batch-open"]', '點「繼續處理」進這一批');
    await need('[data-testid="intake-review"]', 20000);

    // ── 4. MPW70 全視窗校對工作台 ──
    await titleCard(page, '第 4 段', '全視窗校對工作台（MPW70）', '左邊是原檔，右邊是辨識出來的欄位；點欄位，原檔上會框出它的位置。<br>核對無誤就送審。');
    await click('[data-testid="intake-review"]', '點「校對」開全視窗工作台');
    await need('[data-testid="ingest-workspace-header"]', 20000);
    await sleep(1200);
    await point('[data-testid="ingest-workspace-header"]', '工作台頂列：檔名、案場、狀態，上一筆／下一筆');
    await point('[data-testid="source-preview"]', '原檔預覽：本片自畫的假單，欄位位置框得到');
    const field = await page.$('[data-testid="review-field"]');
    if (field) await point(field as ElementHandle<Element>, '辨識欄位：電號、計費期間、度數、金額逐欄核對');
    await shot('T-04-全視窗校對.png');
    await click('[data-testid="ingest-submit-from-workspace"]', '核對完成：送審');
    await sleep(2500);
    if (await has('[data-testid="ingest-workspace-close"]', 2000)) {
      const closeBtn = await page.$('[data-testid="ingest-workspace-close"]');
      if (closeBtn && await closeBtn.boundingBox()) await click(closeBtn as ElementHandle<Element>, '關閉工作台');
    }
    mark('4 校對送審');

    // ── 5. 日常作業 ──
    await titleCard(page, '第 5 段', '日常作業：同一套頁首、白卡、膠囊', '我的工作 → 電費單 → 流程單 → EasyFlow 交接。<br>每一頁都是：統一頁首、單行篩選膠囊、白底卡片；手機上表格自動變卡片列。');
    await click('[data-testid="menu-energyMyWorkConsole"]', '點左側「我的工作」');
    await need('[data-testid="mywork-page-header"]');
    await point('[data-testid="mywork-page-header"]', '頁首：重新整理在右上；下面是兩個頁籤');
    await point('[data-testid="mywork-todo"]', '等我處理：新收單據與輪到我的待辦（審核由台電審核組認領）');
    await click('[data-testid="mywork-tab-mine"]', '切到「我參與過的」：我發起的這張單在這裡');
    await need('[data-testid="exec-row"]');
    await click('[data-testid="exec-row"]', '點這一列：右側抽屜就是同一套全視窗校對工作台（MPW70）');
    await need('[data-testid="mywork-drawer"]');
    await sleep(1800);
    await point('[data-testid="mywork-drawer"] [data-testid="review-header"]', '抽屜頂列：單據、案場與狀態；原檔與欄位左右對照');
    await shot('T-05a-我的工作抽屜.png');
    await click('[data-testid="mywork-drawer"] [data-testid="drawer-close"]', '關掉抽屜，繼續走訪');
    await click('[data-testid="menu-energyBillConsole"]', '點左側「電費單」');
    await need('[data-testid="bills-page-header"]');
    await point('[data-testid="bills-tabs"]', '單行膠囊：全部／待指認／找不到合約，件數直接寫在膠囊上');
    await need('[data-testid="bill-row"]');
    await point(await inRow(page, 'bill-row', METER, ''), '剛送審的那張：電號、案場、期間、金額、校對狀態、流程單');
    await shot('T-05b-電費單.png');
    await openGroup('reports', '展開「報表與追蹤」');
    await click('[data-testid="menu-energyExecutionConsole"]', '點「流程單」');
    await need('[data-testid="exec-page-header"]');
    await point('[data-testid="exec-tabs"]', '進行中／已完成：單行膠囊');
    if (await has('[data-testid="exec-row"]', 10000)) {
      await click('[data-testid="exec-row"]', '點這一筆，看流程單詳情');
      await need('[data-testid="exec-detail-hero"]');
      await point('[data-testid="exec-detail-hero"]', '詳情英雄卡：單號、流程、狀態，以及目前關卡、等待天數、發起人');
      await point('[data-testid="exec-detail-next"]', '下一步：開原始單據與審核、看流程定義、看案場');
      await point('[data-testid="exec-detail-timeline"]', '關卡紀錄：走過哪些關、誰處理、退回理由');
      await shot('T-05c-流程單詳情.png');
    }
    await click('[data-testid="menu-energyEfTasksConsole"]', '點「EasyFlow 交接」');
    await need('[data-testid="eftasks-page-header"]');
    await point('[data-testid="eftasks-filter"]', '狀態膠囊：需協助、待人工檢查、進行中、已結束');
    await shot('T-05d-EasyFlow交接.png'); mark('5 日常作業');

    // ── 6. 主檔 ──
    await titleCard(page, '第 6 段', '主檔：受款對象與合約', '受款對象詳情改成英雄卡＋4 個頁籤；合約的效期與 E／R／RP 代號都是標章。');
    await click('[data-testid="menu-energyLandownerConsole"]', '點「受款對象」');
    await need('[data-testid="landowner-page-header"]');
    await point('[data-testid="landowner-partytype-filter"]', '類型改成單行膠囊');
    await point('[data-testid="landowner-search"]', '搜尋聚焦到示範地主');
    await slowType(page, '[data-testid="landowner-search"]', OWNER);
    await sleep(1200);
    await need('[data-testid="landowner-row"]');
    await click(await inRow(page, 'landowner-row', OWNER, 'td'), '點名稱進詳情');
    await need('[data-testid="landowner-hero"]');
    await point('[data-testid="landowner-hero"]', '英雄卡：名稱、狀態、類型、統編與聯絡摘要、進行中件數');
    await click('[data-testid="landowner-tab-stations"]', '頁籤：案場與分配');
    await click('[data-testid="landowner-tab-contracts"]', '頁籤：合約');
    await click('[data-testid="landowner-tab-flow"]', '頁籤：進行中流程與電費單（原有每一塊都還在）');
    await shot('T-06a-受款對象詳情.png');
    await click('[data-testid="menu-energyContractConsole"]', '點「合約」');
    await need('[data-testid="contract-page-header"]');
    await need('[data-testid="contract-row"]');
    await point(await inRow(page, 'contract-row', CONTRACT_NO, '[data-testid="contract-codes"]'), '代號標章：E-A、R-B、RP-4（滑過看名稱）');
    await point('[data-testid="contract-validity-filter"]', '效期膠囊：生效中／尚未生效／已到期');
    await shot('T-06b-合約.png'); mark('6 主檔');

    // ── 7. 報表與設定 ──
    await titleCard(page, '第 7 段', '報表與追蹤、系統與設定', '報表、公槽歸檔、行事曆、儀表板、提醒設定、通知：同一套頁首、統計卡、分區卡。');
    await openGroup('reports', '展開「報表與追蹤」');
    await click('[data-testid="menu-energyReportsConsole"]', '點「發電與租金報表」');
    await need('[data-testid="reports-page-header"]');
    await point('[data-testid="reports-filters"]', '篩選列：案場、公司、年度、月份、付款狀態');
    if (await has('[data-testid="reports-summary"]', 6000)) await point('[data-testid="reports-summary"]', '兩張統計卡：缺值不當成零');
    await click('[data-testid="menu-energyArchiveConsole"]', '點「公槽歸檔」');
    await need('[data-testid="archive-page-header"]');
    await point('[data-testid="archive-config"]', '歸檔設定卡：狀態膠囊＋路徑');
    await point('[data-testid="archive-results"]', '歸檔結果：剛上傳的原始 PDF 在這裡，狀態用膠囊');
    await shot('T-07a-公槽歸檔.png');
    await click('[data-testid="menu-energyCalendarConsole"]', '點「行事曆」');
    await need('[data-testid="calendar-page-header"]');
    await point('[data-testid="calendar-stats"]', '統計卡：事件、待處理、逾期、已完成');
    await click('[data-testid="calendar-view-list"]', '切到清單檢視');
    await click('[data-testid="menu-energyDashboardConsole"]', '點「儀表板」');
    await need('[data-testid="dashboard-page-header"]');
    await point('[data-testid="dashboard-kpis"]', 'KPI 統計卡：每個數字點了都直達要處理的清單');
    await shot('T-07b-儀表板.png');
    await openGroup('system', '展開「系統與設定」');
    await click('[data-testid="menu-energyReminderConsole"]', '點「提醒設定」');
    await need('[data-testid="reminders-page-header"]');
    await point('[data-testid="reminder-rules"]', '提醒規則、收單排程、假日表各一張卡');
    await click('[data-testid="menu-energyNotificationConsole"]', '點「通知」');
    await need('[data-testid="notifications-page-header"]');
    await point('[data-testid="notifications-filter"]', '未讀／全部：單行膠囊');
    await shot('T-07c-通知.png'); mark('7 報表與設定');

    await titleCard(page, '結尾', '看完了', '4 群側欄 → 5 步建檔 → 上傳 → 全視窗校對送審 → 日常作業 → 主檔 → 報表與設定。<br>全部資料都是本片自建的示範假資料。', 4200);
    mark(`完成 narrateEvents=${narrateEvents.length}`);
  } finally {
    await recorder.stop();
    await browser.close();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  run().then(() => { log('錄影完成'); process.exit(0); }).catch((e) => { console.error(e); process.exit(1); });
}
