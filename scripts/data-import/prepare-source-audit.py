"""Create a guarded correction package from a snapshot and verified originals.
Usage: python prepare-source-audit.py SNAPSHOT ASSET_XLSX SOURCE_DIR OUTPUT
Only changed fields are imported; target manual edits are not overwritten.
"""
import copy, hashlib, json, sys
from pathlib import Path
import openpyxl
snapshot, asset, sources, output = map(Path, sys.argv[1:])
rows = json.loads(snapshot.read_text(encoding='utf-8-sig'))
sheet = openpyxl.load_workbook(asset, data_only=True)['0. 資產及義務項目清單']
items=[]
for entry in rows:
 for record in entry['rules']:
  before=record['rule']; after=copy.deepcopy(before); station=entry['station']
  row=before.get('sourceRow'); meter=lambda s:''.join(c for c in str(s or '') if c.isdigit())
  # Names/project codes are not substitutes for a mismatched meter.
  if row and before.get('sourceValues',{}).get('R')==sheet[f'R{row}'].value:
   deadline=sheet[f'BD{row}'].value
   if not after.get('paymentDeadline') and isinstance(deadline,str) and deadline.strip() not in ['', 'N/A','-','無']:
    after['paymentDeadline']=deadline.strip()
    after['paymentDeadlineSource']=f'資產管理清單2026.xlsx／0. 資產及義務項目清單 BD{row}'
  m=meter(station['customerNumber'])
  if not after.get('payeeKind') and str(after.get('payee','')).endswith(('股份有限公司','有限公司')):
   after['payeeKind']='company'
  if after.get('payeeKind')=='company' and after.get('taxMode')=='added' and after.get('taxPercent') is None:
   after['taxPercent']='5'
   after['taxPercentSource']='原表明列外加、受款人為公司；依本案已確認公司租金外加5%規則，可由財務修正；不推定含稅或免稅案'
  if m=='05793862929':
   after['verifiedSettlementPeriods']=[{'start':'2026-08-01','end':'2026-08-31','source':'永大付款原件第1–2頁；僅此歷史期別'}]
   after.update(taxPercent='5',taxMode='added',rounding='total',paymentDeadline='收到地主發票或收據次日起十五個工作日內匯付。')
   after['verifiedSettlementPeriods'][0].update(formulaConfirmed=True,transfer=False)
   after['verifiedWorksheet']={'file':'京承_永大特殊鋼支付租金_20260910.pdf','pages':[1,2],'periodStart':'2026-08-01','periodEnd':'2026-08-31','generationKwh':175196,'feedInTariff':'5.2148','baseRent':164450,'tax':8223,'grossRent':172673,'voucherStatus':'有，發票 FD79767774','invoiceTiming':'before','voucherSource':'永大原件第3頁電子發票，2026-09-09，未稅164450、稅8223'}
   after['ruleSource']+='；永大付款原件第1頁公式及稅額、第2頁電號；費率仍逐張取值，不固定為歷史費率'
  if station['name']=='桃園楊梅滿庭芳':
   after['sourceConflicts']=['滿庭芳付款原件第1頁：條文及費率欄10.5%，但74860元收入列租金7486元（按10%），含稅7860元；適用比例需確認。','資產表出租人張修源，付款原件收款人滿庭芳床業有限公司；請確認代收關係與EF付款對象。']
   after['paymentDeadline']='收到台電電費給付後25日內；原件另有年度保證發電量及次年3月20日前年度結算條款。'
   after['verifiedWorksheet']={'file':'京承_滿庭芳付款申請_20260401.pdf','page':1,'income':74860,'contractPercent':'10.5','worksheetBase':7486,'worksheetGross':7860,'conflict':True}
  if m in ['19441548062','19441548073']:
   after.update(taxPercent='5',taxMode='added',rounding='total')
   after['verifiedSettlementPeriods']=[{'start':'2026-09-01','end':'2026-09-30','formulaConfirmed':True,'transfer':True,'source':'北港付款原件第1至4頁，兩張台電單及合併轉供單'}]
   after['paymentGroup']={'key':'jinjichang-beigang','meters':['19441548062','19441548073'],'calculation':'aggregateThenRound','source':'金吉昌北港付款原件第1頁合併試算及租約增補條款、第4頁雙電號'}
   after['paymentDeadline']='收到對帳單之日起10日內支付；原件增補條款第4條第3項。'
   after['paymentDeadlineSource']='金吉昌北港付款原件第1頁；資產表每月20–25日為作業提示，未作為固定付款日'
   after['sourceWarnings']=list(dict.fromkeys(after.get('sourceWarnings',[])+['北港1、2合併付款範例為615489元收入、51701元含稅租金；不可把整份合併收入重複算到兩個案場。']))
   after['verifiedWorksheet']={'file':'京承_金吉昌(原金聯北港)付款申請_20261027(發票候補).pdf','pages':[1,2,3,4],'meters':['19-44-1548-06-2','19-44-1548-07-3'],'combinedIncome':615489,'combinedBaseRent':49239,'combinedTax':2462,'combinedGrossRent':51701,'scope':'combinedReferenceOnly'}
  if m=='00601600795':
   after.update(calculationType='generationTariff',rounding='perReceipt')
   after['verifiedSettlementPeriods']=[{'start':'2025-12-10','end':'2026-06-08','label':'115年第1期（1–6月收到的三張電費單）','source':'立法院115年第1期會計師計算表第3頁；原件明列三張計費起訖，不外推下一期'}]
   after['verifiedSettlementPeriods'][0].update(formulaConfirmed=True,transfer=False)
   after['verifiedWorksheet']={'file':'立法院115年第1期付款公文及會計師計算表','page':3,'periodStart':'2025-12-10','periodEnd':'2026-06-08','baseRent':43161,'scope':'historicalPeriodOnly','receiptAmounts':[10214,14863,18084]}
   after['ruleSource']+='；立法院會計師計算表第3頁：度數×躉購費率×15.09%，三張逐筆取整加總43161；半年依收單月份歸期，年度最低額於第二期結算。'
  if m=='03432888886':
   after['verifiedSettlementPeriods']=[{'start':'2026-07-16','end':'2026-10-18','source':'蘇澳付款原件第1、4頁與試算表；僅此歷史期別，不推算下一季'}]
   after['verifiedSettlementPeriods'][0].update(formulaConfirmed=True,transfer=False)
   after.update(minimumBasis='untaxed',taxPercent='5',taxMode='added',rounding='total')
   after['sourceMissing']=[x for x in after.get('sourceMissing',[]) if x!='minimumBasis']
   after['sourceWarnings']=[x for x in after.get('sourceWarnings',[]) if '最低額含稅' not in x and '最低額比較尚未完成' not in x]
   after['verifiedWorksheet']={'file':'115.10.28_京承_(四號倉庫)發函蘇澳港支付租金.pdf','pages':[2,4,5],'periodStart':'2026-07-16','periodEnd':'2026-10-18','income':924866,'baseRent':73989,'tax':3699,'grossRent':77688,'paymentDeadline':'2026-11-30','scope':'historicalPeriodOnly'}
   after['ruleSource']+='；蘇澳付款原件第5頁：未稅收入8%、每月最低8000；第2、4頁核對未稅73989、稅3699。歷史繳款期限不套用下一期。'
  if m=='11241010948':
   after.update(tierSchedule='shijia-115-original',validFrom='2026-09-24',validTo='2036-08-23',annualRent=64419,basis='gross')
   after['annualAdjustmentEvidence']={'source':'獅甲115公證書第4–6頁','scope':'僅獅甲國中','implementationStatus':'向上級距已實作；整5%邊界及200%以上變更契約需確認'}
   after['renewalEvidence']={'file':'獅甲公證書_115.pdf','pages':[3,4,5,6],'validFrom':'2026-09-24','validTo':'2036-08-23','firstDueDate':'2027-07-27','lastDueDate':'2036-07-27','annualRent':64419}
   after['paymentDeadline']='依續約：第一期2027/7/27前，其後每年7/27前至2036年；應提前30天寄送參考年租金明細，實際依繳款通知期限付款。'
   after['sourceMissing']=[x for x in after.get('sourceMissing',[]) if x!='annualAdjustmentTierImplementation']
   after['sourceWarnings']=list(dict.fromkeys(after.get('sourceWarnings',[])+['續約2026/9/24生效，資產表12/28–12/27為既有週期；續約首期結算區間仍須核對，不直接沿用舊週期。']))
   after['ruleSource']+='；獅甲115公證書第3–6頁逐頁核對；級距向上取，整5%邊界保留待確認'
  if m=='19493868194':
   after['payeeKind']='individual'
   after['paymentComponents']=[{'payee':name,'cycleMonths':6,'annualAmountReference':annual,'fixedAmount':amount,'incomeTax':it,'supplementaryPremium':premium,'netPayment':net,'sourceSheet':'(京承)柯進丁租金計算表.xlsx／115','sourceRow':row,'evidenceKind':'formulaWorksheet','deductionFormula':'每筆>20000：所得稅10%無條件捨去；補充保費2.11%四捨五入；淨額=租金-扣項（僅此來源規則）'} for name,annual,amount,it,premium,net,row in [('柯進來',121638,60819,6081,1283,53455,4),('柯進學',161424,80712,8071,1703,70938,5),('柯進丁',55290,27645,2764,583,24298,6)]]
   after['cycleAnchor']='2026-01-01'
   after['cycleAnchorSource']='(京承)柯進丁租金計算表.xlsx／115 C4、C7：1-6月、7-12月；不是租約生效日期'
   after['ruleSource']+='；(京承)柯進丁租金計算表.xlsx／115 E4:H9 已核對公式與快取值；三位地主分別計算扣項，不均分'
  if before!=after:
   items.append({'customerNumber':station['customerNumber'],'projectCode':station['projectCode'],'canonicalName':station['name'],'before':before,'after':after})
output.parent.mkdir(parents=True,exist_ok=True)
output.write_text(json.dumps({'schema':'energy-rent-portable-v1','items':items},ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps({'corrections':len(items)},ensure_ascii=False))
