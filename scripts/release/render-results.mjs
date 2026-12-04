import fs from 'node:fs/promises';import path from 'node:path';
import {readableForm,readableRent} from '../mail-intake/ingest-folder.mjs';
const root=path.resolve(process.argv[2]);const escape=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const read=async name=>JSON.parse(await fs.readFile(path.join(root,name),'utf8'));
const inventory=await read('station-inventory.json');const rows=[['案場','電號','計算期間','應付租金','計算缺項','交接欄位缺項','租約附件']];
for(const s of inventory){
 if(!s.items?.length){rows.push([s.name,s.meter,'2026-10 查詢','','本地副本未產生本期租金候選，需核對規則及期程','','']);continue;}
 for(const r of s.items){rows.push([s.name,s.meter,`${r.periodStart??''}～${r.periodEnd??''}`,r.rentRequired===false?'不需付租金':r.grossRent??'',r.rentRequired===false?'': [...new Set([...(r.issues||[]),...(r.sourceBlockers||[]),...(r.requirements||[])])].join('；'),(r.application?.missingFields||[]).join('；'),r.leaseEvidence?.attachmentIds?.length?'已有關聯，完整性另核對':'本地未關聯完整租約，不等於客戶未提供']);}
}
const cell=v=>'"'+String(v??'').replaceAll('"','""')+'"';await fs.writeFile(path.join(root,'逐案缺項.csv'),'\ufeff'+rows.map(r=>r.map(cell).join(',')).join('\r\n'));
const cards=[];
for(const file of await fs.readdir(root)){
 if(!/^bill-\d+\.json$/.test(file))continue;const record=await read(file),a=record.application;
 const name=file.replace('.json','-電費申請.html');await fs.writeFile(path.join(root,name),readableForm(a));
 const links=[`<a href="${encodeURI(name)}">電費申請預覽</a>`];
 for(const [i,r] of record.rent.items.entries()){const rental=file.replace('.json',`-租金-${i+1}.html`);await fs.writeFile(path.join(root,rental),readableRent(r));links.push(`<a href="${encodeURI(rental)}">租金預覽：${escape(r.grossRent??'缺項見表內')}</a>`);}
 const station=a.fields.find(f=>f.key==='siteName')?.value??record.rent.items[0]?.stationName??'';
 cards.push(`<section><h2>單據 ${record.bill.id} · ${escape(station)}</h2><p>${escape(a.applicationType)} · 金額 ${escape(a.fields.find(f=>f.key==='amount')?.value??'未定')}</p><p>${links.join('　')}</p><ul>${a.pending.map(p=>`<li>${escape(p.message)}</li>`).join('')}</ul></section>`);
}
await fs.writeFile(path.join(root,'成果總覽.html'),`<!doctype html><meta charset="utf-8"><title>本地交付驗證成果</title><style>body{font:16px/1.7 "Microsoft JhengHei",sans-serif;max-width:1100px;margin:40px auto;color:#223047;background:#f5f7fb}section{background:white;border:1px solid #d9e0eb;border-radius:12px;padding:20px;margin:20px 0}h1{font-size:28px}h2{font-size:20px}a{color:#2257a5}aside{padding:20px;background:#fff0cf}</style><h1>本地交付驗證成果 · 2026-12-04</h1><aside>這是舊版測試資料副本升級後的實際 API 輸出，不是客戶遠端驗收。保留缺項，不補造資料；開啟預覽不會送出 EF。${cards.length} 張單據、${inventory.length} 個案場；金額可算不等於憑證／租約／人員資料齊全。</aside><p><a href="${encodeURI('逐案缺項.csv')}">下載逐案缺項清單</a> · <a href="${encodeURI('驗證報告.md')}">驗證範圍與操作說明</a></p>${cards.join('')}`);
console.log(`Rendered ${cards.length} bill previews and ${rows.length-1} inventory rows.`);
