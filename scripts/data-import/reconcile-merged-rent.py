"""用資產清單、現有規則快照及付款原件製作增量。只供 import-rent-package.mjs 預檢與匯入。"""
import sys, json, hashlib, copy
from pathlib import Path
import openpyxl
from mantingfang import terms
if not __debug__:
    raise RuntimeError("請使用未關閉斷言的 Python 執行原件核對")
book,paid,snapshot,target=map(Path,sys.argv[1:])
sha=lambda f:hashlib.sha256(f.read_bytes()).hexdigest()
assert sha(book)=='8151c506959e27c3d57d6be199a810febd6378b56526dbb37f3535a3a4ddbac1', '資產清單版本不同，請核對列號與公式'
assert sha(paid)=='16e2eb25cc2879f1693ea30ece4f185e70c8d84a9b08233db6aa9ed0df28c58f'
w=openpyxl.load_workbook(book,data_only=True)
a,o,l=w.worksheets[2:5]
sites=json.loads(snapshot.read_text('utf-8-sig'))
items=[]
def change(row,**fields):
    code=a[f'C{row}'].value
    site,=[s for s in sites if s['projectCode']==code]
    assert site['name'] in [a[f'D{row}'].value,a[f'E{row}'].value] or any(x['rule'].get('sourceProjectCode')==code for x in site['rules'])
    before=site['rules'][0]['rule'] if site['rules'] else {}
    assert len(site['rules'])<=1 and before.get('status','pending')=='pending'
    after=copy.deepcopy(before or dict(sourceKey='asset-rent:'+code,sourceSha256=sha(book),status='pending',leaseEvidence=dict(status='missing',attachmentIds=[]),sourceProjectCode=code))
    after.update(fields)
    items.append(dict(canonicalName=site['name'],projectCode=code,customerNumber=None,before=before,after=after))
    return after
assert l['AW28'].value==7860 and a['BA29'].value==0.105 and a['AZ29'].value=='內扣'
assert round(74860*.105)==7860 and 7486+374==7860
r=change(29,**terms())
assert all(x.startswith(('滿庭芳付款原件','資產表出租人'+a['W29'].value)) for x in items[-1]['before'].get('sourceConflicts',[]))
assert str(l['AX28'].value).strip().isdigit() and str(l['AV28'].value)[:10]=='2026-04-17'
history=r.setdefault('historicalPaymentRecords',[])
if not any(v['periodStart']=='2026-01-16' for v in history):
    history.append(dict(periodStart='2026-01-16',periodEnd='2026-03-16',recorded=True,
        paymentDate='2026-04-17',amount='7860',applicationNumber=str(l['AX28'].value).strip(),source='租金付款 AV28:AX28、滿庭芳付款原件第1至2頁'))
for n in [115,117,119]:
    j=n-3
    assert f'BU{j}:BU{j+1}' in l.merged_cells
    assert l[f'BV{j}'].value==l[f'BV{j+1}'].value and l[f'BV{j}'].value
    assert a[f'W{n}'].value==a[f'W{n-1}'].value
    for k in (0,1):
        assert l[f'C{j+k}'].value==a[f'C{n-1+k}'].value
        assert l[f'AF{j+k}'].value==a[f'D{n-1+k}'].value
    main=a[f'C{n-1}'].value
    first,=[s for s in sites if s['projectCode']==main]
    assert first['rules'][0]['rule']['fixedAmount']*105==int(l[f'BU{j}'].value)*100
    change(n,settledThroughMeter=a[f'R{n-1}'].value,settledThroughProject=main,cycleMonths=12,
           paymentDeadline=l[f'AE{j}'].value,sourceMissing=[],notes=[f'併入一期 {main}，不另產生第二筆租金。'],
           ruleSource=f'{book.name} 資產{n-1}、{n}；付款合併 BU{j}:BU{j+1}、同單號 BV{j}:BV{j+1}',
           sharedLedgerEvidence=dict(project=main,total=l[f'BU{j}'].value,number=str(l[f'BV{j}'].value).strip()))
for n,j in [(41,40),(42,41),(54,53),(55,54),(56,55),(57,56),(58,57),(59,58),(61,60),(77,82),(86,91),(87,92),(88,93),(89,94),(90,95),(91,96),(105,107),(106,108),(112,110),(98,104)]:
    assert a[f'C{n}'].value==l[f'C{j}'].value
    deadline={82:'本次結算至9/30，延至11/15發函、12/15付款（依當期紀錄）',95:'校方希望12/16前付款',96:'結算至12/31，1/31發函、2/28付款（依付款紀錄）'}.get(j) or l[f'AE{j}'].value or l[f'AB{j}'].value
    orig=a[f'BD{n}'].value or ''
    if orig.startswith('計算週期') or j in (40,41,104):deadline=orig+'；'+deadline
    r=change(n,paymentDeadline=deadline,paymentDeadlineSource=f'{book.name} 資產 BD{n}、租金付款 AB/AE{j} 及當期備註')
    if j in (107,108):r.update(invoiceTiming='before')
    if j==104:r.update(invoiceTiming='after')
    if j==57:r.update(sourceWarnings=['付款紀錄 AF57 註記付長鑫，須釐清實際收款對象。'])
assert l['BC120'].value==820487 and l['E120'].value==a['E122'].value
change(122,cycleMonths=12,payee=a['W122'].value,paymentDeadline=a['BD122'].value,calculationType='pendingUnknown',ruleSource=book.name+' 資產 E/W/BC/BD122，付款 E/BC/BD120',sourceMissing=['formula'],notes=['2026年4月付款820,487元，不能推定為每年固定額。'])
assert l['C105'].value==l['C106'].value==a['C104'].value and l['DE105'].value==18000 and l['DE106'].value==12250
annual,monthly=[l[f'AF{n}'].value.split('(')[1].rstrip(')') for n in (105,106)]
assert annual and monthly and annual!=monthly
change(104,payee=f'{annual}、{monthly}',paymentDeadline=f'{annual}每年1/10前，{monthly}每月10日前',paymentDeadlineSource='租金付款 AE105:AE106',sourceMissing=['monthlyAmountEffectiveTerms'],notes=['付款 AF105:106，年付18,000與月付分屬兩人。月付2026年1月12,500，2月至2027年1月列12,250。'],componentEvidence=[dict(payee=annual,cycleMonths=12,recorded=18000),dict(payee=monthly,cycleMonths=1,recorded=12250)])
assert 'AQ42:AQ43' in l.merged_cells and 'CA42:CA43' in l.merged_cells
for n in [43,44]:
    change(n,combinedPaymentEvidence=dict(projects=['108RJC0040','108RJC0041'],source='資產 BX43、付款 AQ42:AQ43、CA42:CA43'),paymentDeadline=l['AE42'].value,paymentDeadlineSource='租金付款 AE42:AE43',sourceMissing=['taxPercent'])
for n in [74,75,76]:
    j=n+5
    assert a[f'C{n}'].value==l[f'C{j}'].value
    change(n,remittanceEvidence=dict(ownerPayment=l[f'AB{j-3}'].value,reimbursement=l[f'AB{j}'].value,source=f'租金付款 AB{j-3}、AB{j}'),sourceMissing=['landownerAreaDetailLocation'])
change(45,sourceWarnings=['付款 AK44 69,962元，CY44 66,630元，兩筆口徑不同，後續外加待核。'],sourceMissing=['taxPercent'])
target.write_text(json.dumps(dict(schema='energy-rent-portable-v1',items=items),ensure_ascii=False,indent=2),'utf8')
print(len(items))
