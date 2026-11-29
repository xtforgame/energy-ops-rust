#!/usr/bin/env node
// S6 第6版：禁用裸操作（靜態檢查）。使用者看完第5版不收：「你有嚴格檢查每一個輸入操作都有提示嗎？
// 有檢查那種直接換頁的方式都改成用ui互動嗎？」—— 掃 record-core-tour.ts（narrate.ts 本身除外），
// 出現下列任何一個就列出來：page.click、page.type、page.keyboard、.click()、page.goto（登入那一段
// 的白名單除外）、evaluate 裡的 click(／location／history.／navigate。0 筆才算過（exit 0）。
//
// 用法：node web/e2e/crawlers/lib/check-narrated.mjs web/e2e/crawlers/record-core-tour.ts
import fs from 'node:fs';
import path from 'node:path';

const target = process.argv[2];
if (!target) {
  console.error('用法：node check-narrated.mjs <要掃的檔案>');
  process.exit(2);
}
const abs = path.resolve(target);
if (path.basename(abs) === 'narrate.ts') {
  console.log('check-narrated：narrate.ts 本身除外，不掃。');
  process.exit(0);
}
const text = fs.readFileSync(abs, 'utf8');
const lines = text.split('\n');

// 登入那一段的白名單：page.goto 攔截器本身（丟錯字串）、以及它上面緊鄰的註解行，
// 不算「裸操作」——那正是禁止裸換頁的斷言本身。
const GOTO_WHITELIST_PATTERNS = [
  /\(page as any\)\.goto = async \(\) => \{/,
  /throw new Error\('登入後不准用網址換頁/,
];

const BANNED_PATTERNS = [
  { name: 'page.click', re: /\bpage\.click\s*\(/ },
  { name: 'page.type', re: /\bpage\.type\s*\(/ },
  { name: 'page.keyboard', re: /\bpage\.keyboard\b/ },
  { name: '.click()（非 handle.click() 由 pointAndClick 內部呼叫）', re: /(?<!handle)\.click\s*\(\s*\)/ },
  { name: 'page.goto', re: /\bpage\.goto\s*\(/ },
  { name: 'evaluate 裡 click(', re: /\.click\(\s*\)/ },
  { name: 'evaluate 裡 location', re: /\blocation\s*[.=]/ },
  { name: 'evaluate 裡 history.', re: /\bhistory\.(?!pushState = function|replaceState = function)/ },
  { name: 'evaluate 裡 navigate', re: /\bnavigate\s*\(/ },
  // commander 裁示（第6版重錄第一次失敗後補）：evaluate 裡合成「鍵盤事件」、硬 focus() 都是在
  // 靜態檢查之外偷做一個沒有提示的操作，一樣要擋——不是只擋「換頁」，是擋「沒有泡泡標注的互動」。
  // 不擋泛用的 .dispatchEvent('input'/'change')：那是 narrate.ts 的 slowType 跟這支腳本在填欄位
  // 前先清空舊值共用的手法，發生在 pointAndClick 已經標注過的欄位上，不是偷做的操作；只擋真的
  // 在合成「使用者按鍵」那一類（KeyboardEvent）。
  { name: 'evaluate 裡 KeyboardEvent（合成鍵盤事件代替有標注的點擊）', re: /\bnew KeyboardEvent\s*\(/ },
  { name: 'evaluate 裡 .focus()（代替有標注的點擊/關閉）', re: /\.focus\s*\(\s*\)/ },
];

const hits = [];
let ignoring = false;
lines.forEach((line, idx) => {
  const lineNo = idx + 1;
  if (/check-narrated:ignore-start/.test(line)) { ignoring = true; return; }
  if (/check-narrated:ignore-end/.test(line)) { ignoring = false; return; }
  if (ignoring) return;
  if (/^\s*(\/\/|\*|\/\*)/.test(line)) return; // 註解／JSDoc 裡提到 history./click( 不算違規
  if (GOTO_WHITELIST_PATTERNS.some((p) => p.test(line))) return;
  // narrate.ts 內部 handle.click() 的那一行（pointAndClick 自己負責點擊，是整套的「唯一真點擊」）
  if (/handle\.click\(\)/.test(line)) return;
  for (const { name, re } of BANNED_PATTERNS) {
    if (re.test(line)) {
      hits.push({ lineNo, name, text: line.trim() });
    }
  }
});

if (hits.length === 0) {
  console.log(`check-narrated：0 筆，過（掃 ${target}）`);
  process.exit(0);
}

console.log(`check-narrated：${hits.length} 筆裸操作（掃 ${target}）`);
for (const h of hits) {
  console.log(`  行 ${h.lineNo}：${h.name} —— ${h.text}`);
}
process.exit(1);
