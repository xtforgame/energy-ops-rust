param(
 [string]$IntakeDirectory=(Join-Path $env:USERPROFILE 'Desktop\EnergyOps_PlatformIntake_20261202_Private'),
 [string]$CollectorDirectory=(Join-Path $env:USERPROFILE 'Desktop\EnergyOps_OutlookWeb_20261106')
)
$ErrorActionPreference='Stop'
$target=[IO.Path]::GetFullPath($IntakeDirectory);$collector=[IO.Path]::GetFullPath($CollectorDirectory)
foreach($file in @((Join-Path $target 'Collect-And-Import.ps1'),(Join-Path $target 'Credentials.ps1'),(Join-Path $collector 'cli.mjs'),(Join-Path $collector 'config.json'),(Join-Path $collector 'runtime\node.exe'))){if(!(Test-Path -LiteralPath $file)){throw "找不到原工具：$file。未更動資料。"}}
$active=Get-CimInstance Win32_Process -Filter "Name='node.exe'"|Where-Object {$_.CommandLine -and (($_.CommandLine.IndexOf($collector,[StringComparison]::OrdinalIgnoreCase) -ge 0 -and $_.CommandLine -match 'cli\.mjs') -or ($_.CommandLine.IndexOf($target,[StringComparison]::OrdinalIgnoreCase) -ge 0 -and $_.CommandLine -match '(pipeline|ingest-folder)\.mjs'))}
if($active){throw '請先在原收信與上傳視窗按 Ctrl+C 停止，再重跑此更新。不會強制關閉瀏覽器。'}
$names=@('Start.ps1','Start.cmd','Collect-And-Import.ps1','pipeline.mjs','process-lock.mjs','ingest-folder.mjs','form-fields.generated.mjs','platform-archive.mjs','share-archive.mjs','pdf-station-label.generated.mjs')
$manifest=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'checksums.json') -Raw -Encoding UTF8|ConvertFrom-Json
foreach($name in $names){$file=Join-Path $PSScriptRoot $name;$entry=@($manifest|Where-Object {$_.path -eq $name});if($entry.Count -ne 1 -or !(Test-Path -LiteralPath $file) -or (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $entry[0].sha256){throw "更新檔案不完整：$name"}}
$configPath=Join-Path $target 'pipeline-config.json'
if(Test-Path -LiteralPath $configPath){$config=Get-Content -LiteralPath $configPath -Raw -Encoding UTF8|ConvertFrom-Json;if([IO.Path]::GetFullPath($config.collectorDirectory) -ne $collector){throw '既有整合設定指向其他收信工具，請確認指定目錄；未覆寫。'}}
else{
 $url='http://127.0.0.1:11950';$org=1
 $private=Join-Path $target 'platform.private.json'
 if(Test-Path -LiteralPath $private){$settings=Get-Content -LiteralPath $private -Raw -Encoding UTF8|ConvertFrom-Json;$url=$settings.baseUrl;$org=[int]$settings.orgId;$settings=$null}
 $config=@{collectorDirectory=$collector;baseUrl=$url;orgId=$org;stateDirectory='C:\EnergyOps\PlatformIntake'}
}
$task=Get-ScheduledTask -TaskName 'EnergyOps-OutlookWeb' -ErrorAction SilentlyContinue
if($task){
 if(!(Test-Path -LiteralPath (Join-Path $target 'platform.private.json'))){throw '原排程需要平台私人登入設定才能在背景上傳；請先完成原上傳工具登入設定。未修改。'}
 $owned=@($task.Actions|Where-Object {($_.Arguments -and $_.Arguments.IndexOf($collector,[StringComparison]::OrdinalIgnoreCase) -ge 0) -or ($_.Arguments -and $_.Arguments.IndexOf($target,[StringComparison]::OrdinalIgnoreCase) -ge 0)})
 if(!$owned.Count){throw '同名收信排程指向其他工具，未修改。'}
 if($task.State -eq 'Running'){throw '請先停止原 EnergyOps-OutlookWeb 排程再更新。'}
}
$backup=Join-Path $target ('backup-before-unified-'+(Get-Date -Format 'yyyyMMdd-HHmmss-fff')+'-'+[guid]::NewGuid().ToString('N').Substring(0,6))
New-Item -ItemType Directory -Path (Join-Path $backup 'intake'),(Join-Path $backup 'collector')|Out-Null
foreach($name in $names){$file=Join-Path $target $name;if(Test-Path -LiteralPath $file){Copy-Item -LiteralPath $file -Destination (Join-Path $backup 'intake')}}
foreach($name in @('Start.bat','Start.cmd','Start-Integrated.ps1')){$file=Join-Path $collector $name;if(Test-Path -LiteralPath $file){Copy-Item -LiteralPath $file -Destination (Join-Path $backup 'collector')}}
if($task){Export-ScheduledTask -TaskName $task.TaskName|Set-Content -LiteralPath (Join-Path $backup 'old-task.xml') -Encoding UTF8}
foreach($name in $names){Copy-Item -LiteralPath (Join-Path $PSScriptRoot $name) -Destination (Join-Path $target $name) -Force}
if(!(Test-Path -LiteralPath $configPath)){$config|ConvertTo-Json|Set-Content -LiteralPath $configPath -Encoding UTF8}
$bridge="& '"+(Join-Path $target 'Start.ps1').Replace("'","''")+"'"
[IO.File]::WriteAllText((Join-Path $collector 'Start-Integrated.ps1'),$bridge,[Text.UTF8Encoding]::new($true))
$entry="@echo off`r`nchcp 65001 >nul`r`npowershell.exe -NoProfile -ExecutionPolicy Bypass -File `"%~dp0Start-Integrated.ps1`"`r`npause`r`n"
foreach($name in @('Start.bat','Start.cmd')){[IO.File]::WriteAllText((Join-Path $collector $name),$entry,[Text.Encoding]::ASCII)}
if($task){
 $action=New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -Argument ('-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "'+(Join-Path $target 'Start.ps1')+'" -Watch')
 Set-ScheduledTask -TaskName $task.TaskName -Action $action|Out-Null
}
Write-Host "整合完成。仍開原 OutlookWeb 的 Start.bat／Start.cmd，按 Enter 即收信並上傳。"
Write-Host "備份：$backup"
Write-Host '登入、設定、附件與去重紀錄保留；平台不需重新安裝。尚未啟動收信，不會自動審核或送 EF。'
