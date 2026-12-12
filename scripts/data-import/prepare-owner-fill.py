"""用原表專案編號核對缺少的付款對象；產出既有匯入器可用的差異包。
python prepare-owner-fill.py AUDIT_INPUT ASSET_XLSX OUTPUT
不推定多人代收、不覆蓋既有付款對象、不推定租約生效日。
"""
import copy
import hashlib
import json
import sys
from pathlib import Path
import openpyxl


def prepare(stations, asset):
    digest = hashlib.sha256(asset.read_bytes()).hexdigest()
    sheet = openpyxl.load_workbook(asset, data_only=True, read_only=True)['1. 土地所有權人清單']
    owners = {}
    for index, row in enumerate(sheet.iter_rows(values_only=True), 1):
        code, name = row[2], row[17]
        if isinstance(code, str) and isinstance(name, str) and name.strip():
            owners.setdefault(code.strip(), []).append((index, name.strip()))
    items = []
    for station in stations:
        for entry in station['rules']:
            before = entry['rule']
            if before.get('payee') or before.get('sourceSha256') != digest:
                continue
            hits = owners.get(before.get('sourceProjectCode'), [])
            if len(hits) != 1:
                continue
            row, name = hits[0]
            # 本次只補可以明確辨識的公司；個人與多人需另核對代收關係。
            if '股份有限公司' not in name and not name.endswith('有限公司'):
                continue
            after = copy.deepcopy(before)
            after.update(payee=name, payeeKind='company', payeeSource={
                'file': asset.name, 'sheet': sheet.title, 'row': row,
                'nameCell': f'R{row}', 'projectCodeCell': f'C{row}',
                'projectCode': before['sourceProjectCode'], 'sha256': digest})
            if after.get('taxMode') == 'added' and after.get('taxPercent') is None:
                after['taxPercent'] = '5'
                after['taxPercentSource'] = '已確認公司租金外加5%；原表外加稅別及同專案土地所有權人公司名稱核對'
                after['sourceMissing'] = [k for k in after.get('sourceMissing', []) if k != 'taxPercent']
            if before.get('sourceValues', {}).get('BA') == '12%(含稅低於1萬以含稅1萬計)' and before.get('sourceProjectCode') == '108RCY0008':
                after['minimumComparison'] = 'grossAfterTax'
                after['minimumComparisonSource'] = '資產及義務項目清單 BA53：12%(含稅低於1萬以含稅1萬計)；比例租金外加稅後與含稅最低額比較'
            items.append({'customerNumber' : station['meter'], 'canonicalName': station['name'],
                          'before': before, 'after': after})
    return {'schema': 'energy-rent-portable-v1', 'items': items}


if __name__ == '__main__':
    snapshot, asset, output = map(Path, sys.argv[1:])
    result = prepare(json.loads(snapshot.read_text(encoding='utf-8-sig')), asset)
    output.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps({'corrections': len(result['items'])}))
