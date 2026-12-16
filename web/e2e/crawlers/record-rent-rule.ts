/* eslint-disable no-console, no-await-in-loop */
/*
卡 20261209-1202 第一批示範片（沿用 S6 節奏：章節底色卡 → 操作前一句說明 → 實際點選）：
單行案場列表、租金規則「案場管理頁」（分組、全部展開、N 項待填）與「交辦任務頁」（按工作階段前進）。
- 每段先放章節卡，再操作；每次點擊先畫紅框＋編號泡泡，停 1.5～2 秒再點（narrate.ts）。
- 登入與選組織之後不准用網址換頁，只點左側選單、列表列與頁面按鈕；瀏覽器返回用 page.goBack（真的按上一頁，不是改網址）。
- 無聲；錄在本機專用測試庫（個人地主姓名已遮蔽），輸入的值都是測試值。
- 帳密不進 repo：E2E_DEMO_EMAIL／E2E_DEMO_PASSWORD 由環境變數給（測試帳號，自訂建檔角色）。

環境變數：E2E_BASE_URL、E2E_ORG_ID、E2E_DEMO_EMAIL、E2E_DEMO_PASSWORD、S3_OUT（輸出 mp4）、DEMO_MOBILE=1（錄手機段）
*/
import { sleep, log, launch, hardenPage, waitFor, waitIdle, loginAs, selectOrg } from '../lib/energyOpsHarness.ts';
import { openSelect, setDateInputByTestId } from './record-real-run.ts';
import { pointAndClick, slowType, narrateEvents } from './lib/narrate.ts';
import type { ElementHandle, Page } from 'puppeteer';
import path from 'node:path';

const OUT = process.env.S3_OUT || '/tmp/rent-rule.mp4';
const ORG_ID = Number(process.env.E2E_ORG_ID || '0');
const EMAIL = process.env.E2E_DEMO_EMAIL || '';
const PASSWORD = process.env.E2E_DEMO_PASSWORD || '';
const RB = '高雄路竹三爺二期(三型)'; // R-B 售電收入比例
const RA = '台中大雅矽品精密'; // R-A 固定金額
const MOBILE_SITE = '龍潭新正工'; // R-A，列表較下方（看返回後位置）

/** 章節卡：沿用 S6 的深紫底色。 */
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

/** 操作前說明：頂端字幕條（不攔截點擊）。 */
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

async function inRow(page: Page, name: string, selector: string): Promise<ElementHandle<Element>> {
  const h = await page.evaluateHandle((t: string, sel: string) => {
    const row = Array.from(document.querySelectorAll('[data-testid="station-row"]')).find((r) => (r as HTMLElement).innerText.includes(t));
    return row ? row.querySelector(sel) : null;
  }, name, selector);
  const el = h.asElement();
  if (!el) throw new Error(`列表找不到「${name}」的 ${selector}`);
  return el as ElementHandle<Element>;
}

export async function run() {
  const browser = await launch();
  const page = hardenPage(await browser.newPage());
  await page.setViewport({ width: 1280, height: 800 });
  const recorder: any = await (page as any).screencast({ path: OUT, format: 'mp4', ffmpegPath: process.env.FFMPEG || 'ffmpeg' });
  const t0 = Date.now();
  const mark = (s: string) => log(`[t=${((Date.now() - t0) / 1000).toFixed(1)}s] ${s}`);
  const shot = async (name: string) => page.screenshot({ path: path.join(path.dirname(OUT), name) });
  let n = 1;
  const need = async (sel: string) => { if (!await waitFor(page, sel, 15000)) { await shot(`V-ERR-${sel.replace(/[^a-z-]/g, '')}.png`); throw new Error(`等不到 ${sel}`); } };
  const say = (t: string) => caption(page, t);
  const point = (sel: string | ElementHandle<Element>, why: string) => pointAndClick(page, sel as any, n++, why, { skipClick: true, caption: say });
  const click = (sel: string | ElementHandle<Element>, why: string) => pointAndClick(page, sel as any, n++, why, { caption: say });
  const pick = async (key: string, option: string, why: string) => {
    const sel = `[data-testid="rr-field-${key}"] [role="combobox"]`;
    await point(sel, why);
    if (!await openSelect(page, sel, option, key)) throw new Error(`下拉 ${key} 選不到 ${option}`);
    await sleep(500);
  };
  const typeIn = async (key: string, text: string, why: string) => {
    const sel = `[data-testid="rr-input-${key}"]`;
    await point(sel, why);
    await slowType(page, sel, text);
    await sleep(700);
  };
  try {
    await loginAs(page, EMAIL, PASSWORD);
    if (!await selectOrg(page, ORG_ID)) throw new Error(`選不到組織 ${ORG_ID}`);
    (page as any).goto = async () => { throw new Error('登入後不准用網址換頁，要點左邊選單或清單列'); };

    await titleCard(page, '開場', '第一批：單行案場列表＋租金規則', '本片無聲。測試資料（個人姓名已遮蔽），輸入的都是測試值。<br>先看列表一行怎麼讀，再走租金規則的「案場管理」與「交辦任務」兩個入口。', 5000);

    // 1 列表
    await titleCard(page, '第 1 段', '案場列表：一行一個案場', '案場名稱、電費、租金各一個短狀態，最多一個下一步；其他資料在案場頁。');
    await click('[data-testid="menu-energyStationConsole"]', '點左側「案場」');
    await need('[data-testid="station-row"]');
    await point(await inRow(page, RB, '[data-testid="lane-bill-short"]'), '電費：有電號，可以收單送審');
    await point(await inRow(page, RB, '[data-testid="lane-rent-short"]'), '租金：有合約（R-B），還缺租金規則');
    await page.hover('[data-testid="station-row"] [data-testid="lane-rent-short"]'); await sleep(1600);
    await point(await inRow(page, RB, '[data-testid="site-action-rentRule"]'), '下一步只有一個：設定租金');
    await shot('V-1-列表.png'); mark('1 列表');

    // 2 案場管理頁
    await titleCard(page, '第 2 段', '案場管理頁：分組，可以全部展開一次填好', '從案場頁進來。每組標頭寫「N 項待填」，是目前租金類型下必填而還沒填的真實數量。');
    await click(await inRow(page, RB, '[data-testid="station-name-link"]'), '點案場名稱進案場頁');
    await need('[data-testid="station-lanes"] [data-testid="site-action-rentRule"]');
    await click('[data-testid="station-lanes"] [data-testid="site-action-rentRule"]', '點「建立租金規則」');
    await need('[data-testid="rr-toggle-all"]');
    await point('[data-testid="rr-strip"]', '合約已帶入：案場、合約、R-B（淡色唯讀）');
    await point('[data-testid="rr-group-pay"]', '其他組收合著，標頭照樣看得到幾項待填');
    await click('[data-testid="rr-toggle-all"]', '全部展開');
    await shot('V-2-管理頁展開.png');
    await pick('calculationType', '售電收入比例', '租金類型：兩個名稱相近、算法不同；每項有編號與一句算法，比例未填寫「待填」');
    await point('[data-testid="rr-type-source"]', '可選哪些類型來自合約代號；數值是本規則填的，尚未確認');
    await typeIn('percent', '8', '租金比例：待填（橘框）→ 填 8');
    await point('[data-testid="rr-group-calc"] [data-testid="rr-group-missing"]', '計算方式：5 項待填 → 4 項');
    await typeIn('taxPercent', '0', '稅率填 0：0 是合法值，不算缺');
    await point('[data-testid="rr-group-calc"] [data-testid="rr-group-missing"]', '→ 3 項待填');
    await pick('basis', '未稅售電收入', '收入基底');
    await pick('transfer', '只有台電單', '收入來源');
    await pick('rounding', '合計後四捨五入', '進位方式');
    await point('[data-testid="rr-group-calc"]', '計算方式補齊，標頭的待填字樣消失');
    await typeIn('cycleMonths', '3', '付款週期 3 個月');
    await point('[data-testid="rr-input-cycleAnchor"]', '週期起算日');
    if (!await setDateInputByTestId(page, 'rr-input-cycleAnchor', '2026-01-01', '週期起算日')) throw new Error('起算日填不進去');
    await point('[data-testid="rr-input-validFrom"]', '已有值的欄位維持中性，仍可修改（生效日）');
    if (!await setDateInputByTestId(page, 'rr-input-validFrom', '2022-02-01', '規則生效日')) throw new Error('生效日填不進去');
    await point('[data-testid="rr-field-ruleSource"]', '還差確認依據：先存草稿（不排期）');
    await click('[data-testid="rr-save-draft"]', '存草稿');
    await need('[data-testid="station-lanes"]');
    await point('[data-testid="station-lanes"]', '回到案場頁；租金是「規則待確認」');
    await click('[data-testid="station-lanes"] [data-testid="site-action-rentRule"]', '點「續作租金規則」');
    await need('[data-testid="rr-toggle-all"]');
    await click('[data-testid="rr-toggle-all"]', '全部展開：剛剛填的都帶回來了');
    await typeIn('ruleSource', '租約第 4 條（測試值）', '補確認依據');
    await click('[data-testid="rr-to-review"]', '核對設定');
    await need('[data-testid="rr-review"]');
    await shot('V-2-管理頁核對.png');
    await click('[data-testid="rr-save-confirmed"]', '確認規則並儲存');
    await need('[data-testid="station-lanes"]');
    await point('[data-testid="station-lanes"]', '比例型確認後：等本期電費單才試算');
    mark('2 管理頁');

    // 3 交辦任務頁
    await titleCard(page, '第 3 段', '交辦任務頁：按工作階段前進', '從列表的「設定租金」進來。一次一組相關欄位；過不了就停在這一段，並指出第一個要填的欄位。');
    await click('[data-testid="menu-energyStationConsole"]', '回左側「案場」');
    await need('[data-testid="station-row"]');
    await click('[data-testid="site-filter-mine"]', '篩選「我能處理」');
    await sleep(800);
    await click(await inRow(page, RA, '[data-testid="site-action-rentRule"]'), `「${RA}」：設定租金`);
    await need('[data-testid="rr-progress"]');
    await point('[data-testid="rr-progress"]', '第 1 階段，共 3 階段');
    await click('[data-testid="rr-next"]', '還沒填就按下一步');
    await sleep(600);
    await point('[data-testid="rr-msg"]', '停在這一段：說明缺什麼，游標已在第一個要填的欄位');
    await shot('V-3-擋關.png');
    await typeIn('fixedAmount', '35000', '固定租金 35000（測試值）');
    await pick('calculationType', '面積計租', '展開類型：固定金額已帶入說明；改成面積計租，待填數依類型重算');
    await point('[data-testid="rr-group-calc"] [data-testid="rr-group-missing"]', '面積型要 7 項');
    await pick('calculationType', '固定租金', '改回固定租金：剛填的金額還在');
    await pick('fixedUnit', '每月', '金額是每月');
    await pick('rounding', '合計後四捨五入', '進位方式');
    await typeIn('taxPercent', '5', '稅率 5%');
    await click('[data-testid="rr-next"]', '下一步');
    await need('[data-testid="rr-input-cycleMonths"]');
    await typeIn('cycleMonths', '1', '每月付');
    await point('[data-testid="rr-input-cycleAnchor"]', '週期起算日');
    if (!await setDateInputByTestId(page, 'rr-input-cycleAnchor', '2026-01-01', '週期起算日')) throw new Error('起算日填不進去');
    await click('[data-testid="rr-next"]', '下一步');
    await need('[data-testid="rr-input-ruleSource"]');
    await say('按瀏覽器的「上一頁」'); await sleep(1500);
    await page.goBack(); await sleep(1500);
    await point('[data-testid="rr-input-cycleMonths"]', '回到第 2 階段，填過的值都還在');
    await click('[data-testid="rr-next"]', '下一步');
    await need('[data-testid="rr-input-ruleSource"]');
    await typeIn('ruleSource', '租約第 3 條（測試值）', '確認依據');
    await click('[data-testid="rr-next"]', '核對設定');
    await need('[data-testid="rr-review"]');
    await shot('V-3-交辦核對.png');
    await click('[data-testid="rr-save-confirmed"]', '確認規則並儲存');
    await need('[data-testid="station-row"]');
    await point(await inRow(page, RA, '[data-testid="lane-rent-short"]'), '回到原列表、原篩選：租金「可排期」（固定型，週期結束才產生租金待核對）');
    await shot('V-3-儲存後回列表.png'); mark('3 交辦頁');

    await titleCard(page, '結尾', '第一批看完了', '單行列表；租金規則兩個入口：管理頁分組全部展開、交辦頁按階段前進。<br>其他設定入口等第一批確認後再推廣。', 3500);
    mark(`完成 narrateEvents=${narrateEvents.length}`);
  } finally {
    await recorder.stop();
    await browser.close();
  }
}

/** 手機段：390 寬列表 → 交辦頁第一屏 → 存草稿 → 回列表原位置。 */
export async function runMobile() {
  const browser = await launch();
  const page = hardenPage(await browser.newPage());
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const recorder: any = await (page as any).screencast({ path: OUT, format: 'mp4', ffmpegPath: process.env.FFMPEG || 'ffmpeg' });
  const shot = async (name: string) => page.screenshot({ path: path.join(path.dirname(OUT), name) });
  const need = async (sel: string) => { if (!await waitFor(page, sel, 15000)) { await shot(`V-ERR-m-${sel.replace(/[^a-z-]/g, '')}.png`); throw new Error(`等不到 ${sel}`); } };
  const say = (t: string) => caption(page, t);
  let n = 1;
  try {
    await loginAs(page, EMAIL, PASSWORD);
    if (!await selectOrg(page, ORG_ID)) throw new Error(`選不到組織 ${ORG_ID}`);
    (page as any).goto = async () => { throw new Error('登入後不准用網址換頁，要點選單或清單列'); };
    await titleCard(page, '手機', '手機：一樣一行一個案場', '名稱一行，電費、租金與下一步一行；要填的區塊第一屏就看得到。<br>測試資料，個人姓名已遮蔽。', 4500);
    const menuBtn = await page.evaluateHandle(() => document.querySelector('header button'));
    await pointAndClick(page, menuBtn.asElement() as ElementHandle<Element>, n++, '打開選單', { caption: say });
    await need('[data-testid="menu-energyStationConsole"]');
    await pointAndClick(page, '[data-testid="menu-energyStationConsole"]', n++, '點「案場」', { caption: say });
    await need('[data-testid="station-row"]');
    await pointAndClick(page, '[data-testid="site-filter-mine"]', n++, '篩選「我能處理」', { caption: say });
    await sleep(800);
    await page.evaluate((t: string) => Array.from(document.querySelectorAll('[data-testid="station-row"]')).find((r) => (r as HTMLElement).innerText.includes(t))?.scrollIntoView({ block: 'center' }), MOBILE_SITE);
    await sleep(800);
    await pointAndClick(page, await inRow(page, MOBILE_SITE, '[data-testid="site-action-rentRule"]'), n++, `「${MOBILE_SITE}」：設定租金`, { caption: say });
    await need('[data-testid="rr-group-calc"]');
    await pointAndClick(page, '[data-testid="rr-group-calc"] [data-testid="rr-group-missing"]', n++, '第一屏：計算方式，4 項待填', { skipClick: true, caption: say });
    await shot('V-M-交辦第一屏.png');
    await pointAndClick(page, '[data-testid="rr-input-fixedAmount"]', n++, '先填固定租金（測試值）', { skipClick: true, caption: say });
    await slowType(page, '[data-testid="rr-input-fixedAmount"]', '12000');
    await sleep(600);
    await pointAndClick(page, '[data-testid="rr-save-draft"]', n++, '其他還不確定：存草稿', { caption: say });
    await need('[data-testid="station-row"]');
    await sleep(1000);
    await pointAndClick(page, await inRow(page, MOBILE_SITE, '[data-testid="lane-rent-short"]'), n++, '回到原位置：租金「規則草稿」，下一步「續作租金」', { skipClick: true, caption: say });
    await shot('V-M-存草稿回列表.png');
    await titleCard(page, '結尾', '手機段看完了', '存草稿不會排期；之後從同一列「續作租金」接著做。', 3000);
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
