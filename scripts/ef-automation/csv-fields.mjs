export function readFields(text){
 text=text.replace(/^\ufeff/,'');const rows=[];let row=[],cell='',q=false,closed=false;
 for(let i=0;i<text.length;i++){const c=text[i];if(q){if(c==='"'){if(text[i+1]==='"'){cell+='"';i++;}else{q=false;closed=true;}}else cell+=c;continue;}
 if(c==='"'){if(cell||closed)throw Error('Invalid CSV quote');q=true;}else if(c===','||c==='\n'||c==='\r'){row.push(cell);cell='';closed=false;if(c!==','){rows.push(row);row=[];if(c==='\r'&&text[i+1]==='\n')i++;}}else{if(closed)throw Error('Invalid CSV');cell+=c;}}
 if(q)throw Error('Unclosed CSV quote');if(cell||closed||row.length){row.push(cell);rows.push(row);}
 if(rows.shift()?.join(',')!=='欄位鍵,欄位名稱,值,狀態,資料來源')throw Error('請選平台匯出的申請CSV');
 const fields={};for(const r of rows){if(r.length!==5||Object.hasOwn(fields,r[0]))throw Error('CSV欄數或重複欄位錯誤');fields[r[0]]=/^'[\s]*[=+\-@]/.test(r[2])?r[2].slice(1):r[2];}
 if(!['payment','invoice'].includes(fields.applicationType))throw Error('CSV缺少申請類型');
 return fields;
}
const P='#MasterPage_MasterPageContent_';
const companies={'雲豹能源科技股份有限公司':'001','京承能源股份有限公司':'002','辰宇能源股份有限公司':'003'};
export function companyCode(f){const known=companies[(f.companyName||'').trim()],provided=(f.companyCode||'').trim();if(known&&provided&&provided!==known)throw Error('公司名稱與EF代碼不一致');if(known)return known;return /^\d{3}$/.test(provided)?provided:'';}
function date(value){if(!value)return '';const s=value.replaceAll('-','/');if(!/^\d{4}\/\d{2}\/\d{2}$/.test(s))throw Error('付款日期需YYYY/MM/DD');const d=new Date(s.replaceAll('/','-')+'T00:00:00Z');if(!Number.isFinite(+d)||d.toISOString().slice(0,10)!==s.replaceAll('/','-'))throw Error('付款日期無效');return s;}
export function dataOperations(type,f){
 if(f.applicationType!==type)throw Error('選項與CSV申請類型不符');
 const base=type==='payment'?'odmfa002a':'odmfa012',ops=[];
 const text=(label,selector,value)=>ops.push({label,selector,value,kind:value?'text':'missing'});
 text('公司代碼',P+base+'003_txt',companyCode(f));
 for(const [key,s,label] of [['applicationDate','004','申請日期'],['department','005','部門'],['applicant','006','申請人']])ops.push({label,selector:P+base+s+'_txt',value:key==='applicationDate'?date(f[key]):f[key],kind:f[key]?'text':'preserve'});
 const radio=(label,s,i)=>ops.push({label,selector:P+base+s+'_ctrolRadio'+i,kind:'radio'});
 if(type==='invoice'){
  radio('開立發票','007',0);
  for(const [key,s,label] of [['counterpartyName','008','收款對象'],['amount','010','未稅金額'],['summary','011','項目說明'],['expectedReceiptDate','012','預計收款日'],['counterpartyTaxId','020','統編']]) {
   // White optional field in the captured EF invoice form. Keep it blank when
   // absent, matching platform validation; do not fabricate a buyer tax ID.
   if(key==='counterpartyTaxId'&&!f[key])continue;
   text(label,P+base+s+'_txt',key==='expectedReceiptDate'?date(f[key]):f[key]);
  }
  return ops;
 }
 radio('一般付款','030',0);
 if(/有合約|有合約簽/.test(f.contractOption||'')||f.applicationKind==='rent')radio('合約選項','010',0);else if(/無合約/.test(f.contractOption||''))radio('合約選項','010',1);
 radio('廠商','013',1);
 text('申請摘要',P+base+'031_txt',f.summary);
 text('付款對象','[data-energy-payee="true"]',f.counterpartyName||f.payee);
 if(f.expenseDescription||f.applicationKind==='rent')ops.push({label:'費用說明',semantic:true,value:f.expenseDescription,kind:f.expenseDescription?'text':'missing'});
 const methods={'現金':0,'匯款':1,'匯款(請附存摺影本)':1,'匯款（請附存摺影本）':1,'支票':2,'自動扣款':3,'預支報銷':4};
 if(Object.hasOwn(methods,f.paymentMethod))radio('付款方式','020',methods[f.paymentMethod]);else ops.push({label:'付款方式',kind:'missing'});
 if(f.paymentDate){radio('指定付款日','022',1);text('付款日期',P+base+'023_txt',date(f.paymentDate));}else if(f.applicationKind!=='rent'&&f.paymentTerms==='依公司正常請款規定')radio('付款條件','022',0);else ops.push({label:'付款日期',kind:'missing'});
 if(/^無[，,、]?\s*(後補|候補|發票後補)$/.test(f.voucherStatus||''))radio('憑證後補','027',0);
 else if(/^有[，,、：:]?\s*/.test(f.voucherStatus||'')){
  radio('已有憑證','027',1);
  text('憑證內容','[data-energy-voucher="true"]',f.voucherDescription||f.voucherStatus.replace(/^有[，,、：:]?\s*/,''));
 }else ops.push({label:'憑證內容待定位',kind:'missing'});
 let lines=[];if(f.paymentLineItems){lines=JSON.parse(f.paymentLineItems);if(!Array.isArray(lines))throw Error('Invalid line items');}
 const line=lines[0]||{description:f.summary,amount:f.amount,currency:f.currency};
 if(line.amount!=null&&line.amount!==''&&!/^\d+(\.\d+)?$/.test(String(line.amount)))throw Error('金額格式不符');
 text('明細申請事由',P+'odmfa002b007_txt',line.description);
 ops.push({label:'幣別',selector:P+'odmfa002b006_ddl',kind:line.currency?'select':'missing',value:line.currency});
 text('明細金額',P+'odmfa002b005_txt',line.amount==null?'':String(line.amount));
 if(lines.length>1)ops.push({label:'尚有其他明細，未新增到EF',kind:'missing'});
 return ops;
}
export async function locatePayee(frame){
 await frame.evaluate(()=>{
  document.querySelectorAll('[data-energy-payee]').forEach(e=>e.removeAttribute('data-energy-payee'));
  const radio=document.querySelector('#MasterPage_MasterPageContent_odmfa002a013_ctrolRadio1');if(!radio)return;
  const r=radio.getBoundingClientRect();
  const matches=[...document.querySelectorAll('input[type=text],input:not([type])')].filter(e=>{const b=e.getBoundingClientRect();return !e.readOnly&&!e.disabled&&b.width>0&&b.height>0&&b.left>=r.right&&Math.min(b.bottom,r.bottom)>Math.max(b.top,r.top);});
  if(matches.length===1)matches[0].setAttribute('data-energy-payee','true');
 });
}
export async function locateVoucher(frame){
 await frame.evaluate(()=>{
  document.querySelectorAll('[data-energy-voucher]').forEach(e=>e.removeAttribute('data-energy-voucher'));
  const radio=document.querySelector('#MasterPage_MasterPageContent_odmfa002a027_ctrolRadio1');if(!radio?.checked)return;
  const r=radio.getBoundingClientRect();
  const matches=[...document.querySelectorAll('input[type=text],input:not([type])')].filter(e=>{const b=e.getBoundingClientRect();return !e.readOnly&&!e.disabled&&b.width>0&&b.height>0&&b.left>=r.right&&Math.min(b.bottom,r.bottom)>Math.max(b.top,r.top);});
  if(matches.length===1)matches[0].setAttribute('data-energy-voucher','true');
 });
}
export async function checkCompany(frame,type,f){
 if(!f.companyName)return {label:'公司名稱帶出核對',status:'missing_value'};
 const selector=P+(type==='payment'?'odmfa002a':'odmfa012')+'003_txt';
 for(let n=0;n<16;n++){
  const text=await frame.locator(selector).evaluate(e=>e.closest('tr')?.innerText||'').catch(()=>'');
  if(text.includes(f.companyName.trim()))return {label:'公司名稱帶出核對',status:'matched_ui',actual:f.companyName};
  await new Promise(r=>setTimeout(r,500));
 }
 return {label:'公司名稱帶出核對',status:'mismatch',reason:'代碼已填入，但尚未確認EF帶出預期公司名稱'};
}
export async function checkCounterparty(frame,type,f){
 const normal=v=>String(v).replace(/\s+/g,' ').trim();
 const expected=normal(f.counterpartyName||f.payee||'');
 const selector=type==='invoice'?P+'odmfa012008_txt':'[data-energy-payee="true"]';
 if(!expected)return false;
 const c=frame.locator(selector);
 if(await c.count()!==1||!await c.isVisible()||normal(await c.inputValue())!==expected)return false;
 // Plain-text counterparties need readback, not a nonexistent registry lookup.
 // A real query control still requires additional linkage evidence; do not assume typing selected a record.
 return c.evaluate(e=>{
  const scope=e.closest('table')||e.closest('tr')||e.parentElement;
  return !!scope&&!scope.querySelector('[name="QryButton"], [id$="_btn"][name="QryButton"]');
 });
}
