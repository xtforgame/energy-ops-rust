param([string]$TargetDirectory=(Join-Path $env:USERPROFILE 'Desktop\EnergyOps_PlatformIntake_20261202_Private'))
$ErrorActionPreference='Stop'
$target=[IO.Path]::GetFullPath($TargetDirectory)
if($target -eq $PSScriptRoot){throw '請指定原本上傳工具，不可指定更新包自身。'}
if(!(Test-Path -LiteralPath (Join-Path $target 'Collect-And-Import.ps1'))){throw '找不到原上傳工具；未建立新工具或變更資料。'}
$names=@('ingest-folder.mjs','share-archive.mjs','pdf-station-label.generated.mjs','form-fields.generated.mjs','Set-Archive.ps1','archive-config.example.json','SHARE-ARCHIVE.md')
$manifest=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'checksums.json') -Raw -Encoding UTF8|ConvertFrom-Json
foreach($name in $names){
    $source=Join-Path $PSScriptRoot $name
    $entry=@($manifest|Where-Object {$_.path -eq $name})
    if($entry.Count -ne 1 -or !(Test-Path -LiteralPath $source)){throw "Missing update file/checksum: $name"}
    if((Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash -ne $entry[0].sha256){throw "Checksum failed: $name"}
}
$backup=Join-Path $target ('backup-before-archive-'+(Get-Date -Format 'yyyyMMdd-HHmmss'))
New-Item -ItemType Directory -Path $backup|Out-Null
foreach($name in $names){
    $dest=Join-Path $target $name
    if(Test-Path -LiteralPath $dest){Copy-Item -LiteralPath $dest -Destination $backup}
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot $name) -Destination $dest -Force
}
$config=Join-Path $target 'archive-config.json'
if(!(Test-Path -LiteralPath $config)){Copy-Item -LiteralPath (Join-Path $target 'archive-config.example.json') -Destination $config}
Write-Host "UPDATED: $target"
Write-Host "BACKUP: $backup"
Write-Host '原帳密、上傳與歸檔狀態保留；新設定預設停用。設定公槽後沿用原 Start.cmd。沒有啟動收信、審核或 EF。'
