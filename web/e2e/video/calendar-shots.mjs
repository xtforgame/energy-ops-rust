// 只由 isolated.py 在本次新建的示範容器內建立行事曆案例。
import path from 'node:path';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import puppeteer from 'puppeteer';
import * as H from '../lib/energyOpsHarness.ts';

const { E2E_VIDEO_CONTAINER: container, E2E_BASE_URL: base, SHOTS_DIR: OUT } = process.env;
const ORG = Number(process.env.E2E_ORG_ID);
if (!/^eo-video-[a-f0-9]{16}$/.test(container) || !/^http:\/\/127\.0\.0\.1:[0-9]+$/.test(base)
    || !Number.isSafeInteger(ORG) || ORG < 1 || !OUT || !process.env.E2E_DEMO_PASSWORD) {
  throw new Error('請使用 isolated.py 啟動錄影');
}
const psql = sql => execFileSync('docker', ['exec', container, 'psql', '-U', 'energy',
  '-d', 'eo_video', '-v', 'ON_ERROR_STOP=1', '-qAt', '-c', sql], { encoding: 'utf8' }).trim();

// ---------- 假資料 ----------
const one = (sql) => Number(psql(sql).split('\n').pop());
const company = one(`INSERT INTO tbl_energy_landowner (organization_id,name,status) VALUES (${ORG},'合成子公司甲（假）','active') RETURNING id`);
const owner = one(`INSERT INTO tbl_energy_landowner (organization_id,name,status) VALUES (${ORG},'合成出租方（假）','active') RETURNING id`);
const station = (cn, name) => one(`INSERT INTO tbl_energy_station (organization_id,landowner_id,customer_number,name,status,spv_payee_id) VALUES (${ORG},${owner},'${cn}','${name}','operating',${company}) RETURNING id`);
const sA = station('FAKE-Q50-0001', '假案場 Q50');
const sB = station('FAKE-DAY12-01', '假案場 同日十二件');
const sC = station('FAKE-RENT-001', '假案場 租金');
// 驗收退回 4：55 個沒有收信歷史、也沒設 B03 的假案場 → 待確認超過 50 筆，要能翻頁看到全部。
for (let i = 1; i <= 55; i += 1) station(`FAKE-PEND-${String(i).padStart(3, '0')}`, `假待補設定 ${String(i).padStart(2, '0')}`);
const bill = (sid, doc, start, end, received, extra = '') => {
  const b = one(`INSERT INTO tbl_energy_bill (organization_id,station_id,customer_number_raw,billing_period_start,billing_period_end,review_status,doc_type,approval_state${extra ? `,${extra.split('=')[0]}` : ''}) VALUES (${ORG},${sid},'FAKE-${sid}','${start}','${end}','reviewed','${doc}','approved'${extra ? `,'${extra.split('=')[1]}'` : ''}) RETURNING id`);
  const batch = one(`INSERT INTO tbl_energy_ingest_batch (organization_id,submitted_at,data) VALUES (${ORG},clock_timestamp(),'{"mailSources":[{"messageId":"fake-${b}","receivedDate":"${received}"}]}') RETURNING id`);
  psql(`INSERT INTO tbl_energy_ingest_item (organization_id,batch_id,bill_id,status) VALUES (${ORG},${batch},${b},'extracted')`);
  return b;
};
const Q50 = [25, 23, 23, 26, 23, 28, 26, 25, 24, 27, 18, 21];
for (let i = 0; i < 12; i += 1) {
  const y = 2025 + Math.floor((10 + i) / 12); const m = ((10 + i) % 12) + 1; // 2025-11 … 2026-10
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const ry = m === 12 ? y + 1 : y; const rm = m === 12 ? 1 : m + 1;
  const p = (n) => String(n).padStart(2, '0');
  bill(sA, 'renewableSurplus', `${y}-${p(m)}-01`, `${y}-${p(m)}-${last}`, `${ry}-${p(rm)}-${p(Q50[i])}`);
}
// B03：案場設定首次期別與月週期，由既有檢查器自己產生 25 日檢查事件（不手塞）。
psql(`UPDATE tbl_energy_station SET data=jsonb_set(COALESCE(data,'{}'::jsonb),'{billReminderSchedule}','{"state":"active","intervalMonths":1,"firstDueMonth":"2026-12","firstPeriodStart":"2026-11-01","firstPeriodEnd":"2026-11-30"}'::jsonb), enabled=true WHERE id=${sA}`);
psql(`INSERT INTO tbl_energy_calendar_event (organization_id,station_id,event_date,kind,title,status) SELECT ${ORG},${sB},DATE '2026-12-23','manual','假事件 第 '||g||' 件（同日十二件）',CASE WHEN g<=2 THEN 'overdue' WHEN g=12 THEN 'done' ELSE 'pending' END FROM generate_series(1,12) g`);
psql(`INSERT INTO tbl_energy_calendar_event (organization_id,station_id,event_date,kind,title,status) VALUES (${ORG},${sB},'2026-12-30','manual','假事件 跨月週（12/30）','pending'),(${ORG},${sB},'2027-01-02','manual','假事件 跨月週（1/2）','pending')`);
bill(sB, 'consumptionDevice', '2026-11-01', '2026-11-30', '2026-12-05', 'due_date=2026-12-18');
bill(sB, 'renewableNoSurplus', '2026-11-01', '2026-11-30', '2026-12-08');
// 追加交辦（影片與落點）：合約到期事件（落在受款對象合約頁籤）、天能售電單（承辦已存預計收款日 12/30）。
const contract = one(`INSERT INTO tbl_energy_contract (organization_id,landowner_id,contract_no,valid_from,valid_to) VALUES (${ORG},${owner},'FAKE-C-001','2025-01-01','2026-12-29') RETURNING id`);
psql(`INSERT INTO mn_energy_contract_station (contract_id,station_id) VALUES (${contract},${sC})`);
const tn = bill(sB, 'retailerSale', '2026-11-01', '2026-11-30', '2026-12-02');
psql(`UPDATE tbl_energy_bill SET customer_number_raw='FAKE-TN-01', ocr_raw='{"record":{"fields":{"buyerName":{"value":"天能綠電股份有限公司"}}}}'::jsonb, data=COALESCE(data,'{}'::jsonb)||'{"easyflowApplication":{"values":{"expectedReceiptDate":"2026-12-30"}}}'::jsonb WHERE id=${tn}`);
// 母場審查 R1：手動單案場——7～9 月期有收信樣本；10 月期是有效手動上傳單（批次沒有 mailSources）；B03 11/25 只需台電躉購。
const sM = station('FAKE-MANUAL-01', '假案場 手動單');
for (const [a, b, r] of [['2026-07-01', '2026-07-31', '2026-08-20'], ['2026-08-01', '2026-08-31', '2026-09-20'], ['2026-09-01', '2026-09-30', '2026-10-20']]) bill(sM, 'renewableSurplus', a, b, r);
const manualBill = one(`INSERT INTO tbl_energy_bill (organization_id,station_id,customer_number_raw,billing_period_start,billing_period_end,review_status,doc_type,approval_state) VALUES (${ORG},${sM},'FAKE-${sM}','2026-10-01','2026-10-31','reviewed','renewableSurplus','approved') RETURNING id`);
const manualBatch = one(`INSERT INTO tbl_energy_ingest_batch (organization_id,submitted_at,data) VALUES (${ORG},clock_timestamp(),'{}') RETURNING id`);
const manualItem = one(`INSERT INTO tbl_energy_ingest_item (organization_id,batch_id,bill_id,status) VALUES (${ORG},${manualBatch},${manualBill},'extracted') RETURNING id`);
psql(`UPDATE tbl_energy_station SET data=jsonb_set(COALESCE(data,'{}'::jsonb),'{billReminderSchedule}','{"state":"active","intervalMonths":1,"firstDueMonth":"2026-11","firstPeriodStart":"2026-10-01","firstPeriodEnd":"2026-10-31","expectedDocTypes":["renewableSurplus"]}'::jsonb), enabled=true WHERE id=${sM}`);
// 母場審查 R2：只有 11/30 一筆的假案場（桌機補格看得到、手機只列 12 月）。
const sP = station('FAKE-PAD-0001', '假案場 補格');
psql(`INSERT INTO tbl_energy_calendar_event (organization_id,station_id,event_date,kind,title,status) VALUES (${ORG},${sP},'2026-11-30','manual','假事件 11/30 補格','pending')`);
// 母場審查 R3：排定 12/26、實際發生 12/22 的正式事件。
const scheduled = one(`INSERT INTO tbl_energy_calendar_event (organization_id,station_id,event_date,kind,title,status,occurred_on) VALUES (${ORG},${sC},'2026-12-26','manual','假事件 排定 12/26（實際 12/22）','done','2026-12-22') RETURNING id`);

const browser = await puppeteer.launch({ headless: true, args: [] });
try {
  const page = H.hardenPage(await browser.newPage());
  await page.setViewport({ width: 1440, height: 900 });
  await H.loginAs(page, process.env.E2E_DEMO_EMAIL, process.env.E2E_DEMO_PASSWORD);
  if (!await H.selectOrg(page, ORG)) throw new Error('選不到示範組織');
  const request = async (method, endpoint, body) => {
    const { status } = await H.eapi(page, method, endpoint, body);
    if (!(status >= 200 && status < 300)) {
      throw new Error(`假資料建立失敗：${method} ${endpoint} HTTP ${status}`);
    }
  };
  // 租金：用正式 API 建規則、案場預設付款日，跑一次檢查（產生期別；預估與試算不建通知）。
  const rule = { status: 'confirmed', validFrom: '2026-10-01', cycleAnchor: '2026-10-01', cycleMonths: 1, calculationType: 'fixed', fixedAmount: '8000', fixedUnit: 'month', taxPercent: '0', rounding: 'total', payee: '合成出租方（假）', ruleSource: 'MPW84 假資料', leaseEvidence: { status: 'missing', attachmentIds: [] } };
  await request('POST', `/stations/${sC}/rent-rules`, rule);
  psql(`UPDATE tbl_energy_station SET data=jsonb_set(COALESCE(data,'{}'::jsonb),'{easyflowDefaults}','{"paymentDate":"2026-12-28"}'::jsonb) WHERE id=${sC}`);
  await request('PUT', '/reminder-rules', { rules: [{ kind: 'billExpected', enabled: true }] });
  await request('POST', '/reminders/run-check', { asOf: '2026-12-16' });
  const seedOut = { org: ORG, sA, sB, sC, sM, sP, owner, company, contract, tianneng: tn, manualBill, manualItem, scheduledEvent: scheduled };
  fs.writeFileSync(path.join(OUT, 'seed.json'), JSON.stringify(seedOut, null, 2));
} finally { await browser.close(); }
