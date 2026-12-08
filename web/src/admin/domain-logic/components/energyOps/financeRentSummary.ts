type Contribution={income?:string|number|null;sourceContributionRaw?:string|null;start?:string;end?:string};
export type FinanceRentData={grossRent?:string|null;sourceContributions?:Contribution[];financeSummary?:{missing?:string[]};notes?:string[];issues?:string[];requirements?:string[];warnings?:string[]};
export const financeMoney=(v:unknown)=>v==null?'待補':Number(v).toLocaleString('zh-TW',{maximumFractionDigits:8});
export function financeRentSummary(r:FinanceRentData){
 return {complete:r.grossRent!=null,amounts:(r.sourceContributions??[]).filter(c=>c.income!=null),missing:r.financeSummary?.missing??[]};
}
export function financeRentNotices(r:FinanceRentData){
 const known=financeRentSummary(r).amounts.length>0;
 return [...new Set([...(r.notes??[]),...(r.issues??[]),...(r.requirements??[]),...(r.warnings??[])])].filter(n=>!(known&&n.includes('incomeAmount')));
}
const esc=(v:unknown)=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
export function financeRentHtml(r:FinanceRentData){
 const s=financeRentSummary(r);
 const next=s.missing.filter(x=>/結算|電費單|歸屬/.test(x));
 const later=s.missing.filter(x=>!next.includes(x));
 return `<section style="padding:18px;background:#edf5fb;border:1px solid #c7dbea;margin:16px 0"><h2>${s.complete?'本期應付租金':'已收到的電費與租金試算'}</h2>${s.complete?`<p><strong>${esc(financeMoney(r.grossRent))} 元</strong>；請核對後再確認申請。</p>`:s.amounts.length?s.amounts.map(c=>`<p>${esc(c.start)} ～ ${esc(c.end)}：已收到收入 <b>${esc(financeMoney(c.income))} 元</b>；${c.sourceContributionRaw!=null?`這張單已算出租金 <b>${esc(financeMoney(c.sourceContributionRaw))} 元</b>（未進位）`:'租金公式尚有缺項'}。</p>`).join(''):'<p>尚未收到可計算的來源資料。</p>'}${!s.complete?'<p><strong>整期應付租金：尚未結算。</strong>上列金額保留，不當作整期付款金額。</p>':''}${next.length?`<h3>下一步</h3><ul>${next.map(x=>`<li>${esc(x)}</li>`).join('')}</ul>`:''}${later.length?`<details><summary style="cursor:pointer">正式申請前另有 ${later.length} 項資料需核對（展開查看）</summary><ul>${later.map(x=>`<li>${esc(x)}</li>`).join('')}</ul></details>`:''}</section>`;
}
