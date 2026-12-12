param([string]$TargetDirectory=$PSScriptRoot,[switch]$NoStart,[switch]$CheckOnly)
$ErrorActionPreference='Stop'
$target=[IO.Path]::GetFullPath($TargetDirectory)
foreach($name in @('Start-EF.ps1','worker-config.json','ef-platform.credential.xml','ef-payment.credential.xml','ef-invoice.credential.xml')){
 if(!(Test-Path -LiteralPath (Join-Path $target $name))){throw "EF background setup requires existing file: $name. Existing credentials are not replaced."}
}
$config=Get-Content -LiteralPath (Join-Path $target 'worker-config.json') -Raw -Encoding UTF8|ConvertFrom-Json
if(!(Test-Path -LiteralPath (Join-Path $config.collector 'runtime\node.exe'))){throw 'Existing EF runtime missing.'}
foreach($kind in @('platform','payment','invoice')){
 $credential=Import-Clixml -LiteralPath (Join-Path $target "ef-$kind.credential.xml")
 if(!$credential.UserName -or !$credential.GetNetworkCredential().Password){throw "Existing $kind credential cannot be read by this Windows user."}
 $credential=$null
}
if($CheckOnly){Write-Host 'EF existing credentials and runtime verified.';return}
foreach($name in @('Start-Worker.ps1','Run-EF-Background.ps1')){if(!(Test-Path -LiteralPath (Join-Path $target $name))){throw "Missing installed file: $name"}}
$user=[Security.Principal.WindowsIdentity]::GetCurrent().Name
$action=New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -Argument ('-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "'+(Join-Path $target 'Run-EF-Background.ps1')+'"')
$trigger=New-ScheduledTaskTrigger -AtLogOn -User $user
$principal=New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
$settings=New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1)
Register-ScheduledTask -TaskName 'EnergyOps-EF-AutoFill' -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description 'Poll confirmed platform applications; fill visible EF form and attachments; submit approved tasks only when autoSubmit is enabled.' -Force|Out-Null
if(!$NoStart){Start-ScheduledTask -TaskName 'EnergyOps-EF-AutoFill'}
if($config.autoSubmit -eq $true){Write-Host 'EF automatic submission enabled for approved, complete applications. Supervisor review follows in EF.'}else{Write-Host 'EF automatic submission disabled.'}
