// node reconcile-rent-1217.mjs snapshot.json PDF目錄 output.json
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {planEntry} from './import-rent-package.mjs';

const evidence=JSON.parse(fs.readFileSync(new URL('rent-evidence-20261217.json',import.meta.url)));
const [snapshot,dir,out]=process.argv.slice(2);
const hashes=new Set(fs.readdirSync(dir).filter(f=>/\.pdf$/i.test(f)).map(f=>createHash('sha256').update(fs.readFileSync(path.join(dir,f))).digest('hex')));
const sites=JSON.parse(fs.readFileSync(snapshot,'utf8').replace(/^\uFEFF/,''));
const stations=sites.map(s=>({...s,customerNumber:s.meter}));
const find=code=>{
 const hits=sites.flatMap(s=>s.rules.filter(r=>r.rule.sourceProjectCode===code).map(r=>[s,r]));
 assert.equal(hits.length,1,code);
 return hits[0];
};
const meters=['108RJC0040','108RJC0041'].map(k=>find(k)[0].meter.replace(/\D/g,''));
assert.equal(new Set(meters).size,2);
const items=[];
for(const [code,proof] of Object.entries(evidence)){
 assert(proof.files.every(h=>hashes.has(h)),code+' 缺原件或版本不同');
 const [s,row]=find(code),{stationId,leaseEvidence,...before}=row.rule;
 assert.equal(before.sourceKey,'asset-rent:'+code);
 assert.equal(before.status,'pending');
 assert(!before.cycleAnchor&&!before.tierSchedule&&!before.paymentGroup&&!before.periodAllocationMethod&&!before.evidence1217);
 const a=structuredClone(before),n=proof.case;
 a.evidence1217=proof;
 let resolved=[],note;
 if(n<=20){
   assert.equal(a.calculationType,'annualReference');
   assert.equal(a.basis,'gross');
   assert.equal(+a.percent,n===19?8:10);
   assert.equal(+a.annualRent,n===19?87922:169708);
   assert.equal(a.cycleMonths,12);
   if(n===18){
     a.cycleAnchor='2017-12-08';
     a.validTo='2027-11-07';
     a.paymentDeadline='依增補第2至10期每年1月7日前，末期不足一年按使用期間比例。內部11/15發函、12/15付款。';
     a.installmentReference={annual:169708,firstDue:'簽訂後30日內',lastDue:'2027-01-07',capacityKw:276.12};
     note='變更協議頁1–2，年額169,708。105、106年退還280,956及履保差額不計入正常租金。未附原約調整級距。';
   }else{
     Object.assign(a,{tierSchedule:'school-inward-5',annualAdjustmentMethod:'school-inward-5',tolerancePercent:5,
       cycleAnchor:'2017-07-01',validFrom:n===19?'2017-07-01':'2017-07-31',validTo:n===19?'2027-06-29':'2027-06-30',rounding:'total'});
     resolved=['annualAdjustmentMethod','tolerancePercent'];
     note=n===19?'公證租約頁5–8，含稅收入8%，年基準87,922。':'公證租約頁5–6及協議、第二期函，含稅收入10%，調整年基準169,708。第一期多繳29,037僅第二期抵扣。';
     if(n===20)a.historicalOffset={installment:2,priorPaid:198745,credit:29037,paid:140671};
   }
 }else if(n===24||n===25){
   assert.equal(+a.percent,16);assert.equal(a.basis,'untaxed');assert.equal(a.cycleMonths,6);
   assert.equal(a.taxMode,'added');assert.equal(a.payee,'靜宜大學');
   Object.assign(a,{cycleAnchor:'2026-01-01',transfer:true,taxPercent:'5',rounding:'total',
     saleRates:{taipower:'4.4852',transfer:'4.5352'},
     paymentGroup:{key:'providence-108RJC0040-41',meters,source:'靜宜增補頁3、115年上半年計算表',calculation:'aggregateThenRound'}});
   resolved=['taxPercent'];
   note='兩期合併，台電購電度數×4.4852、轉供度數×4.5352，合計×16%取整後外加5%。';
 }else{
   assert.equal(a.calculationType,'fixed');assert.equal(a.fixedUnit,'year');
   assert.equal(+a.fixedAmount,({26:1700000,27:66630,28:464723})[n]);
   assert.equal(a.cycleMonths,({26:6,27:12,28:3})[n]);
   if(n===26){
     Object.assign(a,{cycleAnchor:'2024-01-01',periodAllocationMethod:'calendarHalfDays',periodAllocationUnknown:false,rounding:'total',taxPercent:'5',
       paymentDeadline:'1、7月15日前確認，25日前開票，收票次月25日前付款，假日順延至下個工作日'});
     resolved=['periodAllocationMethod'];
     note='完整半年按當年實際天數分攤（2024及2026付款表）。不足半年依租約第三條按實際日數除365，另核起迄。';
   }else if(n===27){
     assert.equal(a.taxMode,'added');
     a.ownerAnnualAmounts=[33315,33315];
     a.sourceWarnings=['台綠函載已支付至2026/2/17，後續由京承辦理。先核對付款涵蓋日及憑證，避免重付。'];
     note='兩份第二租約頁1、9，各1/2、1,110.5平方公尺、未稅33,315。115/9/8函未列後續加稅方式。';
   }else{
     assert.equal(a.sourceConflicts.length,1);assert.match(a.sourceConflicts[0],/48,022/);
     Object.assign(a,{cycleAnchor:'2026-01-01',periodAllocationMethod:'ownerQuarterBalance',periodAllocationUnknown:false,
       sourceConflicts:[],rounding:'total',quarterOwners:[{name:'陳豐裕',annual:416701,regular:104175},{name:'陳冠霖',annual:48022,regular:12005}]});
     note='28-1付款明細按兩人分列，第四季分戶補差。116,180及116,183均為請款額，扣繳以當期憑證為準。不足季按日比例併下期。';
   }
 }
 a.sourceMissing=(a.sourceMissing??[]).filter(k=>!resolved.includes(k));
 a.notes=[note,...(a.notes??[])];
 const entry={updateOnly:true,requireUnchanged:['sourceProjectCode','calculationType','cycleMonths','fixedAmount','fixedUnit','basis','percent','annualRent','payee','status','taxMode'],
   canonicalName:s.name,projectCode:code,customerNumber:s.meter,before,after:a};
 const plan=planEntry(entry,stations,s.rules);
 assert.equal(plan.action,'update');
 assert.equal(planEntry(entry,stations,[{...row,rule:plan.after}]).action,'unchanged');
 items.push(entry);
}
fs.writeFileSync(out,JSON.stringify({schema:'energy-rent-portable-v1',items},null,2),{flag:'wx'});
console.log(items.length+' 件原件核對、增量及重複套用檢查通過');
