param([Parameter(Mandatory=$true)][string]$Package)
$ErrorActionPreference='Stop'
$root=Join-Path $env:TEMP ('intake-install-test-'+[guid]::NewGuid().ToString('N'))
$intake=Join-Path $root 'intake';$collector=Join-Path $root 'collector'
New-Item -ItemType Directory -Path $intake,(Join-Path $collector 'runtime'),(Join-Path $collector 'data')|Out-Null
foreach($f in @('Collect-And-Import.ps1','Credentials.ps1','state.json')){Set-Content -LiteralPath (Join-Path $intake $f) -Value 'retained fixture'}
Set-Content -LiteralPath (Join-Path $intake 'platform.private.json') -Value '{"baseUrl":"http://127.0.0.1:11950","orgId":1,"username":"fixture","password":"fixture"}'
foreach($f in @('cli.mjs','config.json','runtime\node.exe','data\profile-fixture','data\dedup-fixture')){Set-Content -LiteralPath (Join-Path $collector $f) -Value 'retained fixture'}
$protected=@((Join-Path $intake 'platform.private.json'),(Join-Path $intake 'Credentials.ps1'),(Join-Path $intake 'state.json'),(Join-Path $collector 'config.json'),(Join-Path $collector 'data\profile-fixture'),(Join-Path $collector 'data\dedup-fixture'))
$hashes=@{};foreach($f in $protected){$hashes[$f]=(Get-FileHash -LiteralPath $f).Hash}
function Get-CimInstance {param($ClassName,$Filter)}
function Get-ScheduledTask {param($TaskName,$ErrorAction)}
& (Join-Path $Package 'Install-Unified.ps1') -IntakeDirectory $intake -CollectorDirectory $collector
$cfg=Join-Path $intake 'pipeline-config.json';$cfgHash=(Get-FileHash -LiteralPath $cfg).Hash
& (Join-Path $Package 'Install-Unified.ps1') -IntakeDirectory $intake -CollectorDirectory $collector
foreach($f in $protected){if((Get-FileHash -LiteralPath $f).Hash -ne $hashes[$f]){throw "Changed protected file: $f"}}
if((Get-FileHash -LiteralPath $cfg).Hash -ne $cfgHash){throw 'Configuration overwritten'}
foreach($name in @('Start.bat','Start.cmd')){if((Get-Content (Join-Path $collector $name) -Raw) -notmatch 'Start-Integrated.ps1'){throw 'Entry not integrated'}}
foreach($p in Get-ChildItem -LiteralPath $Package -Filter '*.ps1'){
 $errors=$null;$tokens=$null;[Management.Automation.Language.Parser]::ParseFile($p.FullName,[ref]$tokens,[ref]$errors)|Out-Null
 if($errors){throw ($errors|Out-String)}
 if([IO.File]::ReadAllBytes($p.FullName)[0] -ne 239){throw 'PowerShell UTF8 BOM missing'}
}
Write-Host 'PASS: repeated install, credential/config/profile/dedup preservation, both original entries, Windows PowerShell parsing.'
function Get-ScheduledTask {param($TaskName,$ErrorAction) [pscustomobject]@{TaskName=$TaskName;State='Ready';Actions=@([pscustomobject]@{Arguments=(Join-Path $collector 'cli.mjs')+' watch'})}}
function Export-ScheduledTask {param($TaskName) '<fixture-task/>'}
function New-ScheduledTaskAction {param($Execute,$Argument) [pscustomobject]@{Execute=$Execute;Arguments=$Argument}}
function Set-ScheduledTask {param($TaskName,$Action) if($Action.Arguments -notmatch 'Start.ps1.*-Watch'){throw 'Task not integrated'};$global:intakeTestTaskUpdated=$true}
& (Join-Path $Package 'Install-Unified.ps1') -IntakeDirectory $intake -CollectorDirectory $collector
if(!$global:intakeTestTaskUpdated){throw 'Existing schedule not migrated'}
Write-Host 'PASS: existing owned schedule action migrated (mock scheduler, not a real scheduled task).'
Write-Host "Evidence: $root"
