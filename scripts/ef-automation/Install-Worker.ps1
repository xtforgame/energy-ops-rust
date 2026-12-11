param([string]$TargetDirectory=(Join-Path $env:USERPROFILE 'Desktop\EnergyOps_EF_Preflight_20261202'),[switch]$CheckOnly)
$ErrorActionPreference='Stop'
$target=[IO.Path]::GetFullPath($TargetDirectory)
if(!(Test-Path -LiteralPath (Join-Path $target 'Start-EF.ps1'))){throw '找不到原本 Start-EF.ps1。請用 -TargetDirectory 指定原工具資料夾；不建立第二套工具。'}
if($target -eq $PSScriptRoot){throw '請指定原工具資料夾，不可指定更新包自身。'}
$configPath=Join-Path $target 'worker-config.json'
if(!(Test-Path -LiteralPath $configPath)){throw 'worker-config.json missing; automatic mode not configured.'}
$names=@('submit-form.mjs','invoice-merge.generated.mjs','operator-handoff.mjs','worker-lock.mjs','Install-EF-Autostart.ps1','Run-EF-Background.ps1','task-worker.mjs','session.mjs','unified-demo.mjs','csv-fields.mjs','form-completion.mjs','ef-live-completion.mjs','rental-csv.generated.mjs','rent-calculation-document.mjs','Start-Worker.ps1','Start-Worker.cmd','Recover-Worker.ps1','Start-EF.ps1','Start-EF.cmd')
foreach($name in $names){if(!(Test-Path -LiteralPath (Join-Path $PSScriptRoot $name))){throw "Missing update file: $name"}}
$config=Get-Content -LiteralPath $configPath -Raw -Encoding UTF8 | ConvertFrom-Json
if($null -eq $config -or $config -isnot [pscustomobject]){throw 'Invalid worker configuration; no files changed.'}
$active=Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object {$_.CommandLine -and $_.CommandLine.IndexOf($target,[StringComparison]::OrdinalIgnoreCase) -ge 0 -and $_.CommandLine -match 'task-worker\.mjs'}
if($active){throw 'Stop the EF worker before update; no files changed.'}
if($CheckOnly){Write-Host 'EF WORKER PRECHECK PASSED';return}
$backup=Join-Path $target ('backup-before-auto-tasks-'+(Get-Date -Format 'yyyyMMdd-HHmmss-fff')+'-'+[guid]::NewGuid().ToString('N').Substring(0,6))
New-Item -ItemType Directory -Path $backup|Out-Null
$allNames=@($names)+@('worker-config.json')
$existed=@{}
foreach($name in $allNames){$old=Join-Path $target $name;$existed[$name]=Test-Path -LiteralPath $old;if($existed[$name]){Copy-Item -LiteralPath $old -Destination (Join-Path $backup $name)}}
try {
foreach($name in $names){
 $dest=Join-Path $target $name
 Copy-Item -LiteralPath (Join-Path $PSScriptRoot $name) -Destination $dest -Force
}
$config | Add-Member -NotePropertyName autoSubmit -NotePropertyValue $true -Force
[IO.File]::WriteAllText($configPath,($config | ConvertTo-Json -Depth 50),[Text.UTF8Encoding]::new($false))
} catch {
 $failure=$_
 foreach($name in $allNames){$dest=Join-Path $target $name;if($existed[$name]){Copy-Item -LiteralPath (Join-Path $backup $name) -Destination $dest -Force}else{if(Test-Path -LiteralPath $dest){Remove-Item -LiteralPath $dest -Force}}}
 throw $failure
}
Write-Host "Worker installed: $target"
Write-Host "Backup: $backup"
Write-Host '登入、設定、worker-state 全部保留。平台 verify 通過後，開原本 Start-EF，按 Enter 或 3。已啟用核對後自動送出模式；送出成功後關閉該張並接續下一張。'
