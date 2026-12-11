from pathlib import Path
import sys,runpy,json,hashlib,zipfile,shutil
repo=Path(__file__).resolve().parents[2];args=sys.argv[1:]
sys.argv=[str(repo/'scripts/release/build-auto-submit-20261211.py'),*args];runpy.run_path(sys.argv[0],run_name='__main__');dest=Path(args[3])
for name in ['received-date.mjs','Update-Mail-Date.ps1']:shutil.copyfile(repo/'scripts/mail-intake'/name,dest/name)
p=dest/'Update-Windows.ps1';s=p.read_text(encoding='utf-8-sig').replace("$new='local/energy-ops:20261211-auto-submit-r1'","$new='local/energy-ops:20261211-mail-date-r2'").replace('20261211-auto-submit-r1))','20261211-auto-submit-r1|20261211-mail-date-r2))');p.write_text(s,encoding='utf-8-sig')
p=dest/'Update-All.ps1';s=p.read_text(encoding='utf-8-sig').replace("$ErrorActionPreference='Stop'","$ErrorActionPreference='Stop'\n& (Join-Path $PSScriptRoot 'Update-Mail-Date.ps1') -CheckOnly",1).replace("& (Join-Path $PSScriptRoot 'Update-Rent-Rules.ps1')","& (Join-Path $PSScriptRoot 'Update-Mail-Date.ps1')\n& (Join-Path $PSScriptRoot 'Update-Rent-Rules.ps1')");p.write_text(s,encoding='utf-8-sig')
for name in ['START-HERE.md','VERIFICATION.md']:
 p=dest/name;p.write_text((repo/'docs/mail-date-payment-20261211.md').read_text(encoding='utf-8-sig')+'\n\n'+p.read_text(encoding='utf-8-sig'),encoding='utf-8-sig')
p=dest/'version.json';v=json.loads(p.read_text(encoding='utf-8-sig'));v.update(release='20261211-R2-mail-date',image='local/energy-ops:20261211-mail-date-r2');v['supersedes']+=['20261211-R1'];v['includes']+=['original email receipt date end-to-end provenance','rental default payment date receipt plus ten calendar days','finance date override preserved, contract wording retained','old undated uploads do not use today'];p.write_text(json.dumps(v,ensure_ascii=False,indent=2),encoding='utf-8-sig')
e=[{'path':p.relative_to(dest).as_posix(),'sha256':hashlib.sha256(p.read_bytes()).hexdigest()} for p in sorted(dest.rglob('*')) if p.is_file() and p.name!='checksums.json'];(dest/'checksums.json').write_text(json.dumps(e,ensure_ascii=False,indent=2),encoding='utf-8-sig')
with zipfile.ZipFile(dest.with_suffix('.zip'),'w',zipfile.ZIP_DEFLATED) as z:
 for p in sorted(dest.rglob('*')):
  if p.is_file():z.write(p,p.relative_to(dest.parent).as_posix())
print(json.dumps({'zip':str(dest.with_suffix('.zip')),'sha256':hashlib.sha256(dest.with_suffix('.zip').read_bytes()).hexdigest(),'files':len(e)}))
