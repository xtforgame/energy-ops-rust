from pathlib import Path
import sys,runpy,json,hashlib,zipfile
repo=Path(__file__).resolve().parents[2]; args=sys.argv[1:]
sys.argv=[str(repo/'scripts/release/build-checked-20261211.py'),*args]
runpy.run_path(sys.argv[0],run_name='__main__'); dest=Path(args[3])
p=dest/'Update-Windows.ps1';s=p.read_text(encoding='utf-8-sig').replace("$new='local/energy-ops:20261211-checked-r3'","$new='local/energy-ops:20261211-station-r4'").replace('20261211-checked-r3))','20261211-checked-r3|20261211-station-r4))');p.write_text(s,encoding='utf-8-sig')
for name in ['START-HERE.md','VERIFICATION.md']:
 p=dest/name;s=p.read_text(encoding='utf-8-sig').replace('請只交付本 R3 整合包','請只交付本 R4 整合包');p.write_text((repo/'docs/station-entry-20261211.md').read_text(encoding='utf-8-sig')+'\n\n'+s,encoding='utf-8-sig')
p=dest/'version.json';v=json.loads(p.read_text(encoding='utf-8-sig'));v.update(release='20261211-R4-station',image='local/energy-ops:20261211-station-r4');v['supersedes']+=['20261211-R3'];v['includes']+=['manual station meter required with documented exception','normalized station duplicate meter rejection and concurrent creation protection'];p.write_text(json.dumps(v,ensure_ascii=False,indent=2),encoding='utf-8-sig')
entries=[{'path':p.relative_to(dest).as_posix(),'sha256':hashlib.sha256(p.read_bytes()).hexdigest()} for p in sorted(dest.rglob('*')) if p.is_file() and p.name!='checksums.json'];(dest/'checksums.json').write_text(json.dumps(entries,ensure_ascii=False,indent=2),encoding='utf-8-sig')
with zipfile.ZipFile(dest.with_suffix('.zip'),'w',zipfile.ZIP_DEFLATED) as z:
 for p in sorted(dest.rglob('*')):
  if p.is_file():z.write(p,p.relative_to(dest.parent).as_posix())
print(json.dumps({'zip':str(dest.with_suffix('.zip')),'sha256':hashlib.sha256(dest.with_suffix('.zip').read_bytes()).hexdigest()}))
