import test from 'node:test';import assert from 'node:assert/strict';
import {dataOperations} from '../csv-fields.mjs';
test('unified live entry rejects missing CSV fields and mismatched form mode',()=>{
 assert.throws(()=>dataOperations('payment',{}));assert.throws(()=>dataOperations('payment',{applicationType:'invoice'}));
});
