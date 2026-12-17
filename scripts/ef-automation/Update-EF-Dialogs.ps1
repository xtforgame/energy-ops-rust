param([string]$TargetDirectory=(Join-Path $env:USERPROFILE 'Desktop\EnergyOps_EF_Preflight_20261202'),[string]$NodePath=(Join-Path $env:USERPROFILE 'Desktop\EnergyOps_EF_Collector_20261201\runtime\node.exe'),[switch]$CheckOnly)
$ErrorActionPreference='Stop'
$files=@('form-completion.mjs','ef-live-completion.mjs')
$manifest=Get-Content -LiteralPath "$PSScriptRoot\checksums.json" -Raw -Encoding UTF8 | ConvertFrom-Json
if(!(Test-Path -LiteralPath "$TargetDirectory\task-worker.mjs") -or !(Test-Path -LiteralPath "$TargetDirectory\worker-config.json")){throw 'Expected an existing finance R1 worker.'}
if(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object {$_.CommandLine -like '*task-worker.mjs*'}){throw 'EF is still running. No worker files changed.'}
foreach($f in $files){
 $src=Join-Path $PSScriptRoot "ef-worker\$f"
 $entry=@($manifest | Where-Object {$_.path -eq "ef-worker/$f"})
 if($entry.Count -ne 1 -or (Get-FileHash -LiteralPath $src).Hash -ne $entry[0].sha256 -or !(Test-Path -LiteralPath "$TargetDirectory\$f" -PathType Leaf)){throw "Invalid EF file: $f"}
 & $NodePath --check $src
 if($LASTEXITCODE -ne 0){throw "Syntax error: $f"}
}
if($CheckOnly){Write-Host 'EF R4 PRECHECK PASSED';return}
$backup=Join-Path $TargetDirectory ('backup-before-dialogs-'+(Get-Date -Format 'yyyyMMdd-HHmmss-fff'))
New-Item -ItemType Directory -Path $backup|Out-Null
foreach($f in $files){Copy-Item -LiteralPath "$TargetDirectory\$f" -Destination $backup}
try{
 foreach($f in $files){
  $src=Join-Path $PSScriptRoot "ef-worker\$f"
  Copy-Item -LiteralPath $src -Destination $TargetDirectory -Force
  if((Get-FileHash -LiteralPath "$TargetDirectory\$f").Hash -ne (Get-FileHash -LiteralPath $src).Hash){throw "Copy failed: $f"}
 }
}catch{
 foreach($f in $files){Copy-Item -LiteralPath "$backup\$f" -Destination $TargetDirectory -Force}
 throw
}
Write-Host "EF R4 VERIFIED. Backup $backup. No worker started."
