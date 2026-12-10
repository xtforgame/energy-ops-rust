import test from 'node:test';import assert from 'node:assert/strict';
import {dataOperations} from '../csv-fields.mjs';
test('unified live entry rejects missing CSV fields and mismatched form mode',()=>{
 assert.throws(()=>dataOperations('payment',{}));assert.throws(()=>dataOperations('payment',{applicationType:'invoice'}));
});

test('electricity payment does not require optional expense description; rent still does',()=>{
 const f={applicationType:'payment',companyCode:'002',companyName:'京承能源',amount:'100',currency:'TWD',summary:'案場電表租費',counterpartyName:'台電',applicant:'JVSS02',department:'J03102',applicationDate:'2026-12-10',contractOption:'有合約',paymentMethod:'匯款',paymentTerms:'依公司正常請款規定',voucherStatus:'無，後補'};
 assert.equal(dataOperations('payment',f).some(o=>o.label==='費用說明'),false);
 assert(dataOperations('payment',{...f,applicationKind:'rent'}).some(o=>o.label==='費用說明'&&o.kind==='missing'));
});
