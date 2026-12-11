param([string]$TargetDirectory=(Join-Path $env:USERPROFILE 'Desktop\EnergyOps_EF_Preflight_20261202'))
$ErrorActionPreference='Stop'
$target=[IO.Path]::GetFullPath($TargetDirectory)
if(!(Test-Path -LiteralPath (Join-Path $target 'Start-EF.ps1'))){throw '找不到原本 Start-EF.ps1。請用 -TargetDirectory 指定原工具資料夾；不建立第二套工具。'}
if($target -eq $PSScriptRoot){throw '請指定原工具資料夾，不可指定更新包自身。'}
$configPath=Join-Path $target 'worker-config.json'
if(!(Test-Path -LiteralPath $configPath)){throw 'worker-config.json missing; automatic mode not configured.'}
$backup=Join-Path $target ('backup-before-auto-tasks-'+(Get-Date -Format 'yyyyMMdd-HHmmss'))
New-Item -ItemType Directory -Path $backup|Out-Null
$names=@('submit-form.mjs','invoice-merge.generated.mjs','operator-handoff.mjs','worker-lock.mjs','Install-EF-Autostart.ps1','Run-EF-Background.ps1','task-worker.mjs','session.mjs','unified-demo.mjs','csv-fields.mjs','form-completion.mjs','ef-live-completion.mjs','rental-csv.generated.mjs','rent-calculation-document.mjs','Start-Worker.ps1','Start-Worker.cmd','Recover-Worker.ps1','Start-EF.ps1','Start-EF.cmd')
foreach($name in $names){if(!(Test-Path -LiteralPath (Join-Path $PSScriptRoot $name))){throw "Missing update file: $name"}}
foreach($name in $names){
 $dest=Join-Path $target $name
 if(Test-Path -LiteralPath $dest){Copy-Item -LiteralPath $dest -Destination (Join-Path $backup $name)}
 Copy-Item -LiteralPath (Join-Path $PSScriptRoot $name) -Destination $dest -Force
}
Copy-Item -LiteralPath $configPath -Destination (Join-Path $backup 'worker-config.json')
$config=Get-Content -LiteralPath $configPath -Raw -Encoding UTF8 | ConvertFrom-Json
$config | Add-Member -NotePropertyName autoSubmit -NotePropertyValue $true -Force
[IO.File]::WriteAllText($configPath,($config | ConvertTo-Json -Depth 50),[Text.UTF8Encoding]::new($false))
Write-Host "Worker installed: $target"
Write-Host "Backup: $backup"
Write-Host '登入、設定、worker-state 全部保留。平台 verify 通過後，開原本 Start-EF，按 Enter 或 3。已啟用核對後自動送出模式；送出成功後關閉該張並接續下一張。'
