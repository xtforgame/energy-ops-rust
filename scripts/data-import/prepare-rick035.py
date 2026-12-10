"""Build a portable correction package from the supplied core table and original rule package.
No customer rows or credentials are embedded in this script. Outputs remain outside Git.
"""
import json,sys,hashlib,copy
from pathlib import Path
import openpyxl
book,old,out=map(Path,sys.argv[1:])
prior=json.loads(old.read_text(encoding='utf-8-sig')); entries=prior['items']; lookup={e['after']['sourceProjectCode']:e for e in entries}
sha=hashlib.sha256(book.read_bytes()).hexdigest(); items=[]
for e in entries:
 before=copy.deepcopy(e['after']); after=copy.deepcopy(before); code=before['sourceProjectCode']
 if code=='112RJC0025':
  after['calculationType']='generationTariff';after['sourceKnown']={**after.get('sourceKnown',{}),'calculationType':'generationTariff'}
  after['ruleSource']+='；035 租金規則與匯入案場對照第1頁，依永大付款文件第1頁公式、第2頁電號核對'
  after['notes']=after.get('notes',[])+['發電度數乘躉購費率乘18%；不得直接以收入取代。費率由來源單據或有依據的規則取得。']
 patterns=[]
 if code in ['108RJC0021','112RJC0025']:patterns=['RP-1']
 if code in ['106RJC0016','106RJC0029','105RJC0005','106RJC0019','106RJC0020','106RJC0030','107RJC0036','110LLS0012','111LLS0015','113RJJ0001']:patterns.append('RP-2')
 if code in ['106RJC0030','107RJC0036','107WJC0031','107WJC0032','110LCY0019','110LCY0020','112WJC0033','112WJC0034','113WJC0035']:patterns.append('RP-3')
 if code=='106RCY0003':patterns=['RP-4']
 if patterns:
  after['paymentEvidencePatterns']=patterns;after['paymentEvidenceSource']='035-租金規則與匯入案場對照.pdf，案場對照列；歷史憑證不代表本期已收到'
  if 'RP-2' in patterns:after['invoiceTiming']='later'
  if 'RP-4' in patterns:after['payeeKind']='individual';after['voucherDescription']='租金計算表'
  if 'RP-3' in patterns:after['requiredEvidenceKinds']=['paymentLetter','accountantAttestation']
 if before!=after:items.append({**e,'before':before,'after':after})
w=openpyxl.load_workbook(book,data_only=True)
for rownum,r in enumerate(w.worksheets[0].iter_rows(min_row=7,max_row=132,values_only=True),7):
 code=r[28]
 if code in lookup or r[5] not in ['固定租金','收入比例','面積計租']:continue
 rule={'sourceKey':'asset-rent:'+code,'sourceProjectCode':code,'sourceSha256':sha,'sourceMeter':r[0],'status':'pending','leaseEvidence':{'status':'missing','attachmentIds':[]},'validFrom':None,'validTo':None,'ruleSource':r[23]+'；核心大表第'+str(rownum)+'列','payee':r[4],'cycleMonths':r[14],'paymentDeadline':r[26],'rounding':None,'taxPercent':r[12],'taxMode':'included' if '內扣' in str(r[13]) else 'added' if '外加' in str(r[13]) else None,'sourceMissing':[]}
 if r[5]=='固定租金':rule.update(calculationType='fixed',fixedAmount=r[9],fixedUnit='year',periodAllocationUnknown=True)
 if r[5]=='收入比例':rule.update(calculationType='percentage',percent=str(round(r[8]*100,8)),basis='untaxed' if r[7]=='未稅售電收入' else 'gross')
 if r[5]=='面積計租':rule.update(calculationType='areaRate',area=None,areaUnit='hectare',rateAreaUnit='hectare',unitRate=300000,ratePeriod='year',sourceMissing=['area'])
 if code in ['109LLS0009','109LLS0010','109LLS0011']:
  rule.update(sharedGroupKey='asset-rent:109LLS0009-0011',sharedGroupLabel='大內頭社一期至三期共用年租金',sharedGroupMembers=['109LLS0009','109LLS0010','109LLS0011'],groupAllocationMissing=True)
 items.append({'customerNumber':None,'projectCode':code,'canonicalName':r[1],'before':{},'after':rule})
out.parent.mkdir(parents=True,exist_ok=True)
out.write_text(json.dumps({'schema':'energy-rent-portable-v1','source':'035 PDF + existing core workbook','items':items},ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps({'items':len(items),'newProjectRules':sum(i['before']=={} for i in items)},ensure_ascii=False))
