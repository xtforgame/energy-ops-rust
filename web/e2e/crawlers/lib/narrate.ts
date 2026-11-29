/* eslint-disable no-console, no-await-in-loop */
/* 共用的「放慢＋標注」錄影 helper：給人看的錄影腳本用，不給自動化測試用。
 * record-real-run.ts、record-core-tour.ts 都可以 import 這支。 */
import type { Page, ElementHandle } from 'puppeteer';

const rand = (min: number, max: number) => Math.floor(min + Math.random() * (max - min));

/** 第6版（換頁監控）：每次 pointAndClick 的泡泡掛上 DOM、每次 slowType 開始打字，都記一筆
 * 時間戳＋標籤，供 record-core-tour.ts 比對「URL 改變前3秒內有沒有操作紀錄」。 */
export type NarrateEvent = { ts: number; kind: 'pointAndClick' | 'slowType'; label: string };
export const narrateEvents: NarrateEvent[] = [];
let sink: ((e: NarrateEvent) => void) | null = null;
/** 第6版：讓呼叫端（record-core-tour.ts）即時收到每一筆事件，當場 appendFileSync 進時間軸檔，
 * 不要等整支錄完才一次性匯出——中途死掉，前面的紀錄也要在。 */
export function setNarrateSink(fn: ((e: NarrateEvent) => void) | null): void {
  sink = fn;
}
function emit(e: NarrateEvent) {
  narrateEvents.push(e);
  sink?.(e);
}

/** ①②③…⑳，超過20就退回「(n)」。 */
export function circledNumeral(n: number): string {
  const circled = '①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳';
  return n >= 1 && n <= 20 ? circled[n - 1] : `(${n})`;
}

/** 逐字輸入，每字隨機 80～120ms，看起來像真人在打字（不是整段一次貼上）。先用原生 setter 把值
 * 設成空字串再 dispatch input/change（跟日期欄同一套手法，不用 click+triple-click+Backspace——
 * 那一套會跟 React controlled 元件的重新渲染搶時間，欄位本來就有值時（例如重錄時上次存檔留下的）
 * 偶爾會補成「新舊值黏在一起」，不是每次都清得掉），保證從空字串開始打，不會疊加。 */
export async function slowType(page: Page, selector: string, text: string): Promise<void> {
  emit({ ts: Date.now(), kind: 'slowType', label: `輸入 ${selector}` });
  await page.evaluate((sel: string) => {
    const el = document.querySelector(sel) as HTMLInputElement | null;
    if (!el) return;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
    setter.call(el, '');
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, selector).catch(() => undefined);
  await page.click(selector).catch(() => undefined);
  for (const ch of text) {
    await page.type(selector, ch, { delay: rand(80, 120) });
  }
}

/** 點擊前：紅框疊在目標元素上、旁邊放編號泡泡（寫「點哪個按鈕」＋「為了什麼」），
 * 停 1.5～2 秒給人看清楚，再點；點下去之後在點擊座標留一個 600ms 擴散的圓點動畫，
 * 最後把紅框與泡泡收掉。label 先經過 validate（例如字幕禁字斷言）才會顯示。 */
export async function pointAndClick(
  page: Page,
  target: string | ElementHandle<Element>,
  n: number,
  label: string,
  opts: {
    validate?: (text: string) => void;
    skipClick?: boolean;
    caption?: (text: string) => Promise<void>;
    /** 第6版：換頁用的點擊才帶——泡泡掛上DOM那一刻存一張畫格，證明「換頁前有操作提示」。 */
    navShot?: () => Promise<void>;
  } = {},
): Promise<void> {
  opts.validate?.(label);
  await opts.caption?.(label);
  const handle = typeof target === 'string' ? ((await page.$(target)) as ElementHandle<Element> | null) : target;
  if (!handle) throw new Error(`pointAndClick：找不到元素 ${typeof target === 'string' ? target : '(elementHandle)'}`);
  // commander裁示（看片抽第40/42/44秒抓到）：清單捲動過、目標列可能在可視範圍外，直接用當下的
  // boundingBox畫泡泡，泡泡會畫在看不到的地方——這正是使用者抱怨「沒有提示就換了目標」的根因。
  // 先捲到正中間、等捲動穩定，再量位置；量出來還是在可視範圍外就throw，不要讓監控誤判成「有畫
  // 泡泡」但其實人看不到。
  await handle.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest' })).catch(() => undefined);
  await new Promise((r) => setTimeout(r, 400));
  const box = await handle.boundingBox();
  if (!box) throw new Error(`pointAndClick：元素 ${typeof target === 'string' ? target : '(elementHandle)'} 量不到位置（可能不在畫面上）`);
  const viewport = page.viewport();
  if (viewport && (box.y < 0 || box.x < 0 || box.y + box.height > viewport.height || box.x + box.width > viewport.width)) {
    throw new Error(`pointAndClick：捲動後元素仍不在可視範圍內，泡泡會畫在看不到的地方（box=${JSON.stringify(box)}，viewport=${JSON.stringify(viewport)}）`);
  }
  const numeral = circledNumeral(n);
  await page.evaluate(
    (x: number, y: number, w: number, h: number, bubbleText: string) => {
      const box2 = document.createElement('div');
      box2.id = '__point_box__';
      box2.style.cssText = `position:fixed;left:${x - 4}px;top:${y - 4}px;width:${w + 8}px;height:${h + 8}px;border:3px solid #ff3b30;border-radius:6px;z-index:99997;pointer-events:none;box-shadow:0 0 0 3000px rgba(0,0,0,.35);`;
      document.body.appendChild(box2);
      const bubble = document.createElement('div');
      bubble.id = '__point_bubble__';
      bubble.style.cssText = `position:fixed;left:${x}px;top:${Math.max(0, y - 54)}px;max-width:480px;background:#ff3b30;color:#fff;font-family:sans-serif;font-size:16px;font-weight:700;padding:8px 14px;border-radius:8px;z-index:99998;pointer-events:none;`;
      bubble.textContent = bubbleText;
      document.body.appendChild(bubble);
    },
    box.x, box.y, box.width, box.height, `${numeral} ${label}`,
  );
  emit({ ts: Date.now(), kind: 'pointAndClick', label });
  await opts.navShot?.();
  await new Promise((r) => setTimeout(r, rand(1500, 2000)));
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  // skipClick：只標注、不點——給下拉選單用，真正的開啟/選擇交給呼叫端自己的 openSelect 之類
  // 的函式做，不然這裡先點開一次、呼叫端的函式又點一次，MUI Select 會被點成「開了又關掉」。
  if (!opts.skipClick) await handle.click();
  await page.evaluate(
    (x: number, y: number) => {
      const dot = document.createElement('div');
      dot.id = '__point_ripple__';
      dot.style.cssText = `position:fixed;left:${x}px;top:${y}px;width:10px;height:10px;margin:-5px;border-radius:50%;background:rgba(255,59,48,.9);z-index:99999;pointer-events:none;transition:transform 600ms ease-out,opacity 600ms ease-out;transform:scale(1);opacity:1;`;
      document.body.appendChild(dot);
      requestAnimationFrame(() => { dot.style.transform = 'scale(6)'; dot.style.opacity = '0'; });
      setTimeout(() => dot.remove(), 650);
    },
    cx, cy,
  );
  await new Promise((r) => setTimeout(r, 650));
  await page.evaluate(() => {
    document.getElementById('__point_box__')?.remove();
    document.getElementById('__point_bubble__')?.remove();
  });
}
