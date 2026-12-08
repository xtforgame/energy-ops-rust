param([string]$TargetDirectory)
$ErrorActionPreference='Stop'
if(!$TargetDirectory){
 $candidates=@(Get-ChildItem -LiteralPath "$env:USERPROFILE\Desktop" -Filter 'Collect-And-Import.ps1' -File -Recurse -ErrorAction SilentlyContinue|Where-Object {$_.FullName -notmatch '\\(backup[^\\]*|node_modules)\\'})
 if($candidates.Count -ne 1){throw 'Cannot identify one existing mail intake tool. Use -TargetDirectory with its original folder.'}
 $TargetDirectory=$candidates[0].DirectoryName
}
if(!(Test-Path -LiteralPath (Join-Path $TargetDirectory 'Collect-And-Import.ps1'))){throw 'Existing intake entry missing; no changes made.'}
$backup=Join-Path $TargetDirectory ('backup-before-preview-'+(Get-Date -Format 'yyyyMMdd-HHmmss'))
New-Item -ItemType Directory -Path $backup|Out-Null
foreach($name in @('ingest-folder.mjs','form-fields.generated.mjs','process-lock.mjs')){
 $old=Join-Path $TargetDirectory $name
 if(Test-Path -LiteralPath $old){Copy-Item -LiteralPath $old -Destination $backup}
 Copy-Item -LiteralPath (Join-Path $PSScriptRoot ('mail-intake\'+$name)) -Destination $old -Force
}
Write-Host "Intake preview updated. Original entry, credentials and dedup state retained. Backup: $backup"
