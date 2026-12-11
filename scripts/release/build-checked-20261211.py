from pathlib import Path
import sys, runpy, json, hashlib, zipfile

repo = Path(__file__).resolve().parents[2]
args = sys.argv[1:]
sys.argv = [str(repo / 'scripts/release/build-mail-date-20261211.py'), *args]
runpy.run_path(sys.argv[0], run_name='__main__')
dest = Path(args[3])
p = dest / 'Update-All.ps1'
s = p.read_text(encoding='utf-8-sig')
s = s.replace("[string]$EfDirectory=", "[string]$CollectorDirectory='',\n [string]$EfDirectory=", 1)
s = s.replace("& (Join-Path $PSScriptRoot 'Update-Mail-Date.ps1') -CheckOnly", """$pipelineFile=Join-Path $IntakeDirectory 'pipeline-config.json'
if(!(Test-Path -LiteralPath $pipelineFile)){throw 'Unified mail configuration missing; no update started.'}
$pipeline=Get-Content -LiteralPath $pipelineFile -Raw -Encoding UTF8 | ConvertFrom-Json
if(!$CollectorDirectory){$CollectorDirectory=$pipeline.collectorDirectory}
if(!$CollectorDirectory){throw 'Collector directory missing; specify -CollectorDirectory. No update started.'}
if(![IO.Path]::IsPathRooted($CollectorDirectory)){$CollectorDirectory=Join-Path $IntakeDirectory $CollectorDirectory}
& (Join-Path $PSScriptRoot 'Update-Mail-Date.ps1') -TargetDirectory $CollectorDirectory -CheckOnly
& (Join-Path $PSScriptRoot 'ef-worker\\Install-Worker.ps1') -TargetDirectory $EfDirectory -CheckOnly""")
s = s.replace("& (Join-Path $PSScriptRoot 'Update-Mail-Date.ps1')\n", "& (Join-Path $PSScriptRoot 'Update-Mail-Date.ps1') -TargetDirectory $CollectorDirectory\n")
p.write_text(s, encoding='utf-8-sig')
p = dest / 'Update-Windows.ps1'
s = p.read_text(encoding='utf-8-sig').replace("$new='local/energy-ops:20261211-mail-date-r2'", "$new='local/energy-ops:20261211-checked-r3'").replace('20261211-mail-date-r2))', '20261211-mail-date-r2|20261211-checked-r3))')
p.write_text(s, encoding='utf-8-sig')
for name in ['START-HERE.md', 'VERIFICATION.md']:
    p = dest / name
    s = p.read_text(encoding='utf-8-sig').replace('請只交付本 R2 整合包', '請只交付本 R3 整合包')
    s = s.replace('若原 Outlook 工具不在預設桌面資料夾，請先調整 Update-All 使用的 Update-Mail-Date.ps1 呼叫之 TargetDirectory；不要安裝另一份工具。', '原 Outlook 目錄會依既有 pipeline-config.json 自動取得，也可用 -CollectorDirectory 指定；不需修改腳本或安裝第二份工具。')
    p.write_text((repo / 'docs/delivery-recheck-20261211.md').read_text(encoding='utf-8-sig') + '\n\n' + s, encoding='utf-8-sig')
p = dest / 'version.json'
v = json.loads(p.read_text(encoding='utf-8-sig'))
v.update(release='20261211-R3-checked', image='local/energy-ops:20261211-checked-r3')
v['supersedes'] += ['20261211-R2']
v['includes'] += ['preflight all tool configurations before platform update', 'installer file rollback and repeated install validation', 'existing collector path from unified pipeline configuration']
p.write_text(json.dumps(v, ensure_ascii=False, indent=2), encoding='utf-8-sig')
entries = [{'path': p.relative_to(dest).as_posix(), 'sha256': hashlib.sha256(p.read_bytes()).hexdigest()} for p in sorted(dest.rglob('*')) if p.is_file() and p.name != 'checksums.json']
(dest / 'checksums.json').write_text(json.dumps(entries, ensure_ascii=False, indent=2), encoding='utf-8-sig')
with zipfile.ZipFile(dest.with_suffix('.zip'), 'w', zipfile.ZIP_DEFLATED) as z:
    for p in sorted(dest.rglob('*')):
        if p.is_file(): z.write(p, p.relative_to(dest.parent).as_posix())
print(json.dumps({'zip': str(dest.with_suffix('.zip')), 'sha256': hashlib.sha256(dest.with_suffix('.zip').read_bytes()).hexdigest(), 'files': len(entries)}))
