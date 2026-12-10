"""Build finance review R2, including portable rule reconciliation; never deploy."""
from pathlib import Path
import sys,runpy,json,hashlib,shutil,zipfile,subprocess
repo=Path(__file__).resolve().parents[2]
seed,binary,rules,dest=map(Path,sys.argv[1:])
sys.argv=[str(repo/'scripts/release/build-invoice-pairing-20261210.py'),str(seed),str(binary),str(dest)]
runpy.run_path(sys.argv[0],run_name='__main__')
p=dest/'Update-Windows.ps1';s=p.read_text(encoding='utf-8-sig').replace("$new='local/energy-ops:20261210-invoice-pairing-r1'","$new='local/energy-ops:20261210-finance-r2'").replace('20261210-invoice-pairing-r1))','20261210-invoice-pairing-r1|20261210-finance-r2))');p.write_text(s,encoding='utf-8-sig')
(dest/'data-import').mkdir();shutil.copyfile(rules,dest/'data-import/rent-corrections.json');shutil.copyfile(repo/'scripts/data-import/import-rent-package.mjs',dest/'data-import/import-rent-package.mjs');shutil.copyfile(repo/'scripts/release/Update-Rent-Rules.ps1',dest/'Update-Rent-Rules.ps1')
rows=[]
for entry in json.loads(rules.read_text(encoding='utf-8-sig'))['items']:
 r=entry['after'];patterns=r.get('paymentEvidencePatterns',[])
 if r.get('calculationType')=='generationTariff' or len(patterns)==1:rows.append({'project':r['sourceProjectCode'],'calc':'R-D' if r.get('calculationType')=='generationTariff' else None,'pay':patterns[0] if len(patterns)==1 else None})
sql=(repo/'scripts/data-import/rent-contract-codes.template.sql').read_text(encoding='utf-8').replace('__ROWS__',json.dumps(rows).replace("'","''"));(dest/'data-import/rent-contract-codes.sql').write_text(sql,encoding='utf-8')
p=dest/'Update-All.ps1';s=p.read_text(encoding='utf-8-sig');s=s.replace("& (Join-Path $PSScriptRoot 'Update-Intake.ps1')","& (Join-Path $PSScriptRoot 'Update-Rent-Rules.ps1')\n& (Join-Path $PSScriptRoot 'Update-Intake.ps1')");s=s.replace('Confirm the preview in the platform.','Final approval automatically queues complete EF forms.');p.write_text(s,encoding='utf-8-sig')
shutil.copyfile(repo/'docs/finance-review-20261210.md',dest/'START-HERE.md')
v=json.loads((dest/'version.json').read_text(encoding='utf-8-sig'));v.update(release='20261210-R2-finance-review',image='local/energy-ops:20261210-finance-r2',sourceWorkingTreeModified=bool(subprocess.check_output(['git','status','--porcelain','--untracked-files=no'],cwd=repo,text=True).strip()));v['includes']+=['attachment-first intake list','review status progression','approval automatically queues complete EF tasks','generation-times-tariff rental rule','10 missing project rules and 20 corrections','project-specific shared-meter previews and evidence patterns'];(dest/'version.json').write_text(json.dumps(v,ensure_ascii=False,indent=2),encoding='utf-8-sig')
entries=[{'path':p.relative_to(dest).as_posix(),'sha256':hashlib.sha256(p.read_bytes()).hexdigest()} for p in sorted(dest.rglob('*')) if p.is_file() and p.name!='checksums.json'];(dest/'checksums.json').write_text(json.dumps(entries,ensure_ascii=False,indent=2),encoding='utf-8-sig')
with zipfile.ZipFile(dest.with_suffix('.zip'),'w',zipfile.ZIP_DEFLATED) as z:
 for p in sorted(dest.rglob('*')):
  if p.is_file():z.write(p,p.relative_to(dest.parent).as_posix())
print(json.dumps({'zip':str(dest.with_suffix('.zip')),'sha256':hashlib.sha256(dest.with_suffix('.zip').read_bytes()).hexdigest(),'files':len(entries)}))
