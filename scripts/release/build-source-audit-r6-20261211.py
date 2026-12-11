"""Build one cumulative R6 archive from verified R4; no customer deployment."""
from pathlib import Path
import sys,json,hashlib,shutil,subprocess,zipfile
repo=Path(__file__).resolve().parents[2]
seed,binary,corrections,dest=map(Path,sys.argv[1:])
if dest.exists():raise SystemExit('Destination already exists')
for e in json.loads((seed/'checksums.json').read_text(encoding='utf-8-sig')):
 if hashlib.sha256((seed/e['path']).read_bytes()).hexdigest()!=e['sha256']:raise SystemExit('Seed checksum failed '+e['path'])
shutil.copytree(seed,dest,ignore=shutil.ignore_patterns('reports','checksums.json','web','energy-ops'));(dest/'reports').mkdir()
shutil.copyfile(binary,dest/'energy-ops');shutil.copytree(repo/'web/dist',dest/'web')
p=dest/'Update-Windows.ps1';s=p.read_text(encoding='utf-8-sig').replace("$new='local/energy-ops:20261211-station-r4'","$new='local/energy-ops:20261211-source-r6'").replace('20261211-station-r4))','20261211-station-r4|20261211-source-r5|20261211-source-r6))');p.write_text(s,encoding='utf-8-sig')
old=json.loads((seed/'data-import/rent-corrections.json').read_text(encoding='utf-8-sig'));latest=json.loads(corrections.read_text(encoding='utf-8-sig'))
merged={e['after']['sourceKey']:e for e in old['items']}
for e in latest['items']:
 key=e['after']['sourceKey']
 if key in merged:
  previous=merged[key];e['previousVersions']=e.get('previousVersions',[])+[previous['after'],e['before']];e['before']=previous['before']
 merged[key]=e
(dest/'data-import/rent-corrections.json').write_text(json.dumps({'schema':'energy-rent-portable-v1','items':list(merged.values())},ensure_ascii=False,indent=2),encoding='utf-8-sig')
for name in ['import-rent-package.mjs','import-source-evidence.mjs','muguang-original-repair.sql','Repair-Company-Masters.ps1']:shutil.copyfile(repo/'scripts/data-import'/name,dest/('Repair-Company-Masters.ps1' if name.endswith('.ps1') else 'data-import/'+name))
source=repo/'output/source-audit-1211';names=json.loads((source/'manifest.json').read_text(encoding='utf-8-sig'));snapshot=json.loads((repo/'output/rent-source-snapshot.json').read_text(encoding='utf-8-sig'))
jobs=[(100,'1QtU5Cnkq1AfV5c02o0XdyIBQ4Vl8f4kU',None),(101,'1dcM6HeCyoz4V8t8xUR-woVf2mPOpxRvs','excerpt'),(131,'1i29Y8c1TvyrEuSE7KR749IlM9nB_JUsN','excerpt'),(137,'1AtVLuKc9D-nmSOOzJe1e5mfv4lF0B1Qe','complete'),(159,'1R3ueIKcdqlbHrEPj5rxfvzwFUR60p8te',None),(160,'1R3ueIKcdqlbHrEPj5rxfvzwFUR60p8te',None)]
folder=dest/'data-import/originals';folder.mkdir();items=[]
for sid,id,status in jobs:
 station=next(x['station'] for x in snapshot if x['station']['id']==sid);src=source/(id+'.pdf');shutil.copyfile(src,folder/src.name)
 items.append({'meter':station['customerNumber'],'file':src.name,'originalFilename':next(x['name'] for x in names if x['id']==id),'sha256':hashlib.sha256(src.read_bytes()).hexdigest(),'leaseStatus':status})
(folder/'manifest.json').write_text(json.dumps({'items':items},ensure_ascii=False,indent=2),encoding='utf-8-sig')
shutil.copyfile(repo/'scripts/release/Update-Source-Evidence.ps1',dest/'Update-Source-Evidence.ps1')
p=dest/'Update-All.ps1';s=p.read_text(encoding='utf-8-sig').replace("& (Join-Path $PSScriptRoot 'Update-Rent-Rules.ps1')", "& (Join-Path $PSScriptRoot 'Repair-Company-Masters.ps1') -Apply\n& (Join-Path $PSScriptRoot 'Update-Rent-Rules.ps1')\n& (Join-Path $PSScriptRoot 'Update-Source-Evidence.ps1')");p.write_text(s,encoding='utf-8-sig')
for name in ['START-HERE.md','VERIFICATION.md']:shutil.copyfile(repo/'docs/source-r6-delivery-20261211.md',dest/name)
shutil.copyfile(repo/'docs/source-r6-verification-20261211.md',dest/'SOURCE-AUDIT.md')
v=json.loads((dest/'version.json').read_text(encoding='utf-8-sig'));v.update(release='20261211-R6-source',image='local/energy-ops:20261211-source-r6',sourceCommit=subprocess.check_output(['git','rev-parse','HEAD'],cwd=repo,text=True).strip(),sourceWorkingTreeModified=bool(subprocess.check_output(['git','status','--porcelain','--untracked-files=no'],cwd=repo,text=True).strip()));v['supersedes']+=['20261211-R4','20261211-R5'];v['includes']+=['multi-meter retailer source split and single combined invoice','fee continuation generator matching','verified historical rental period review','guarded company and rental corrections','portable original evidence import'];(dest/'version.json').write_text(json.dumps(v,ensure_ascii=False,indent=2),encoding='utf-8-sig')
# Update the existing EF worker payload, never credentials/config/state.
for target in (dest/'ef-worker').glob('*.mjs'):
 current=repo/'scripts/ef-automation'/target.name
 if current.exists():shutil.copyfile(current,target)
ref=dest/'reference';ref.mkdir(exist_ok=True)
shutil.copyfile(Path('C:/Users/ASUS/Downloads/資產管理清單2026.xlsx'),ref/'資產管理清單2026.xlsx')
for name in ['reconcile-historical-payments.py','prepare-source-audit.py']:
 shutil.copyfile(repo/'scripts/data-import'/name,dest/'data-import'/name)
for p in dest.rglob('*.ps1'):
 p.write_text(p.read_text(encoding='utf-8-sig'),encoding='utf-8-sig')
entries=[{'path':p.relative_to(dest).as_posix(),'sha256':hashlib.sha256(p.read_bytes()).hexdigest()} for p in sorted(dest.rglob('*')) if p.is_file() and p.name!='checksums.json'];(dest/'checksums.json').write_text(json.dumps(entries,ensure_ascii=False,indent=2),encoding='utf-8-sig')
with zipfile.ZipFile(dest.with_suffix('.zip'),'w',zipfile.ZIP_DEFLATED) as z:
 for p in sorted(dest.rglob('*')):
  if p.is_file():z.write(p,p.relative_to(dest.parent).as_posix())
print(json.dumps({'zip':str(dest.with_suffix('.zip')),'sha256':hashlib.sha256(dest.with_suffix('.zip').read_bytes()).hexdigest(),'ruleCount':len(merged),'files':len(entries)}))
