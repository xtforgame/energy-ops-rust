import test from 'node:test';
import assert from 'node:assert/strict';
import {dataOperations} from '../csv-fields.mjs';
test('invoice optional tax id does not block a complete handoff; supplied tax id is filled',()=>{
 const fields={applicationType:'invoice',companyCode:'002',companyName:'京承能源',counterpartyName:'台電',amount:'100',summary:'電費收入',expectedReceiptDate:'2026-12-21'};
 assert.deepEqual(dataOperations('invoice',fields).filter(o=>o.kind==='missing'),[]);
 assert.equal(dataOperations('invoice',{...fields,counterpartyTaxId:'03765704'}).find(o=>o.label==='統編').value,'03765704');
});
