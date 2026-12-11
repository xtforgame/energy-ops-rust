$ErrorActionPreference='Stop'
$repo=Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$taskRoot=Join-Path $env:TEMP ('energy-install-tests-'+[guid]::NewGuid());New-Item -ItemType Directory $taskRoot|Out-Null
$ef=Join-Path $taskRoot 'ef';New-Item -ItemType Directory $ef|Out-Null
Set-Content (Join-Path $ef 'Start-EF.ps1') '# ORIGINAL'
Set-Content (Join-Path $ef 'worker-config.json') '{broken'
$installer=Join-Path $repo 'scripts/ef-automation/Install-Worker.ps1'
$failed=$false;try{& $installer -TargetDirectory $ef -CheckOnly}catch{$failed=$true}
if(!$failed -or (Get-ChildItem $ef -Directory).Count -gt 0 -or (Get-Content (Join-Path $ef 'Start-EF.ps1')) -ne '# ORIGINAL'){throw 'Invalid configuration mutated files'}
Set-Content (Join-Path $ef 'worker-config.json') '{"url":"http://127.0.0.1:11950","org":1,"stateDir":"worker-state","custom":"keep"}'
Set-Content (Join-Path $ef 'credentials.env') 'TEST_ONLY'
New-Item -ItemType Directory (Join-Path $ef 'worker-state')|Out-Null
Set-Content (Join-Path $ef 'worker-state/42.json') '{"state":"submitted"}'
$global:energyTestInjectFailure=$true
function Copy-Item {param([string]$LiteralPath,[string]$Destination,[switch]$Force)
 if($global:energyTestInjectFailure -and $Destination.EndsWith('\unified-demo.mjs')){$global:energyTestInjectFailure=$false;throw 'INJECTED_COPY_FAILURE'}
 Microsoft.PowerShell.Management\Copy-Item -LiteralPath $LiteralPath -Destination $Destination -Force:$Force
}
$failed=$false;try{& $installer -TargetDirectory $ef}catch{$failed=$true}
if(!$failed -or (Get-Content (Join-Path $ef 'Start-EF.ps1')) -ne '# ORIGINAL' -or (Test-Path (Join-Path $ef 'submit-form.mjs'))){throw 'Rollback failed'}
Remove-Item Function:\Copy-Item
& $installer -TargetDirectory $ef
& $installer -TargetDirectory $ef
$c=Get-Content (Join-Path $ef 'worker-config.json') -Raw | ConvertFrom-Json
if(!$c.autoSubmit -or $c.custom -ne 'keep' -or (Get-Content (Join-Path $ef 'credentials.env')) -ne 'TEST_ONLY' -or !(Test-Path (Join-Path $ef 'worker-state/42.json'))){throw 'Retention failed'}
$mail=Join-Path $taskRoot 'mail';New-Item -ItemType Directory $mail|Out-Null
Set-Content (Join-Path $mail 'outlook.mjs') 'export async function run(){return {...message,attachments};}'
Set-Content (Join-Path $mail 'config.json') '{"keep":true}'
$mailInstaller=Join-Path $repo 'scripts/mail-intake/Update-Mail-Date.ps1'
& $mailInstaller -TargetDirectory $mail
& $mailInstaller -TargetDirectory $mail
$s=Get-Content (Join-Path $mail 'outlook.mjs') -Raw
if(([regex]::Matches($s,'import \{readReceivedDate\}')).Count -ne 1 -or ([regex]::Matches($s,'await readReceivedDate')).Count -ne 1){throw 'Repeated mail patch duplicated code'}
node --check (Join-Path $mail 'outlook.mjs');if($LASTEXITCODE -ne 0){throw 'Mail syntax failed'}
Write-Host 'INSTALL TESTS PASSED: invalid config no mutation; interrupted copy rollback; two reruns; credentials and task state preserved; mail patch idempotent'
