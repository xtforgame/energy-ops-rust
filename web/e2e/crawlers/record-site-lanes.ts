/* eslint-disable no-console, no-await-in-loop */
/*
說明版導覽片：全站 UI 重構第 1 批（卡 20261216-0630-ui-redesign-wizard-tabs）。
沿用卡 20261209-0450 的 S6 方式：
- 每段先放標題卡（這段要做什麼／為什麼要看），再操作。
- 每次點擊先畫紅框＋編號泡泡，停 1.5～2 秒才點（narrate.ts），頂端字幕列同步說明。
- 登入與選組織之後禁止用網址換頁，只能點左側選單、列表列或畫面上的按鈕（check-narrated.mjs 靜態檢查）。

走完的新版流程：
1. 展開、看左側 4 群導覽。
2. 案場清單：看雙線狀態與建檔進度。
3. 點「新增案場」進 5 步直線 Wizard：
   - Step 1 名稱＋必填電號；
   - Step 2 建地主，接著「先存檔離開」；
   - 回列表看「建檔 2/5」與下一步；
   - 點下一步從 Step 3 續作：合約類型卡片；
   - Step 4 就地填租金規則，先存待確認；
   - Step 5 總覽後完成。
4. 進新版案場詳情，5 個頁籤逐頁切換。
5. 建檔工作頁：搜尋自建案場。

紅線（BmainR1E）：
- 只用隔離測試庫（EO_DEMO_SEED=1）與本片自建的假資料：「示範漁電案場 A」、假電號 DEMO-A-0001、「示範地主（測試）」、合約 DEMO-TEST-001。
- 程式、字幕、畫面都不出現真實客戶的案場名、地主名、電號或帳密。
- 清單一律先用搜尋聚焦到自建案場，再停下來講解。
- 帳密不進 repo：E2E_DEMO_EMAIL／E2E_DEMO_PASSWORD 由環境變數給（隔離測試庫的示範帳號）。

環境變數：
- E2E_BASE_URL、E2E_ORG_ID（0＝自動找有案場的組織）、E2E_DEMO_EMAIL、E2E_DEMO_PASSWORD
- S3_OUT：輸出原始錄影 mp4；之後用 ffmpeg 轉成 H.264／yuv420p
- SHOTS_DIR：關鍵畫面截圖的資料夾，預設是 S3_OUT 所在的資料夾
*/
import { sleep, log, launch, hardenPage, waitFor, waitIdle, loginAs, selectOrg } from '../lib/energyOpsHarness.ts';
import { openSelect, setDateInputByTestId } from './record-real-run.ts';
import { pointAndClick, slowType, narrateEvents } from './lib/narrate.ts';
import type { ElementHandle, Page } from 'puppeteer';
import path from 'node:path';

const OUT = process.env.S3_OUT || '/tmp/site-lanes-wizard.mp4';
const SHOTS = process.env.SHOTS_DIR || path.dirname(OUT);
const ORG_ID = Number(process.env.E2E_ORG_ID || '0');
const EMAIL = process.env.E2E_DEMO_EMAIL || '';
const PASSWORD = process.env.E2E_DEMO_PASSWORD || '';

/** 本片自建的示範資料（全部是假值）。 */
const SITE = '示範漁電案場 A';
const METER = 'DEMO-A-0001';
const OWNER = '示範地主（測試）';
const CONTRACT_NO = 'DEMO-TEST-001';
const SEARCH = '示範漁電';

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

/** 清單裡某個案場那一列的元素（找不到就丟錯，不默默跳過）。 */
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
  const need = async (sel: string) => { if (!await waitFor(page, sel, 15000)) { await shot(`V-ERR-${sel.replace(/[^a-z-]/g, '')}.png`); throw new Error(`等不到 ${sel}`); } };
  try {
    await loginAs(page, EMAIL, PASSWORD);
    if (!await selectOrg(page, ORG_ID || undefined)) throw new Error(`選不到組織 ${ORG_ID}`);
    (page as any).goto = async () => { throw new Error('登入後不准用網址換頁，要點左邊選單或清單列'); };

    await titleCard(page, '開場', '全站 UI 重構第 1 批：直線、清楚、一目了然', '本片無聲，錄在本機隔離測試庫；畫面上的案場、地主、電號、合約編號都是本片自建的示範假資料。<br>依序看：4 群導覽 → 案場清單 → 5 步建檔 Wizard（中途離開再續作）→ 5 頁籤案場詳情。', 5200);

    // ── 1. 4 群導覽 ──
    await titleCard(page, '第 1 段', '左側導覽：26 項整理成 4 群', '每天要用的「日常作業」「案場與主檔」預設展開；「報表與追蹤」「系統與設定」預設收合，點標題才展開，展開狀態會記住。<br>原本的每一個入口都還在。');
    await point('[data-testid="menu-group-daily-wrap"]', '日常作業：我的工作、送件、電費單、EasyFlow 交接');
    await point('[data-testid="menu-group-masters-wrap"]', '案場與主檔：建檔工作、案場、受款對象、合約');
    await click('[data-testid="menu-group-reports"]', '點「報表與追蹤」展開：流程單、報表、公槽歸檔、行事曆、儀表板');
    await sleep(500);
    await point('[data-testid="menu-group-reports-wrap"]', '偶爾才看的放這裡，不再跟每天的工作混在一起');
    await click('[data-testid="menu-group-reports"]', '再點一次收合');
    await point('[data-testid="menu-group-system"]', '系統與設定（組織、權限、提醒、通知、個人）同樣預設收合');
    await shot('V-1-四群導覽.png'); mark('1 四群導覽');

    // ── 2. 案場清單 ──
    await titleCard(page, '第 2 段', '案場清單：雙線狀態＋建檔進度', '每個案場一列：案場名稱｜建檔進度／電費線｜租金線｜下一步。<br>先用搜尋聚焦到本片要建的示範案場（現在還沒有）。');
    await click('[data-testid="menu-energyStationConsole"]', '點左側「案場」');
    await need('[data-testid="station-page-header"]');
    await point('[data-testid="station-page-header"]', '頁首：標題、兩條線的總數，右側是篩選與「新增案場」');
    await point('[data-testid="site-filter"]', '單行篩選膠囊：全部／我能處理／要補／等別人／等單／可跑');
    await point('[data-testid="station-search"]', '用搜尋聚焦到本片的示範案場');
    await slowType(page, '[data-testid="station-search"]', SEARCH);
    await sleep(900);
    mark('2 清單');

    // ── 3. Wizard Step 1～2，中途先存檔離開 ──
    await titleCard(page, '第 3 段', '新增案場：5 步直線 Wizard', '頂部 Stepper 永遠看得到全局：案場與電號 → 地主與分配 → 合約與類型範本 → 租金規則 → EasyFlow 與總覽。<br>每一步「儲存並下一步」存完就落庫；隨時可以「先存檔離開」。');
    await click('[data-testid="station-new"]', '點「新增案場」');
    await need('[data-testid="wizard-stepper"]');
    await point('[data-testid="wizard-stepper"]', '5 步 Stepper：目前在第 1 步');
    await point('[data-testid="newsite-name"]', 'Step 1 只要兩欄必填：案場名稱');
    await slowType(page, '[data-testid="newsite-name"]', SITE);
    await point('[data-testid="newsite-customerNumber"]', '電號必填且唯一；沒有正式電號就自訂英數代號（示範假電號）');
    await slowType(page, '[data-testid="newsite-customerNumber"]', METER);
    await point('[data-testid="task-more"]', '持有子公司、型別、併網日、序號、區域、容量、地址收在「補充基本資料（選填）」');
    await shot('V-3a-Step1.png');
    await click('[data-testid="newsite-save"]', '儲存並下一步 →');
    await need('[data-testid="landowner-search"]');
    await point('[data-testid="wizard-step-1"]', 'Step 1 打勾；現在是 Step 2：地主與分配');
    await point('[data-testid="landowner-search"]', '先搜尋既有地主（防重複），找不到就在這裡直接新建');
    await slowType(page, '[data-testid="landowner-search"]', OWNER);
    await sleep(900);
    await select(page, '新地主類型', '公司', n++, '新地主只問類型');
    await click('[data-testid="landowner-add-new"]', `建新地主「${OWNER}」；只有一位時自動分配 100%`);
    await point('[data-testid="wizard-skip"]', '業主自建或沒有地主時，按這顆明確跳過此步');
    await shot('V-3b-Step2.png');
    await click('[data-testid="wizard-save-exit"]', '模擬今天先做到這裡：「先存檔離開」（地主會先存好）');
    await sleep(1500);
    mark('3 Step1-2＋先存檔離開');

    // ── 4. 回列表看進度，點下一步續作 ──
    await titleCard(page, '第 4 段', '回到列表：看得到做到哪、下一步是什麼', '列表那一列顯示「建檔 2/5」，下一步直接寫「補合約」。<br>點下一步，回到同一套 Wizard，直接定位到 Step 3。');
    await need('[data-testid="station-row"]');
    await point(await inRow(page, SITE, '[data-testid="site-progress"]'), '建檔進度 2/5：案場與地主已存');
    await point(await inRow(page, SITE, '[data-testid="lane-rent-short"]'), '租金線：還沒有合約');
    await shot('V-4-列表進度.png');
    await click(await inRow(page, SITE, '[data-testid^="site-action-"]'), '點下一步，從 Step 3 接著做');
    await need('[data-testid="contract-rent-code"]');
    await point('[data-testid="wizard-stepper"]', '已完成的步驟打勾，目前在 Step 3：合約與類型範本');
    await point('[data-testid="task-known"]', '案場與地主自動帶入，不必再選');
    await point('[data-testid="contract-rent-code"]', '租金類型改成卡片：R-A 固定、R-B 比例、R-C 級距、R-D 度數×費率、R-0 不付租金');
    await click('[data-testid="contract-rent-card-R-A"]', '選 R-A 固定金額（示範）');
    await point('[data-testid="contract-no"]', '合約編號與起迄日放在同一列');
    await slowType(page, '[data-testid="contract-no"]', CONTRACT_NO);
    await point('[data-testid="contract-valid-from"]', '合約起日（示範值）');
    if (!await setDateInputByTestId(page, 'contract-valid-from', '2026-12-01', '合約起日')) throw new Error('起日填不進去');
    await point('[data-testid="task-more"]', '電費代號、付款方式、租約影本收進「更多合約設定（選填）」');
    await shot('V-4b-Step3合約卡片.png');
    await click('[data-testid="contract-save"]', '儲存並下一步 →');
    mark('4 續作 Step3');

    // ── 5. Step 4 就地設租金規則，Step 5 總覽 ──
    await need('[data-testid="task-rent-rule"]');
    await titleCard(page, '第 5 段', 'Step 4 租金規則：在 Wizard 裡就地填', '直接承接 Step 3 選的 R-A；和「租金規則頁」是同一套表單（稅額處理、租約備件與附件、分階段檢查）。<br>條款還沒核對完，就「先存待確認」；確認後系統才排租金期。', 4200);
    await point('[data-testid="rr-progress"]', '和租金規則頁一樣分 3 階段：計算方式 → 付款安排 → 生效與依據');
    await point('[data-testid="rr-type-source"]', 'R-A 帶入：固定租金（可選哪些類型來自合約代號）');
    await point('[data-testid="rr-input-fixedAmount"]', '固定租金金額（示範值）');
    await slowType(page, '[data-testid="rr-input-fixedAmount"]', '12000');
    await point('[data-testid="rr-field-fixedUnit"] [role="combobox"]', '金額是每月');
    if (!await openSelect(page, '[data-testid="rr-field-fixedUnit"] [role="combobox"]', '每月', '金額是每')) throw new Error('金額是每 選不到');
    await point('[data-testid="rr-field-taxMode"]', '稅額處理（外加／內含）也在這一步，和租金規則頁相同');
    await shot('V-5a-Step4租金規則.png');
    await click('[data-testid="rr-save-draft"]', '先存待確認 →（草稿，之後從列表接著做）');
    await need('[data-testid="task-easyflow"]');
    await point('[data-testid="wizard-readiness"]', 'Step 5：本案場電費線、租金線的最新就緒摘要');
    await point('[data-testid="wizard-skip"]', 'EasyFlow 預設是選填，可以先略過');
    await shot('V-5b-Step5總覽.png');
    await click('[data-testid="wizard-skip"]', '略過，直接完成');
    await need('[data-testid="wizard-finish"]');
    await point('[data-testid="wizard-finish"]', '收尾：建檔進度與兩條線；沒做完的步驟列表會提示');
    await click('[data-testid="wizard-open-station"]', '完成並查看案場');
    mark('5 Step4-5');

    // ── 6. 5 頁籤案場詳情 ──
    await need('[data-testid="station-hero"]');
    await titleCard(page, '第 6 段', '新版案場詳情：英雄卡＋雙線卡＋5 個頁籤', '原本 10 大塊全攤開的長頁，改成：頂部摘要 → 電費線｜租金線 → 5 個頁籤分區。<br>每一塊原有資訊都還在，只是收進對應的頁籤。');
    await point('[data-testid="station-hero"]', '英雄卡：案場名、狀態、建檔進度；電號、專案編號、座標一行摘要');
    await point('[data-testid="station-continue"]', '還沒補齊時，「繼續補齊」直接回 Wizard 對應那一步');
    await point('[data-testid="station-lane-bill"]', '電費線：現在能不能跑、缺什麼');
    await point('[data-testid="station-lane-rent"]', '租金線：規則待確認，按鈕就是下一步');
    await point('[data-testid="station-todo-list"]', '頁籤 1 總覽與待辦：缺哪幾步，每一步都有「去補這一步」');
    await shot('V-6a-詳情總覽.png');
    await click('[data-testid="station-tab-bill"]', '頁籤 2：電費與電號');
    await point('[data-testid="station-panel-bill"]', '電號表與異動、EasyFlow 預設、流程與策略效期軸、近期電費單');
    await click('[data-testid="station-tab-owners"]', '頁籤 3：地主與合約');
    await point('[data-testid="contract-timeline"]', '地主分配與歷程、合約時間軸（含租金類型）');
    await shot('V-6b-詳情地主合約.png');
    await click('[data-testid="station-tab-rent"]', '頁籤 4：租金規則與付款');
    await point('[data-testid="station-panel-rent"]', '案場租金規則、合約期數試算、租金付款預覽與申請');
    await click('[data-testid="station-tab-events"]', '頁籤 5：全部事件與紀錄');
    await point('[data-testid="station-panel-events"]', '完整未來事件，加上全部電費單／流程單入口');
    await click('[data-testid="station-tab-overview"]', '回到總覽');
    mark('6 詳情頁籤');

    // ── 7. 建檔工作 ──
    await titleCard(page, '第 7 段', '建檔工作：只列我能處理的事', '同一份判定：列表、詳情、建檔工作看到的進度與下一步都一致。', 3200);
    await click('[data-testid="menu-energyOnboardingConsole"]', '點左側「建檔工作」');
    await need('[data-testid="home-page-header"]');
    await point('[data-testid="home-tabs"]', '我能處理／等別人／等單，三個膠囊分開');
    await point('[data-testid="home-search"]', '一樣可以搜尋，聚焦到示範案場');
    await slowType(page, '[data-testid="home-search"]', SEARCH);
    await sleep(900);
    await point(await inRow(page, SITE, '[data-testid="site-progress"]'), '示範案場：建檔進度與下一步（續作租金規則）');
    await shot('V-7-建檔工作.png');
    await titleCard(page, '結尾', '看完了', '4 群導覽、雙線清單、5 步直線 Wizard（中途離開與續作）、5 頁籤案場詳情。<br>全部資料都是本片自建的示範假資料。', 3800);
    mark(`完成 narrateEvents=${narrateEvents.length}`);
  } finally {
    await recorder.stop();
    await browser.close();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  run().then(() => { log('錄影完成'); process.exit(0); }).catch((e) => { console.error(e); process.exit(1); });
}
