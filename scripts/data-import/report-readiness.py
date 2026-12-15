import json,csv,collections,html
from pathlib import Path
p=Path('output/station-readiness-1211');co=json.loads((p/'conditional-v2.json').read_text());masters={s['id']:s for s in json.loads((p/'audit-input.json').read_text(encoding='utf-8-sig'))};old={int(s['案場ID']):s for s in csv.DictReader((p/'126案場電費與租金盤點.csv').open(encoding='utf-8-sig'))};rows=[];counts=collections.Counter();questions=[]
for s in co['stations']:
 m=masters[s['id']];rs=s['rent'];na=any(r['rule'].get('rentRequired') is False and r['rule'].get('calculationType')=='notApplicable' for r in m['rules']) or old[s['id']]['租金分類']=='不需付租金（業主自建）';ec=sorted(set(k for e in s['electricity'][:3] for k in e['application']['missingHandoffFields']));bad=[]
 if not rs and not na:bad.append('未找到此電號／專案的租金公式；請確認是否需付租金，若需請提供比例或固定金額')
 for r in rs:
  bad+=r['application']['missingFields']
  bad+=[x for x in r.get('issues',[]) if not x.startswith('尚無可計算的售電收入')]
  known=r.get('knownInputs',r.get('assessment',{}).get('knownInputs',{}))
  if not r.get('payee'):bad.append('租金付款對象')
  if r.get('grossRent') is None and not r.get('issues'):
   bad.append('外加租金稅額的適用比例／計法' if known.get('taxMode')=='added' else '租金含稅或外加稅的金額口徑')
  if r.get('sourceBlockers'):bad+=r['sourceBlockers']
 can=bool(rs) and all(r['application']['canConfirm'] and not r['application']['missingFields'] for r in rs)
 counts['electricReady' if not ec else 'electricBlocked']+=1;counts['rentNA' if na else 'rentReady' if can else 'rentBlocked']+=1
 labels={'companyCode':'EF公司代碼','companyName':'申請公司','voucherStatus':'憑證狀態','paymentDate':'付款日期','expectedReceiptDate':'預計收款日期','缺少 tolerancePercent':'年租金依收入調整的門檻與級距','缺少 area':'計租面積','缺少 minimumRent':'最低租金金額','最低額收入基底 minimumBasis 待確認':'最低租金比較時的含稅／未稅基底','缺少收入基底 basis':'比例採含稅或未稅收入','缺少 basis':'比例採含稅或未稅收入','計算類型尚未支援':'原表未載可套用公式'}
 uniq=lambda xs:'；'.join(dict.fromkeys(labels.get(str(x),str(x)) for x in xs))
 source=uniq(r.get('ruleSource','') for r in rs)
 extra=any(r.get('auditSupportedRangeOnly') for r in rs) and can
 retailer=[r['rule'].get('sourceValues',{}).get('AC') for r in m['rules'] if str(r['rule'].get('sourceValues',{}).get('AF',''))[:4].isdigit()]
 retailgaps=s['electricity'][3]['application']['missingHandoffFields'] if '天能' in retailer else []
 row={'案場ID':s['id'],'案場':s['name'],'電號':s['meter'],'公司':m.get('company') or '', '台電付款及開票':'可帶入EF' if not ec else '缺必要資料','電費缺項':uniq(ec),'租金':'不需租金' if na else '可帶入EF' if can else '缺必要資料','租金缺項': '' if can or na else uniq(bad),'已知天能開票另缺':uniq(['天能主單收信日或指定預計收款日' if k=='expectedReceiptDate' else k for k in retailgaps]),'適用說明':'僅已知年度調整範圍；級距邊界／契約要求變更年租金另案處理' if extra else '整組固定額只建立一張付款單' if any(r.get('amountScope')=='sharedGroup' for r in rs) else '', '原件來源':source,'附件狀態':'附件另列，不把缺完整租約視為沒有公式'}
 rows.append(row)
 if ec or (not can and not na):questions.append({k:row[k] for k in ['案場ID','案場','電號','公司','電費缺項','租金缺項','原件來源']})
for name,data in [('依完整期別逐案統計.csv',rows),('主檔與公式實際缺項.csv',questions)]:
 with (p/name).open('w',encoding='utf-8-sig',newline='') as f:
  w=csv.DictWriter(f,fieldnames=data[0]);w.writeheader();w.writerows(data)
(p/'conditional-v2-counts.json').write_text(json.dumps(counts,ensure_ascii=False,indent=2),encoding='utf-8')
head='<h1>案場 EF 帶值能力：完整期別口徑</h1><p>依目前本地126案；假設本期與前N期單據、結算區間齊全。使用真實主檔及公式、模擬完整期別收入；非126份真實PDF驗收或客戶EF實送。缺當期單據、租約附件未連結、待結算、未拆稅額與未設定進位政策，不列為公式無法使用。</p>'
head+=f'<p><b>台電付款／開票：可帶值 {counts["electricReady"]} 案，缺必要資料 {counts["electricBlocked"]} 案。租金：可帶值 {counts["rentReady"]} 案，缺必要資料 {counts["rentBlocked"]} 案，不需租金 {counts["rentNA"]} 案。</b></p>'
head+='<p>「可帶值」不把尚未到齊的本期文件算成不能用；現行EF實送仍核對當期附件。獅甲與小港以合約已知調整範圍驗證，不宣稱未知級距均可計算。天能為另一路開票：綠青／綠順為申請當月月底，其他為天能主單首次收信日加一個月，未提供收信日的模擬資料另列；不拿租金付款日冒充收款日，也不把每案都假設為天能。</p><p>公司代碼缺項可按公司一次補齊，不代表55案的電號及案場對照都無效。下列沒有把本期未收單列為缺件。</p>'
table='<table><thead><tr>'+''.join('<th>'+html.escape(k)+'</th>' for k in rows[0])+'</tr></thead><tbody>'+''.join('<tr>'+''.join('<td>'+html.escape(str(v))+'</td>' for v in r.values())+'</tr>' for r in rows)+'</tbody></table>'
(p/'依完整期別逐案統計.html').write_text('<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><title>EF逐案可用統計</title><style>body{font:16px/1.7 system-ui;margin:32px;color:#25334a}table{border-collapse:collapse;font-size:13px}th,td{padding:9px;border:1px solid #ccd3e0;vertical-align:top}th{background:#edf1fa;position:sticky;top:0}</style>'+head+table,encoding='utf-8')
print(counts)
print('known code blocked rental',[(r['案場'],r['租金缺項']) for r in rows if r['租金']=='缺必要資料' and not r['電費缺項']])
