from pathlib import Path
import sys,runpy,json,hashlib,zipfile
repo=Path(__file__).resolve().parents[2];args=sys.argv[1:]
sys.argv=[str(repo/'scripts/release/build-full-journey-20261210.py'),*args];runpy.run_path(sys.argv[0],run_name='__main__');dest=Path(args[3])
p=dest/'Update-Windows.ps1';s=p.read_text(encoding='utf-8-sig').replace("$new='local/energy-ops:20261210-journey-r6'","$new='local/energy-ops:20261211-auto-submit-r1'").replace('20261210-journey-r6))','20261210-journey-r6|20261211-auto-submit-r1))')
s=s.replace('function Verify-DeliveryApis {',(repo/'scripts/release/Review-Readiness.ps1').read_text(encoding='utf-8-sig')+'\nfunction Verify-DeliveryApis {\n Write-ReviewReadiness')
s=s.replace("$null=Api GET '/departments'",'Write-ReviewReadiness').replace("if($tasks.PSObject.Properties.Name -notcontains 'items'){throw 'EF task API response missing items.'}","if($tasks.PSObject.Properties.Name -notcontains 'items'){throw 'EF task API response missing items.'}\n if($tasks.capabilities.automaticSubmission -ne $true){throw 'EF automatic submission API capability missing.'}")
p.write_text(s,encoding='utf-8-sig')
p=dest/'Update-All.ps1';s=p.read_text(encoding='utf-8-sig').replace('No EF application saved or submitted.','Automatic EF submission is enabled for approved complete tasks. Supervisor approval is still required in EF.');p.write_text(s,encoding='utf-8-sig')
for name in ['START-HERE.md','VERIFICATION.md']:(dest/name).write_text((repo/'docs/automatic-submission-20261211.md').read_text(encoding='utf-8-sig'),encoding='utf-8-sig')
p=dest/'version.json';v=json.loads(p.read_text(encoding='utf-8-sig'));v.update(release='20261211-R1-auto-submit',image='local/energy-ops:20261211-auto-submit-r1',remoteEFSubmissionVerified=False);v['supersedes']+=['20261210-R6'];v['includes']+=['authorized automatic submission with explicit success receipt','close browser after each task and continue queue','unknown response never automatically resubmitted','review department readiness report','formal orchestrator real-payload local simulation'];p.write_text(json.dumps(v,ensure_ascii=False,indent=2),encoding='utf-8-sig')
e=[{'path':p.relative_to(dest).as_posix(),'sha256':hashlib.sha256(p.read_bytes()).hexdigest()} for p in sorted(dest.rglob('*')) if p.is_file() and p.name!='checksums.json'];(dest/'checksums.json').write_text(json.dumps(e,ensure_ascii=False,indent=2),encoding='utf-8-sig')
with zipfile.ZipFile(dest.with_suffix('.zip'),'w',zipfile.ZIP_DEFLATED) as z:
 for p in sorted(dest.rglob('*')):
  if p.is_file():z.write(p,p.relative_to(dest.parent).as_posix())
print(json.dumps({'zip':str(dest.with_suffix('.zip')),'sha256':hashlib.sha256(dest.with_suffix('.zip').read_bytes()).hexdigest(),'files':len(e)}))
