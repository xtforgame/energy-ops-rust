"""在已套用 12/14 R2 的主機上一次離線更新。私有租金差異檔不進版控。"""
from pathlib import Path
import hashlib, json, shutil, subprocess, zipfile, sys, re
repo=Path(__file__).resolve().parents[2]
seed,binary,school,d=map(Path,sys.argv[1:])
def sha(p): return hashlib.sha256(p.read_bytes()).hexdigest()
def read(p):return p.read_text(encoding='utf-8-sig')
def write(p,s):p.write_text(s,encoding='utf-8-sig' if p.suffix in ['.ps1','.json'] else 'utf8')
def git(*args):return subprocess.check_output(['git',*args],cwd=repo,text=True).strip()
assert sha(seed)=='964d89c68baaea224acb13d791f9fa0ff6308331ff406efa0f815cadbce5ac43'
assert not git('status','--porcelain','--untracked-files=no')
assert binary.read_bytes()[:4]==b'\x7fELF'
assert not d.exists() and not d.with_suffix('.zip').exists()
d.mkdir(parents=True)
with zipfile.ZipFile(seed) as z:
 for f in z.namelist():
  rel=f.split('/',1)[1]
  if not rel or rel.startswith(('data-import/','reference/','web/')) or '/' not in rel and rel not in ['Update-All.ps1','Update-Windows.ps1','Update-Intake.ps1','Dockerfile','version.json','Update-Rent-Rules.ps1','archive-finance.example.json','.dockerignore']: continue
  p=d/rel;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(z.read(f))
shutil.copyfile(binary,d/'energy-ops')
shutil.copytree(repo/'web/dist',d/'web')
for folder,src,installer in [('ef-worker','ef-automation','ef-worker/Install-Worker.ps1'),('mail-intake','mail-intake','Update-Intake.ps1')]:
 for p in (d/folder).iterdir():
  rel=Path('scripts')/src/p.name
  if git('diff','--name-only','055e948','HEAD','--',str(rel).replace('\\','/')) and (repo/rel).is_file():
   if p.suffix=='.ps1':write(p,read(repo/rel))
   else:shutil.copyfile(repo/rel,p)
 p=d/installer
 s=read(p).replace('$names=@(',"$names=@('service-client.mjs',",1)
 if folder=='ef-worker':
  s=read(repo/'scripts/ef-automation/Install-Worker.ps1').replace('$names=@(',"$names=@('service-client.mjs',",1).replace('$forceDemo=$false','$forceDemo=$true')
  assert '$forceDemo=$true' in s
 write(p,s)
 shutil.copyfile(repo/'scripts/secure-access/service-client.mjs',d/folder/'service-client.mjs')
 for p in (d/folder).glob('*.mjs'):
  if b'../secure-access/service-client.mjs' in p.read_bytes():p.write_bytes(p.read_bytes().replace(b'../secure-access/service-client.mjs',b'./service-client.mjs'))
p=d/'Update-Windows.ps1'
tag='local/energy-ops:20261216-finance-r1'
s=read(p).replace("local/energy-ops:20261212-ledger-r1'",tag+"'").replace('|20261212-ledger-r1))','|20261212-ledger-r1|20261216-finance-r1))')
s=s.replace('  $rows+=Query "SELECT',"""  $record='to_jsonb(t)'
  if($table -eq 'tbl_energy_attachment'){$record="(to_jsonb(t) - 'rent_station_id' - 'invoice_bill_id')"}
  $rows+=Query "SELECT""").replace('string_agg(to_jsonb(t)::text','string_agg(($record)::text')
assert 'string_agg(($record)::text' in s and tag in s
write(p,s)
p=d/'Update-Rent-Rules.ps1'
write(p,read(p).split('$sql=Get-Content')[0]+"Write-Host 'School rent update verified.'\n")
(d/'data-import').mkdir()
shutil.copyfile(repo/'scripts/data-import/import-rent-package.mjs',d/'data-import/import-rent-package.mjs')
delta=json.loads(read(school))
assert len(delta['items'])==8
for row in delta['items']:
 row['updateOnly']=True
 row['requireUnchanged']=['sourceProjectCode','percent','annualRent','basis','cycleMonths','calculationType','status']
write(d/'data-import/rent-corrections.json',json.dumps(delta,ensure_ascii=False,indent=2))
p=d/'Update-All.ps1'
s=read(p)
s=s[:s.index('$pipeline=')]+s[s.index("& (Join-Path $PSScriptRoot 'ef-worker\\Install-Worker.ps1')"):]
s='\n'.join(l for l in s.splitlines() if not any(x in l for x in ['Update-Mail-Date','Repair-Company','Update-Source-Evidence','Install-Platform-Autostart','ALL UPDATED.']))
s=s.replace("& (Join-Path $PSScriptRoot 'Update-Rent-Rules.ps1')","try { & (Join-Path $PSScriptRoot 'Update-Rent-Rules.ps1') } catch { Write-Warning $_.Exception.Message; $schoolPending=$true }")
s=s.replace("& (Join-Path $EfDirectory 'Install-EF-Autostart.ps1') -TargetDirectory $EfDirectory","& (Join-Path $EfDirectory 'Install-EF-Autostart.ps1') -TargetDirectory $EfDirectory -NoStart")
write(p,s+"""
if($schoolPending){throw 'Platform and tools installed. School data requires review. See reports/rent-rules-plan.json. EF not started.'}
$installed=Get-Content -LiteralPath (Join-Path $EfDirectory 'worker-config.json') -Raw -Encoding UTF8 | ConvertFrom-Json
if($installed.autoSubmit -isnot [bool] -or $installed.autoSubmit){throw 'EF not started: expected demo mode.'}
Start-ScheduledTask -TaskName 'EnergyOps-EF-AutoFill'
Write-Host 'UPDATE COMPLETE. Demo mode: autoSubmit=false. EF startup requested. Start mail separately.'
""")
write(d/'version.json',json.dumps(dict(release=d.name,sourceCommit=git('rev-parse','HEAD'),image=tag,requires='20261214_R2',autoSubmit=False),indent=2))
write(d/'START-HERE.md',read(repo/'scripts/release/DEMO-20261216.md'))
write(d/'.dockerignore','*\n!energy-ops\n!web/\n!web/**\n')
entries=[dict(path=p.relative_to(d).as_posix(),sha256=sha(p)) for p in sorted(d.rglob('*')) if p.is_file()]
write(d/'checksums.json',json.dumps(entries,indent=2))
out=d.with_suffix('.zip')
with zipfile.ZipFile(out,'x',zipfile.ZIP_DEFLATED) as z:
 for p in d.rglob('*'):
  if p.is_file():z.write(p,p.relative_to(d.parent).as_posix())
with zipfile.ZipFile(out) as z:
 assert z.testzip() is None
 for e in entries:assert hashlib.sha256(z.read(d.name+'/'+e['path'])).hexdigest()==e['sha256']
print(len(entries),out,sha(out))
