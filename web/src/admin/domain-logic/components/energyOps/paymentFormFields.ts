export const paymentFormSections=[['companyName','公司名稱（負責付款公司）'],['contractOption','有無合約'],['summary','申請摘要'],['counterpartyName','付款對象'],['paymentMethod','付款方式'],['paymentTerms','付款條件'],['voucherStatus','憑證單據']] as const;
type PaymentData={applicationType:string;fields:{key:string;value:string|null}[];paymentLineItems?:{description:string;amount:string;currency?:string}[];lineItems?:{description:string;amount:string;currency?:string}[]};
const esc=(v:unknown)=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
export function applicationFieldRows(data:{applicationType:string;fields:{key:string;label:string;value:string|null}[];missingHandoffFields?:string[]}):string{
 const missing=new Set(data.missingHandoffFields??[]);
 const primary=['companyName','companyCode','department','applicant','applicationDate','counterpartyName','counterpartyTaxId','amount','currency','summary',...(data.applicationType==='invoice'?['expectedReceiptDate']:['contractOption','paymentMethod','paymentTerms','voucherStatus'])];
 // 付款單的七個主欄與總額已列在前一張表，原單對照只補充其餘欄位。
 const shown = new Set<string>(data.applicationType === 'payment' ? [...paymentFormSections.map(([key]) => key), 'amount'] : []);
 const fields=data.fields.filter(f=>!shown.has(f.key)&&(primary.includes(f.key)||missing.has(f.key)||f.value!==null&&f.value!==''));
 fields.sort((a,b)=>(primary.includes(a.key)?primary.indexOf(a.key):100)-(primary.includes(b.key)?primary.indexOf(b.key):100));
 return fields.map(f=>`<tr${missing.has(f.key)?' class="pending"':''}><th>${esc(f.label)}</th><td>${esc(f.value??(missing.has(f.key)?'待補資料':'未提供（不代表必填）'))}</td></tr>`).join('');
}
export function paymentFormHtml(data:PaymentData):string{
 if(data.applicationType!=='payment')return '';
 const val=(k:string)=>data.fields.find(f=>f.key===k)?.value;
 const rows=paymentFormSections.map(([k,label],i)=>`<tr><th>${i+1}. ${label}</th><td>${esc(val(k))||'<span class="missing">待補</span>'}</td></tr>`).join('');
 const lines=data.paymentLineItems??data.lineItems??[];
 return `<h2>電費付款申請｜八項填寫內容</h2><table>${rows}</table><h3>8. 申請事由、幣別、金額（各項分別填寫）</h3><table><tr><th>申請事由</th><th>幣別</th><th>金額</th></tr>${lines.map(l=>`<tr><td>${esc(l.description)}</td><td>${esc(l.currency??'TWD')}</td><td>${esc(l.amount)}</td></tr>`).join('')||'<tr><td colspan="3">費用分項待核對，請見下方原單細項。</td></tr>'}<tr><th colspan="2">付款申請總金額（TWD）</th><td>${esc(val('amount'))}</td></tr></table><p>分項依已核對的原單金額彙整；原始計費細項保留於下方，營業稅不重複加入。</p><h2>其他資料與原單對照</h2>`;
}
