$ErrorActionPreference='Stop'
$source=Join-Path (Get-Location) 'scripts\ef-automation'
$target=Join-Path (Get-Location) 'output\ef-install-fixture'
New-Item -ItemType Directory -Force -Path $target|Out-Null
Set-Content -LiteralPath (Join-Path $target 'Start-EF.ps1') -Value '# old entry'
$runtime=Join-Path $target 'collector\runtime';New-Item -ItemType Directory -Force -Path $runtime|Out-Null
Set-Content -LiteralPath (Join-Path $runtime 'node.exe') -Value 'fixture'
@{collector=(Join-Path $target 'collector');stateDir='worker-state';url='http://127.0.0.1:11964/';org=1}|ConvertTo-Json|Set-Content -LiteralPath (Join-Path $target 'worker-config.json') -Encoding UTF8
$secret=ConvertTo-SecureString 'synthetic-test-only' -AsPlainText -Force
foreach($kind in @('platform','payment','invoice')){[pscredential]::new('fixture',$secret)|Export-Clixml -LiteralPath (Join-Path $target "ef-$kind.credential.xml")}
New-Item -ItemType Directory -Force -Path (Join-Path $target 'worker-state')|Out-Null
Set-Content -LiteralPath (Join-Path $target 'worker-state\42.json') -Value '{"state":"started"}'
$protected=Get-ChildItem -LiteralPath $target -File -Recurse|Where-Object {$_.Name -match 'credential|config|42.json'}
$hashes=@{};foreach($f in $protected){$hashes[$f.FullName]=(Get-FileHash -LiteralPath $f.FullName).Hash}
& (Join-Path $source 'Install-EF-Autostart.ps1') -TargetDirectory $target -CheckOnly
& (Join-Path $source 'Install-Worker.ps1') -TargetDirectory $target
Start-Sleep -Seconds 1
& (Join-Path $source 'Install-Worker.ps1') -TargetDirectory $target
foreach($p in $hashes.Keys){if((Get-FileHash -LiteralPath $p).Hash -ne $hashes[$p]){throw "Protected state changed: $p"}}
# Capture Task Scheduler arguments without registering or starting any real task.
function New-ScheduledTaskAction {param($Execute,$Argument) @{Execute=$Execute;Argument=$Argument}}
function New-ScheduledTaskTrigger {param([switch]$AtLogOn,$User) @{AtLogOn=$AtLogOn;User=$User}}
function New-ScheduledTaskPrincipal {param($UserId,$LogonType,$RunLevel) @{UserId=$UserId;LogonType=$LogonType;RunLevel=$RunLevel}}
function New-ScheduledTaskSettingsSet {param($ExecutionTimeLimit,$MultipleInstances,[switch]$StartWhenAvailable,[switch]$AllowStartIfOnBatteries,[switch]$DontStopIfGoingOnBatteries,$RestartCount,$RestartInterval) @{MultipleInstances=$MultipleInstances;RestartCount=$RestartCount}}
function Register-ScheduledTask {param($TaskName,$Action,$Trigger,$Principal,$Settings,$Description,[switch]$Force) $global:registration=@{Name=$TaskName;Action=$Action;Trigger=$Trigger;Principal=$Principal;Settings=$Settings}}
function Start-ScheduledTask {param($TaskName) $global:started=$TaskName}
& (Join-Path $target 'Install-EF-Autostart.ps1') -TargetDirectory $target
if($registration.Name -ne 'EnergyOps-EF-AutoFill' -or $registration.Principal.LogonType -ne 'Interactive' -or $registration.Settings.MultipleInstances -ne 'IgnoreNew' -or $started -ne 'EnergyOps-EF-AutoFill' -or $registration.Action.Argument -notmatch '-WindowStyle Hidden'){throw 'Autostart contract mismatch'}
foreach($p in $hashes.Keys){if((Get-FileHash -LiteralPath $p).Hash -ne $hashes[$p]){throw "Protected state changed: $p"}}
Write-Host 'PASS: reinstall preserves credentials/config/attempts; login trigger, hidden runner, single instance, immediate start. Scheduler itself mocked.'
