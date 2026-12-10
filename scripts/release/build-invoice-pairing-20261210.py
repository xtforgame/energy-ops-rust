"""Build merged rent/archive update from the previously delivered R3 shell."""
from pathlib import Path
import hashlib,json,shutil,subprocess,sys,zipfile
repo=Path(__file__).resolve().parents[2]
seed,binary,dest=map(Path,sys.argv[1:])
if dest.exists() or dest.with_suffix('.zip').exists():raise SystemExit('Preserve previous releases; use a new destination')
for e in json.loads((seed/'checksums.json').read_text(encoding='utf-8-sig')):
    if hashlib.sha256((seed/e['path']).read_bytes()).hexdigest()!=e['sha256'].lower():raise SystemExit('Invalid seed: '+e['path'])
shutil.copytree(seed,dest,ignore=shutil.ignore_patterns('reports','checksums.json','web','energy-ops','version.json','START-HERE.md','VERIFICATION.md'))
(dest/'reports').mkdir()
shutil.copyfile(binary,dest/'energy-ops');shutil.copytree(repo/'web/dist',dest/'web')
p=dest/'Update-Windows.ps1';s=p.read_text(encoding='utf-8-sig')
assert "$new='local/energy-ops:20261208-finance-r3'" in s
s=s.replace("$new='local/energy-ops:20261208-finance-r3'","$new='local/energy-ops:20261210-invoice-pairing-r1'")
s=s.replace('20261208-finance-r3))','20261208-finance-r3|20261208-payment-r4|20261209-rent-archive-r1|20261209-rent-archive-r2|20261210-invoice-pairing-r1))')
p.write_text(s,encoding='utf-8-sig')
# Copy only runtime code; retain customer's account, config, profiles and state.
names=['Collect-And-Import.ps1','pipeline.mjs','process-lock.mjs','ingest-folder.mjs','form-fields.generated.mjs','platform-archive.mjs','share-archive.mjs','pdf-station-label.generated.mjs','SHARE-ARCHIVE.md']
for name in names:shutil.copyfile(repo/'scripts/mail-intake'/name,dest/'mail-intake'/name)
p=dest/'Update-Intake.ps1';s=p.read_text(encoding='utf-8-sig');start=s.index('$names=@(');end=s.index('\n',start)
s=s[:start]+"$names=@("+','.join("'"+n+"'" for n in names)+')'+s[end:]
# A unified collector must already exist; never replace a legacy launcher with missing pipeline config.
pos=s.index('$names=@(')
s=s[:pos]+"if(!(Test-Path -LiteralPath (Join-Path $TargetDirectory 'pipeline-config.json'))){throw 'Requires the installed unified mail pipeline (20261208). No files changed.'}\n"+s[pos:]
p.write_text(s,encoding='utf-8-sig')
for p in (repo/'scripts/ef-automation').iterdir():
    if p.is_file() and p.suffix in ['.mjs','.ps1','.cmd']:shutil.copyfile(p,dest/'ef-worker'/p.name)
p=dest/'Update-All.ps1';s=p.read_text(encoding='utf-8-sig');pos=s.index('$ps=Join-Path')
s=s[:pos]+"if(!(Test-Path -LiteralPath (Join-Path $IntakeDirectory 'pipeline-config.json'))){throw 'Install unified mail pipeline first. No update started.'}\n$intakeActive=Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -and $_.CommandLine.IndexOf($IntakeDirectory,[StringComparison]::OrdinalIgnoreCase) -ge 0 -and $_.CommandLine -match '(pipeline|ingest-folder)\\.mjs' }\nif($intakeActive){throw 'Stop the mail/import tool before update; it has not been terminated.'}\n"+s[pos:]
p.write_text(s,encoding='utf-8-sig')
shutil.copyfile(repo/'docs/invoice-pairing-delivery-20261210.md',dest/'START-HERE.md')
shutil.copyfile(repo/'docs/tianneng-invoice-sop-20261209.md',dest/'TIANNENG-SOP.md')
shutil.copyfile(repo/'docs/invoice-pairing-verification-20261210.md',dest/'VERIFICATION.md')
shutil.copyfile(repo/'scripts/mail-intake/archive-finance.example.json',dest/'archive-finance.example.json')
commit=subprocess.check_output(['git','-C',str(repo),'rev-parse','HEAD'],text=True).strip()
(dest/'version.json').write_text(json.dumps({'release':'20261210-R1-invoice-pairing','sourceCommit':commit,'image':'local/energy-ops:20261210-invoice-pairing-r1','baseImage':'local/energy-ops:20261202-r3-csv','customerDeployed':False,'archiveConfigurationChanged':False,'includes':['merged Rick master updates','single-bill rental preview','station-labelled PDF archive','latest integrated intake runtime','EF operator handoff','Tianneng invoice SOP defaults and instructions','same-generator same-month attachment pairing','merged invoice PDF and EF attachment upload']},ensure_ascii=False,indent=2),encoding='utf-8-sig')
entries=[{'path':p.relative_to(dest).as_posix(),'sha256':hashlib.sha256(p.read_bytes()).hexdigest()} for p in sorted(dest.rglob('*')) if p.is_file()]
(dest/'checksums.json').write_text(json.dumps(entries,ensure_ascii=False,indent=2),encoding='utf-8-sig')
with zipfile.ZipFile(dest.with_suffix('.zip'),'w',zipfile.ZIP_DEFLATED) as z:
    for p in sorted(dest.rglob('*')):
        if p.is_file():z.write(p,p.relative_to(dest.parent).as_posix())
print(json.dumps({'zip':str(dest.with_suffix('.zip')),'commit':commit,'files':len(entries)}))
