"""Create one cumulative offline update using the verified R6 package and private correction inputs."""
from pathlib import Path
import sys,json,hashlib,shutil,subprocess,zipfile
repo=Path(__file__).resolve().parents[2]
seed,binary,dest=map(Path,sys.argv[1:])
def read(p):return json.loads(p.read_text(encoding='utf-8-sig'))
def write(p,v):p.write_text(json.dumps(v,ensure_ascii=False,indent=2),encoding='utf-8-sig')
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def git(*args):return subprocess.check_output(['git',*args],cwd=repo,text=True).strip()
if dest.exists() or dest.with_suffix('.zip').exists():raise SystemExit('Choose a new destination')
if git('status','--porcelain','--untracked-files=no'):raise SystemExit('Commit code before building')
for e in read(seed/'checksums.json'):
 if sha(seed/e['path'])!=e['sha256']:raise SystemExit('Seed checksum failed '+e['path'])
shutil.copytree(seed,dest,ignore=shutil.ignore_patterns('reports','checksums.json','web','energy-ops'))
shutil.copyfile(binary,dest/'energy-ops')
shutil.copytree(repo/'web/dist',dest/'web')
p=dest/'Update-Windows.ps1'
s=p.read_text(encoding='utf-8-sig').replace("$new='local/energy-ops:20261211-source-r6'","$new='local/energy-ops:20261212-ledger-r1'").replace('20261211-source-r6))','20261211-source-r6|20261212-ledger-r1))')
if s.count('20261212-ledger-r1')!=2:raise ValueError('Unexpected predecessor')
p.write_text(s,encoding='utf-8-sig')
pack=dest/'data-import/rent-corrections.json'
merged={x['after']['sourceKey']:x for x in read(pack)['items']}
for delta in ['station-readiness-1211/owner-corrections.json','rick035-reconciliation-1212/portable-correction.json','conditional-1212/owner-pack.json']:
 for e in read(repo/'output'/delta)['items']:
  key=e['after']['sourceKey']
  if key in merged:
   prior=merged[key]
   if prior['after']['sourceSha256']!=e['after']['sourceSha256']:raise ValueError(key)
   e['previousVersions']=prior.get('previousVersions',[])+[prior['after'],e['before']]
   e['before']=prior['before']
   for field in ['customerNumber','projectCode','canonicalName']:e[field]=prior.get(field) or e.get(field)
  merged[key]=e
if len(merged)!=103:raise ValueError('Check package count')
write(pack,dict(schema='energy-rent-portable-v1',items=list(merged.values())))
shutil.copyfile(repo/'scripts/data-import/import-rent-package.mjs',dest/'data-import/import-rent-package.mjs')
shutil.copyfile(repo/'scripts/release/Update-Rent-Rules.ps1',dest/'Update-Rent-Rules.ps1')
for f in ['Install-EF-Autostart.ps1','csv-fields.mjs','rental-csv.generated.mjs','unified-demo.mjs']:
 shutil.copyfile(repo/'scripts/ef-automation'/f,dest/'ef-worker'/f)
for name in ['START-HERE.md','VERIFICATION.md']:
 shutil.copyfile(repo/'docs/ledger-delivery-20261212.md',dest/name)
v=read(dest/'version.json')
v.update(release='20261212-R1-ledger',image='local/energy-ops:20261212-ledger-r1',sourceCommit=git('rev-parse','HEAD'),sourceWorkingTreeModified=False)
v['supersedes']+=['20261211-R6']
v['includes']+=['owner installments and partial payment guards','voucher defaults and EF handoff','103 portable rent corrections']
write(dest/'version.json',v)
originals=dest/'data-import/originals'
manifest=read(originals/'manifest.json')
north=[e for e in manifest['items'] if e['meter'] in ('19-44-1548-06-2','19-44-1548-07-3')]
if len(north)!=2 or any(e['sha256']!='8e57e6da94a4f6e67e6e9a61947e9543f865bbd8ec7856b033d85e0903c0a45c' for e in north):raise ValueError('North evidence changed')
for e in north:e['leaseStatus']='excerpt'
madou=Path.home()/'Downloads'/'京承_金聯麻豆租金(115.10.01-115.10.31).pdf'
if sha(madou)!='54c2fb9980d587afe81cd2f4ca17506acbf94bcee851a5a54fd74ec8d028df16':raise ValueError('Madou evidence changed')
shutil.copyfile(madou,originals/'madou-202610.pdf')
manifest['items'].append(dict(meter='20-72-7017-93-7',file='madou-202610.pdf',originalFilename=madou.name,sha256=sha(madou),leaseStatus='excerpt'))
write(originals/'manifest.json',manifest)
shutil.copyfile(repo/'scripts/data-import/import-source-evidence.mjs',dest/'data-import/import-source-evidence.mjs')
for p in dest.rglob('*.ps1'):p.write_text(p.read_text(encoding='utf-8-sig'),encoding='utf-8-sig')
entries=[dict(path=p.relative_to(dest).as_posix(),sha256=sha(p)) for p in sorted(dest.rglob('*')) if p.is_file() and p.name!='checksums.json']
write(dest/'checksums.json',entries)
with zipfile.ZipFile(dest.with_suffix('.zip'),'w',zipfile.ZIP_DEFLATED) as z:
 for p in sorted(dest.rglob('*')):
  if p.is_file():z.write(p,p.relative_to(dest.parent).as_posix())
print(sha(dest.with_suffix('.zip')),len(entries))
