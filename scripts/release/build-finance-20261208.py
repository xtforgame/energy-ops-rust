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
p = dest / 'Update-Windows.ps1'
s = p.read_text(encoding='utf-8-sig')
assert "$new='local/energy-ops:20261207-archive-r2'" in s
s = s.replace("$new='local/energy-ops:20261207-archive-r2'", "$new='local/energy-ops:20261208-finance-r1'")
assert '20261207-archive-r2)' in s
s = s.replace('20261207-archive-r2)', '20261207-archive-r2|20261208-finance-r1)')
p.write_text(s, encoding='utf-8-sig')
shutil.copyfile(repo / 'docs/finance-delivery-20261208.md', dest / 'START-HERE.md')
commit = subprocess.check_output(['git', '-C', str(repo), 'rev-parse', 'HEAD'], text=True).strip()
(dest / 'version.json').write_text(json.dumps({
    'release': '20261208-R1-finance', 'sourceCommit': commit,
    'baseImage': 'local/energy-ops:20261202-r3-csv',
    'image': 'local/energy-ops:20261208-finance-r1',
    'includes': ['20261207-R2 platform archive', 'existing EF and intake workers', 'platform autostart', 'finance preview and confirmed actors'],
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
