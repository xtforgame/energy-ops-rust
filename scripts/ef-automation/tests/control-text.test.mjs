import test from 'node:test';import assert from 'node:assert/strict';
import {controlText} from '../unified-demo.mjs';
test('one-line EF controls preserve all descriptions while normalizing only line breaks',()=>{
 assert.equal(controlText('地主甲：100\r\n地主乙：200','INPUT'),'地主甲：100 地主乙：200');
 assert.equal(controlText('甲\n乙','TEXTAREA'),'甲\n乙');
 assert.equal(controlText('100.25','INPUT'),'100.25');
});
