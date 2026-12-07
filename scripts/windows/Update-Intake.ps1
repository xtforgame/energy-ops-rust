param([string]$TargetDirectory=(Join-Path $env:USERPROFILE 'Desktop\EnergyOps_PlatformIntake_20261202_Private'))
$ErrorActionPreference='Stop'
if(!(Test-Path -LiteralPath (Join-Path $TargetDirectory 'Collect-And-Import.ps1'))){throw 'Existing intake entry missing; use -TargetDirectory. No changes made.'}
$names=@('Collect-And-Import.ps1','ingest-folder.mjs','form-fields.generated.mjs','platform-archive.mjs','share-archive.mjs','SHARE-ARCHIVE.md')
$manifest=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'checksums.json') -Raw -Encoding UTF8|ConvertFrom-Json
foreach($name in $names){
 $file=Join-Path $PSScriptRoot ('mail-intake\'+$name)
 $entry=@($manifest|Where-Object {$_.path -eq ('mail-intake/'+$name)})
 if($entry.Count -ne 1 -or !(Test-Path -LiteralPath $file) -or (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $entry[0].sha256){throw "Missing or invalid file: $name"}
}
$backup=Join-Path $TargetDirectory ('backup-before-platform-archive-'+(Get-Date -Format 'yyyyMMdd-HHmmss-fff'))
New-Item -ItemType Directory -Path $backup|Out-Null
foreach($name in $names){
 $dest=Join-Path $TargetDirectory $name
 if(Test-Path -LiteralPath $dest){Copy-Item -LiteralPath $dest -Destination $backup}
 Copy-Item -LiteralPath (Join-Path $PSScriptRoot ('mail-intake\'+$name)) -Destination $dest -Force
}
Write-Host "Intake and platform archive updated. Credentials and dedup records retained. Backup: $backup"
Write-Host 'Configure archive in the platform. Existing local archive-config.json is retained but no longer enables archiving.'
