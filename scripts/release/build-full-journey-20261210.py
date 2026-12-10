"""Build R6 from the R3-compatible integrated shell; no customer deployment."""
from pathlib import Path
import sys,runpy,json,hashlib,zipfile
repo=Path(__file__).resolve().parents[2]
args=sys.argv[1:]
sys.argv=[str(repo/'scripts/release/build-finance-review-20261210.py'),*args]
runpy.run_path(sys.argv[0],run_name='__main__')
dest=Path(args[3])
p=dest/'Update-Windows.ps1';s=p.read_text(encoding='utf-8-sig').replace("$new='local/energy-ops:20261210-finance-r2'","$new='local/energy-ops:20261210-journey-r6'").replace('20261210-finance-r2))','20261210-finance-r2|20261210-finance-r3|20261210-archive-r4|20261210-archive-r5|20261210-journey-r6))');p.write_text(s,encoding='utf-8-sig')
p=dest/'version.json';v=json.loads(p.read_text(encoding='utf-8-sig'));v.update(release='20261210-R6-full-journey',image='local/energy-ops:20261210-journey-r6',supersedes=['20261210-R2','20261210-R3','20261210-R4','20261210-R5']);v['includes']+=['manual correction identifier suffix fix','encrypted inverter PDF annotation with original preservation','archive by title notice month','company folder fallback without staff identity','retailer title month extraction for existing records','independent invoice and expense tasks per surplus bill','known Tianneng review routing','rental incomplete date blocks only EF handoff'];p.write_text(json.dumps(v,ensure_ascii=False,indent=2),encoding='utf-8-sig')
p=dest/'START-HERE.md';p.write_text((repo/'docs/full-journey-20261210.md').read_text(encoding='utf-8')+'\n\n'+p.read_text(encoding='utf-8-sig'),encoding='utf-8-sig')
p=dest/'VERIFICATION.md';p.write_text((repo/'docs/full-journey-20261210.md').read_text(encoding='utf-8'),encoding='utf-8-sig')
e=[{'path':p.relative_to(dest).as_posix(),'sha256':hashlib.sha256(p.read_bytes()).hexdigest()} for p in sorted(dest.rglob('*')) if p.is_file() and p.name!='checksums.json'];(dest/'checksums.json').write_text(json.dumps(e,ensure_ascii=False,indent=2),encoding='utf-8-sig')
with zipfile.ZipFile(dest.with_suffix('.zip'),'w',zipfile.ZIP_DEFLATED) as z:
 for p in sorted(dest.rglob('*')):
  if p.is_file():z.write(p,p.relative_to(dest.parent).as_posix())
print(json.dumps({'zip':str(dest.with_suffix('.zip')),'sha256':hashlib.sha256(dest.with_suffix('.zip').read_bytes()).hexdigest()}))
