"""Build the finance update on the verified 20261207 R2 delivery layout.

Usage: python scripts/release/build-finance-20261208.py SEED BINARY DESTINATION
Build the release binary and web/dist from the same checkout first.
"""
from pathlib import Path
import hashlib
import json
import shutil
import subprocess
import sys
import zipfile

repo = Path(__file__).resolve().parents[2]
seed, binary, dest = map(Path, sys.argv[1:])
if dest.exists() or dest.with_suffix('.zip').exists():
    raise SystemExit('Destination exists; preserve previous releases.')
for entry in json.loads((seed / 'checksums.json').read_text(encoding='utf-8-sig')):
    if hashlib.sha256((seed / entry['path']).read_bytes()).hexdigest().lower() != entry['sha256'].lower():
        raise SystemExit('Seed checksum failed: ' + entry['path'])
shutil.copytree(seed, dest, ignore=shutil.ignore_patterns('reports', 'checksums.json', 'web', 'energy-ops', 'version.json', 'START-HERE.md', 'VERIFICATION.md'))
(dest / 'reports').mkdir()
shutil.copyfile(binary, dest / 'energy-ops')
shutil.copytree(repo / 'web/dist', dest / 'web')
for name in ['ingest-folder.mjs', 'form-fields.generated.mjs', 'process-lock.mjs']:
    shutil.copyfile(repo / 'scripts/mail-intake' / name, dest / 'mail-intake' / name)
p = dest / 'Update-Intake.ps1'
s = p.read_text(encoding='utf-8-sig')
s = s.replace("'ingest-folder.mjs','form-fields.generated.mjs'", "'ingest-folder.mjs','form-fields.generated.mjs','process-lock.mjs'")
p.write_text(s, encoding='utf-8-sig')
p = dest / 'Update-Windows.ps1'
s = p.read_text(encoding='utf-8-sig')
assert "$new='local/energy-ops:20261207-archive-r2'" in s
s = s.replace("$new='local/energy-ops:20261207-archive-r2'", "$new='local/energy-ops:20261208-finance-r3'")
assert '20261207-archive-r2)' in s
s = s.replace('20261207-archive-r2)', '20261207-archive-r2|20261208-finance-r1|20261208-finance-r2|20261208-finance-r3)')
gate = "Write-Warning 'Business data fingerprint differs. Keep writes paused; compare backup/business-before.txt and reports/business-after.txt.'"
assert gate in s
s = s.replace(gate, "throw 'BUSINESS DATA DIFFERENCE: keep writes paused. Compare backup/business-before.txt and reports/business-after.txt. EF background startup was not performed.'")
s = s.replace('Open existing Start-EF.ps1 and choose 3 to poll approved tasks.', 'Continue with Update-All to install automatic EF background startup.')
s = s.replace('Open existing Start-EF.ps1 and choose 3.', 'Finance preview confirmation queues automatic EF filling after Update-All.')
p.write_text(s, encoding='utf-8-sig')
# Replace every worker runtime module, retaining the installed customer's config/state/credentials.
worker=dest / 'ef-worker'
for source in (repo / 'scripts/ef-automation').iterdir():
    if source.is_file() and source.suffix in ['.mjs','.ps1','.cmd']:
        shutil.copyfile(source,worker/source.name)
p=dest / 'Update-All.ps1'
s=p.read_text(encoding='utf-8-sig')
s=s.replace("$ps=Join-Path", "& (Join-Path $PSScriptRoot 'ef-worker\\Install-EF-Autostart.ps1') -TargetDirectory $EfDirectory -CheckOnly\n$active=Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -like '*task-worker.mjs*' -and $_.CommandLine -like ('*'+$EfDirectory+'*') }\nif($active){throw 'Close the existing EF tool before updating; the current EF form is not interrupted.'}\n$ps=Join-Path")
s=s.replace("Write-Host 'ALL UPDATED.", "& (Join-Path $EfDirectory 'Install-EF-Autostart.ps1') -TargetDirectory $EfDirectory\nWrite-Host 'ALL UPDATED.")
s=s.replace('use the SAME intake and EF entries.', 'EF now runs in background after Windows login. Confirm the preview in the platform.')
p.write_text(s,encoding='utf-8-sig')
shutil.copyfile(repo / 'docs/finance-delivery-20261208.md', dest / 'START-HERE.md')
shutil.copyfile(repo / 'docs/finance-verification-20261208.md', dest / 'VERIFICATION.md')
commit = subprocess.check_output(['git', '-C', str(repo), 'rev-parse', 'HEAD'], text=True).strip()
(dest / 'version.json').write_text(json.dumps({
    'release': '20261208-R3-finance', 'sourceCommit': commit,
    'baseImage': 'local/energy-ops:20261202-r3-csv',
    'image': 'local/energy-ops:20261208-finance-r3',
    'includes': ['20261207-R2 platform archive', 'existing EF and intake workers', 'platform autostart', 'EF autostart with preserved credentials and deduplication', 'finance inbox, review, preview confirmation and live EF status', 'rental voucher filename selection', 'finance preview and confirmed actors'],
    'customerDeployed': False, 'efSaved': False, 'efSubmitted': False,
}, ensure_ascii=False, indent=2), encoding='utf-8-sig')
for p in dest.rglob('*.ps1'):
    p.write_text(p.read_text(encoding='utf-8-sig'), encoding='utf-8-sig')
entries = [{'path': p.relative_to(dest).as_posix(), 'sha256': hashlib.sha256(p.read_bytes()).hexdigest()}
           for p in sorted(dest.rglob('*')) if p.is_file() and p.name != 'checksums.json']
(dest / 'checksums.json').write_text(json.dumps(entries, ensure_ascii=False, indent=2), encoding='utf-8-sig')
with zipfile.ZipFile(dest.with_suffix('.zip'), 'w', zipfile.ZIP_DEFLATED) as z:
    for p in sorted(dest.rglob('*')):
        if p.is_file():
            z.write(p, p.relative_to(dest.parent).as_posix())
print(json.dumps({'directory': str(dest), 'zip': str(dest.with_suffix('.zip')), 'files': len(entries), 'commit': commit}))
