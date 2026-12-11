"""Reconcile exact historical examples against provided payment ledger; no future dates inferred."""
from pathlib import Path
import json,sys,hashlib,datetime,re,openpyxl
pack,asset,out=map(Path,sys.argv[1:]);v=json.loads(pack.read_text(encoding='utf-8-sig'));s=openpyxl.load_workbook(asset,data_only=True)['2-1.租金付款紀錄']
specs={
 '05793862929':(27,'112RJC0025','2026-08-01','2026-08-31','CF','CG','CH','CD',172673),
 '19441548062':(21,'106RJC0019','2026-09-01','2026-09-30','CL','CM','CN','CJ',51701),
 '19441548073':(21,'106RJC0019','2026-09-01','2026-09-30','CL','CM','CN','CJ',51701),
 '20727017937':(18,'106RJC0016','2026-10-01','2026-10-31','CR','CS','CT','CP',12982),
 '00601600795':(32,'106RJC0030','2025-12-10','2026-06-08','BZ','CA','CB',None,43161)}
for e in v['items']:
 meter=re.sub(r'\D','',e.get('customerNumber') or '')
 if meter not in specs:continue
 row,project,start,end,dc,ac,nc,rc,total=specs[meter]
 assert s[f'C{row}'].value==project and s[f'{ac}{row}'].value==total
 assert isinstance(s[f'{dc}{row}'].value,datetime.datetime)
 e.setdefault('previousVersions',[]).append(json.loads(json.dumps(e['after'])))
 r={'periodStart':start,'periodEnd':end,'amount':str(total),'paymentDate':s[f'{dc}{row}'].value.date().isoformat(),'applicationNumber':str(s[f'{nc}{row}'].value).strip(),'sourceFile':asset.name,'sourceSha256':hashlib.sha256(asset.read_bytes()).hexdigest(),'sourceSheet':s.title,'sourceCells':[f'{dc}{row}',f'{ac}{row}',f'{nc}{row}'],'recorded':True}
 if rc:
  d=s[f'{rc}{row}'].value
  if isinstance(d,datetime.datetime):r['receivedDate']=d.date().isoformat()
  elif re.search(r'2026/11/19',str(d)):r['receivedDate']='2026-11-19'
  r['receivedDateSource']=f'{s.title}!{rc}{row}'
 e['after']['historicalPaymentRecords']=[r]
 if meter=='00601600795':
  e['after']['historicalPaymentRecords'][0]['workflowNote']=s['AE32'].value
out.write_text(json.dumps(v,ensure_ascii=False,indent=2),encoding='utf-8')
print('Historical ledger matched',len(specs),'meters; existing payment references retained, no current-date substitution')
