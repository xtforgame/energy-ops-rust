type Contribution={billId?:number;income?:string|number|null;sourceContributionRaw?:string|null;sourceContributionGross?:string|null;sourceContributionTax?:string|null;start?:string;end?:string;formulaSummary?:string;trialLabel?:string;note?:string;missingInputs?:string[]};
export type FinanceRentData={periodTrialGross?:string|null;periodTrialBase?:string|null;periodTrialTax?:string|null;periodStart?:string;periodEnd?:string;grossRent?:string|null;sourceContributions?:Contribution[];financeSummary?:{missing?:string[]};notes?:string[];issues?:string[];requirements?:string[];warnings?:string[]};
export const financeMoney=(v:unknown)=>v==null?'待補':Number(v).toLocaleString('zh-TW',{maximumFractionDigits:8});
export function financeRentSummary(r:FinanceRentData){
 return {complete:r.grossRent!=null,amounts:(r.sourceContributions??[]).filter(c=>c.income!=null||c.sourceContributionRaw!=null),missing:r.financeSummary?.missing??[]};
}
export function financeRentNotices(r:FinanceRentData){
 const known=financeRentSummary(r).amounts.length>0;
 return [...new Set([...(r.notes??[]),...(r.issues??[]),...(r.requirements??[]),...(r.warnings??[])])].filter(n=>!(known&&(n.includes('incomeAmount')||n.includes('尚無可計算的售電收入'))));
}
const esc=(v:unknown)=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
export function financeRentHtml(r:FinanceRentData,{showSettlement=true}={}){
 const s=financeRentSummary(r);
 const next=s.missing.filter(x=>/結算|電費單|歸屬/.test(x));
 const later=s.missing.filter(x=>!next.includes(x));
 const trials=s.amounts.map(c=>`<article style="background:white;padding:12px;margin:10px 0"><h3>${esc(c.trialLabel??'本張電費單租金試算')}${c.billId?` · 單據 #${esc(c.billId)}`:''}</h3>${c.start||c.end?`<p>單據期間：${esc(c.start)} ～ ${esc(c.end)}</p>`:''}<p>${esc(c.formulaSummary??'依案場租金比例')}${c.income!=null?`；收入 ${esc(financeMoney(c.income))} 元`:''}</p>${c.sourceContributionRaw!=null?`<p>試算金額：<strong style="font-size:24px">${esc(financeMoney(c.sourceContributionRaw))} 元</strong>（未進位，非整期應付款）</p>`:`<p>待補：${esc(c.missingInputs?.join('、')||'租金比例或收入基底')}</p>`}${c.sourceContributionGross!=null&&c.sourceContributionTax!=null?`<p>依已知稅率與取整方式，本張含稅試算：<strong>${esc(financeMoney(c.sourceContributionGross))} 元</strong>（稅額 ${esc(financeMoney(c.sourceContributionTax))} 元；非整期應付款）</p>`:''}${c.note?`<p>${esc(c.note)}</p>`:''}</article>`).join('');
 return `<section style="padding:18px;background:#edf5fb;border:1px solid #c7dbea;margin:16px 0"><h2>已收到的電費與租金試算</h2>${r.periodTrialBase!=null&&r.periodTrialGross==null?`<article><h3>已知結算區間租金試算</h3><p>${esc(r.periodStart)} ～ ${esc(r.periodEnd)}</p><p>逐筆取整加總：<strong>${esc(financeMoney(r.periodTrialBase))} 元</strong>；稅額及付款條件另依已知資料核對。</p></article>`:''}${r.periodTrialGross!=null&&r.grossRent==null?`<article><h3>已知結算區間試算</h3><p>${esc(r.periodStart)} ～ ${esc(r.periodEnd)}</p><p>含稅試算：<strong>${esc(financeMoney(r.periodTrialGross))} 元</strong>（稅額 ${esc(financeMoney(r.periodTrialTax))} 元）</p><p>依現有來源與公式計算；正式申請前仍須核對下列缺項。</p></article>`:''}${trials||(!s.complete?'<p>尚未收到可計算的來源資料；請查看下方具體缺項。</p>':'')}${!showSettlement?'':s.complete?`<h3>本期應付租金</h3><p><strong>${esc(financeMoney(r.grossRent))} 元</strong>；請核對後再確認申請。</p>`:'<p><strong>整期應付租金：尚未結算。</strong>單筆試算照常保留，不因結算區間缺漏而留白。</p>'}${next.length?`<h3>結算區間與缺少單據</h3><ul>${next.map(x=>`<li>${esc(x)}</li>`).join('')}</ul>`:''}${later.length?`<details><summary style="cursor:pointer">正式申請前另有 ${later.length} 項資料需核對（展開查看）</summary><ul>${later.map(x=>`<li>${esc(x)}</li>`).join('')}</ul></details>`:''}</section>`;
}
