import test from 'node:test';import assert from 'node:assert/strict';import {parseReceivedDate,readReceivedDate} from './received-date.mjs';
import {chromium} from '../../../outlook-web-collector/node_modules/playwright-core/index.mjs';
test('explicit mail dates only; Taiwan timezone and no invented years',()=>{assert.equal(parseReceivedDate('2026年12月25日 星期五'),'2026-12-25');assert.equal(parseReceivedDate('2026-12-31T18:30:00Z'),'2027-01-01');for(const s of ['今天','週二 上午10:44','12/25','2026/02/30'])assert.equal(parseReceivedDate(s),null);});
test('date comes from selected mail row, not body or another message',async()=>{const b=await chromium.launch({channel:'msedge',headless:true});try{const p=await b.newPage();await p.setContent('<div role="option" aria-selected="false"><time datetime="2026-01-01">other</time></div><div role="option" aria-selected="true"><span title="2026年12月25日">12/25</span></div><div role="document"><time datetime="2026-05-01">quoted mail</time></div>');assert.equal((await readReceivedDate(p)).receivedDate,'2026-12-25');await p.setContent('<div role="option" aria-selected="true"><span>今天</span></div>');assert.equal((await readReceivedDate(p)).receivedDate,null);}finally{await b.close();}});

test('Outlook full localized dates only',()=>{
 assert.equal(parseReceivedDate('收到時間：星期三，2026年12月16日週三 上午10:00'),'2026-12-16');
 assert.equal(parseReceivedDate('2026/12/16(三) 上午10:00'),'2026-12-16');
 assert.equal(parseReceivedDate('週三 上午10:00'),null);
});
