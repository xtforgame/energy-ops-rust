param([string]$IntakeDirectory=(Join-Path $env:USERPROFILE 'Desktop\EnergyOps_PlatformIntake_20261202_Private'),[switch]$CheckOnly)
$ErrorActionPreference='Stop'
$install=Join-Path $env:LOCALAPPDATA 'EnergyOps\PlatformArchive'
$source=Join-Path $PSScriptRoot 'mail-intake'
$conf=Get-Content (Join-Path $IntakeDirectory 'pipeline-config.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$base=([string]$conf.baseUrl).TrimEnd('/')
$org=[int]$conf.orgId
if($org -ne 1 -or $base -ne 'http://127.0.0.1:11950'){throw 'Expected R1 local platform, organization 1.'}
$node=Join-Path $conf.collectorDirectory 'runtime\node.exe'
if(!(Test-Path -LiteralPath $node)){throw 'Missing Node runtime.'}
if(!(Test-Path "$env:SystemRoot\Fonts\kaiu.ttf")){throw 'Missing Windows Traditional Chinese font kaiu.ttf. Install supplemental Chinese fonts before using PDF labels.'}
$svc=Join-Path $IntakeDirectory 'service-config.json'
if(!(Test-Path -LiteralPath $svc)){
 $svc=$null
 if(!(Test-Path (Join-Path $IntakeDirectory 'platform.private.json'))){throw 'Missing installed platform credential.'}
 . (Join-Path $IntakeDirectory 'Credentials.ps1')
 $credential=Get-IntakeCredential -Directory $IntakeDirectory -BaseUrl $base -OrgId $org
}
$taskName='EnergyOps-Platform-Archive'
if(Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue){throw 'Archive task exists. Do not start a second installer.'}
if($CheckOnly){Write-Host 'ARCHIVE PRECHECK PASSED';return}
New-Item -ItemType Directory -Path $install -Force | Out-Null
Copy-Item -LiteralPath $node -Destination "$install\node.exe" -Force
foreach($name in @('Run-ArchiveAgent.ps1','Import-SelectedFolder.ps1','ingest-folder.mjs','form-fields.generated.mjs','archive-agent.mjs','process-lock.mjs','platform-archive.mjs','share-archive.mjs','pdf-station-label.generated.mjs','service-client.mjs')){
 Copy-Item -LiteralPath (Join-Path $source $name) -Destination $install -Force
}
if(!$svc){$credential | Export-Clixml -LiteralPath "$install\platform.xml";$credential=$null}
@{baseUrl=$base;orgId=$org;serviceFile=$svc} | ConvertTo-Json | Set-Content -LiteralPath "$install\target.json" -Encoding UTF8
$user=[Security.Principal.WindowsIdentity]::GetCurrent().Name
$act=New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -WorkingDirectory $install -Argument ('-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "'+$install+'\Run-ArchiveAgent.ps1"')
$principal=New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
$settings=New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -StartWhenAvailable -RestartCount 10 -RestartInterval (New-TimeSpan -Minutes 1) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
$start=(Get-Date).ToUniversalTime().AddSeconds(-1)
Register-ScheduledTask -TaskName $taskName -Trigger (New-ScheduledTaskTrigger -AtLogOn -User $user) -Action $act -Principal $principal -Settings $settings | Out-Null
Start-ScheduledTask -TaskName $taskName
$health=Join-Path $install 'state\health.json'
foreach($n in 1..30){
 Start-Sleep -Seconds 2
 if((Test-Path $health) -and (Get-Item $health).LastWriteTimeUtc -gt $start){
  $h=Get-Content $health -Raw -Encoding UTF8|ConvertFrom-Json
  if($h.state -eq 'error'){throw "Archive agent reported $($h.reason). Check $health"}
  if($h.state -in @('running','disabled')){
   Write-Host "ARCHIVE AGENT $($h.state) | PID $($h.pid) | $health"
   $h.counts|Format-List|Out-Host
   return
  }
 }
}
throw "Archive task registered; check progress in $health before retrying."
