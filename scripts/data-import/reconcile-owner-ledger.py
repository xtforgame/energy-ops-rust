import json,hashlib,re,calendar,sys,openpyxl
from pathlib import Path
book,snapshot,out=map(Path,sys.argv[1:])
sites=json.loads(snapshot.read_text(encoding='utf8'))
sha=hashlib.sha256(book.read_bytes()).hexdigest()
w=openpyxl.load_workbook(book,read_only=True,data_only=True)
assets,owners,ledger=([None]+list(w.worksheets[i].values) for i in (2,3,4))
items=[]
def add(site,key,**updates):
 assert len(site['rules'])<=1
 before=site['rules'][0]['rule'] if site['rules'] else {}
 assert before.get('status','pending')=='pending'
 after=dict(before or dict(sourceKey=key,sourceSha256=sha,status='pending',leaseEvidence=dict(status='missing',attachmentIds=[])))
 after.update(updates)
 items.append(dict(canonicalName=site['name'],projectCode=site['projectCode'],customerNumber=site['customerNumber'],before=before,after=after))
def bycode(code):
 s,=[x for x in sites if x['projectCode']==code]
 return s
for n,r in enumerate(assets[1:],1):
 if r[7]!='業主自建案' or r[2]=='#N/A':continue
 s=bycode(r[2]); assert s['name']==r[3]
 add(s,'asset-rent:'+r[2],sourceProjectCode=r[2],classificationConfirmed=True,rentRequired=False,calculationType='notApplicable',ruleSource=f'{book.name} 資產及義務項目清單 H{n}；035 R-0',reason='業主自建案免付租金，電費另行處理')
for a,b,c in [(113,124,111),(114,125,112),(116,127,114),(118,129,116)]:
 r=assets[a];s=bycode(r[2]);company='晁陽農產科技股份有限公司'
 assert s['name']==r[3]==owners[b][3]==ledger[c][31] and company in owners[b][21]
 base=int(re.search('[0-9,]+',owners[b][27]).group().replace(',',''))
 assert base*105==ledger[c][72]*100 and '工作天' in ledger[c][30]
 add(s,'asset-rent:'+r[2],sourceProjectCode=r[2],sourceMeter=r[17],payee=company,payeeKind='company',calculationType='fixed',fixedUnit='year',fixedAmount=base,cycleMonths=12,periodAllocationUnknown=False,taxMode='added',taxPercent='5',rounding='total',invoiceTiming='before',paymentDeadline=ledger[c][30],ruleSource=f'{book.name} 資產第{a}列、土地所有權人 D/V/AB{b}、付款 AE/AF/BU{c}',sourceWarnings=['公司外加5%按已確認規則試算，與實付一致。付款欄AB及AE天數口徑不同，說明採AE原文，不自訂起算日。'],verifiedLedgerAmount=ledger[c][72])
meter=assets[92][17];s,=[x for x in sites if x['customerNumber']==meter]
group='asset-rent:109LLS0009-0011'
for n in range(92,95):
 site=bycode(assets[n][2]);assert assets[n][17]==meter and site['rules'][0]['rule']['sharedGroupKey']==group
 add(site,None,settledThroughMeter=meter)
lines=[];history=[]
for n in range(97,101):
 row=ledger[n];name=re.search(r'[(](.+)[)]',row[31]).group(1)
 assert owners[n+5][3] in row[31]
 annual=int(owners[n+5][27].split('/')[0]); amounts=[row[i] or 0 for i in range(36,108,6)]
 source=f'土地所有權人第{n+5}列，付款紀錄第{n}列'
 if n==99:
  assert not amounts[10]
  amounts[10]=annual-sum(amounts);source+='，11月為年額扣除已列五期的試算尾差，未列實付'
 assert sum(amounts)==annual
 lines.append(dict(name=name,annual=annual,amounts=amounts,source=source))
assert sum(x['annual'] for x in lines)==assets[92][48]==357000
for m in range(1,13):
 k=36+6*(m-1)
 recorded=[row for row in ledger[97:101] if row[k] and row[k+1]]
 if recorded:
  prefix=f'2026-{m:02}-'
  history.append(dict(periodStart=prefix+'01',periodEnd=prefix+str(calendar.monthrange(2026,m)[1]),recorded=True,amount=str(sum(r[k] for r in recorded)),applicationNumbers=[str(r[k+1]) for r in recorded],partial=len(recorded)<sum(bool(x['amounts'][m-1]) for x in lines)))
add(s,'owner-schedule:'+meter.replace('-',''),settlesSharedGroup=group,ownerInstallments=lines,historicalPaymentRecords=history,calculationType='fixed',cycleMonths=1,cycleAnchor='2026-01-01',fixedUnit='year',fixedAmount=357000,taxMode='included',taxPercent='0',rounding='total',payeeKind='individual',payee='、'.join(l['name'] for l in lines),voucherDescription='租金計算表',paymentDeadline='按各地主約定月份付款，部分無約定日期；藍鴻程日期以合約為準',ruleSource=f'{book.name} 資產92–94列、土地所有權人102–105列、付款97–100列',notes=['11月藍鴻山13,665元為年額餘數試算。已有付款紀錄的月份不可整筆重送。'])
s=bycode(assets[72][2]); assert s['rules'][0]['rule']['fixedAmount']==464723
add(s,None,ownerScheduleEvidence=[dict(sourceRow=i,schedule=owners[i][27],timing=owners[i][28]) for i in [81,82]],sourceConflicts=['年總額464,723元只吻合第一位地主，第二位48,022元是否另計待核對，避免重付。'])
for n in [115,117,119,120,121,123]:
 r=assets[n];site=bycode(r[2])
 assert site['name']==r[3]==owners[n+11][3] and r[22].endswith('有限公司') and not any(r[44:56]) and not owners[n+11][27]
 add(site,'asset-rent:'+r[2],sourceProjectCode=r[2],sourceMeter=r[17],payee=r[22],payeeKind='company',calculationType='pendingUnknown',ruleSource=f'{book.name} 資產清單第{n}列，土地所有權人第{n+11}列',sourceMissing=['formula','cycleMonths'],notes=['二期尚無獨立金額，待確認是否併一期，禁止重複套用一期年額。' if n<120 else '收款公司與電號已核對，尚缺計租方式與付款週期。'])
assert len(items)==23
out.write_text(json.dumps(dict(schema='energy-rent-portable-v1',items=items),ensure_ascii=False,indent=2),encoding='utf8')
print(len(items),len(history),[x['periodStart'] for x in history if x['partial']])
