"""Small platform-only hotfix for installed R3; no mail/EF tool/config changes."""
from pathlib import Path
import hashlib,json,shutil,sys,zipfile
repo=Path(__file__).resolve().parents[2]
seed,binary,dest=map(Path,sys.argv[1:])
if dest.exists() or dest.with_suffix('.zip').exists(): raise SystemExit('Preserve existing release')
for e in json.loads((seed/'checksums.json').read_text(encoding='utf-8-sig')):
    if hashlib.sha256((seed/e['path']).read_bytes()).hexdigest().lower()!=e['sha256'].lower(): raise SystemExit('Seed checksum failed')
dest.mkdir(parents=True)
shutil.copyfile(binary,dest/'energy-ops')
shutil.copytree(repo/'web/dist',dest/'web')
shutil.copyfile(seed/'Dockerfile',dest/'Dockerfile')
s=(seed/'Update-Windows.ps1').read_text(encoding='utf-8-sig')
s=s.replace("$new='local/energy-ops:20261208-finance-r3'","$new='local/energy-ops:20261208-payment-r4'")
s=s.replace('20261208-finance-r3))','20261208-finance-r3|20261208-payment-r4))')
s=s.replace('Continue with Update-All to install automatic EF background startup.','Existing mail and EF tools are unchanged.')
(dest/'Update-Windows.ps1').write_text(s,encoding='utf-8-sig')
(dest/'START-HERE.md').write_text('''# 電費付款預填修正 R4
適用已安裝 12/08 R3 的平台。此包僅更新平台，不重裝、不匯入或刪除單據，不修改收信／EF 工具與排程。
1. 先停止收信上傳，並完成或關閉正在填寫的 EF 測試作業；更新期間不要操作平台。
2. PowerShell 切到本解壓資料夾，執行 .\\Update-Windows.ps1 -Action check。
3. 執行 .\\Update-Windows.ps1 -Action update，等到 UPDATE COMPLETE。
4. 執行 .\\Update-Windows.ps1 -Action verify。
5. 瀏覽器 Ctrl+F5，關閉舊預覽後重新開啟。既有單據重新計算預填，不需重新上傳或重跑 OCR。

購電金額明確為 0 的無餘電付款單，依客戶超強表格 F21 補匯款／無，後補；原單發票、明確付款依據、案場設定與已存草稿優先保留。
未知金額不當成 0，逆變器不套此零購電規則。缺項訊息列出真正欄位，連線或權限錯誤不再假稱缺附件。
本包不代表所有新格式 OCR 已驗證。遠端 52、53、54 號單需確認其購電金額是否符合；缺金額仍保持待確認。
更新自動備份資料庫與設定，並比對業務資料指紋。不會自動審核或送出 EF。
''',encoding='utf-8-sig')
entries=[{'path':p.relative_to(dest).as_posix(),'sha256':hashlib.sha256(p.read_bytes()).hexdigest()} for p in sorted(dest.rglob('*')) if p.is_file()]
(dest/'checksums.json').write_text(json.dumps(entries,ensure_ascii=False,indent=2),encoding='utf-8-sig')
with zipfile.ZipFile(dest.with_suffix('.zip'),'w',zipfile.ZIP_DEFLATED) as z:
    for p in dest.rglob('*'):
        if p.is_file():z.write(p,p.relative_to(dest.parent))
print(dest.with_suffix('.zip'))
