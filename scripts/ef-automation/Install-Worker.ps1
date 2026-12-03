$ErrorActionPreference='Stop'
$candidates=@(Get-ChildItem -LiteralPath (Join-Path $env:USERPROFILE 'Desktop') -Filter 'Start-EF.ps1' -File -Recurse -ErrorAction SilentlyContinue | Where-Object {$_.FullName -notmatch '\\(backup[^\\]*|stage[^\\]*|node_modules|ef-worker)\\'} | Select-Object -ExpandProperty DirectoryName -Unique)
if($candidates.Count -ne 1){throw '找不到唯一的原EF工具。請將 ef-worker 內的檔案複製到原本 Start-EF.ps1 所在資料夾，保留所有 credential.xml 與紀錄，再開 Start-Worker.cmd。'}
$target=$candidates[0]
$backup=Join-Path $target ('backup-before-auto-tasks-'+(Get-Date -Format 'yyyyMMdd-HHmmss'))
New-Item -ItemType Directory -Path $backup|Out-Null
$names=@('task-worker.mjs','session.mjs','unified-demo.mjs','csv-fields.mjs','form-completion.mjs','ef-live-completion.mjs','rental-csv.generated.mjs','rent-calculation-document.mjs','Start-Worker.ps1','Start-Worker.cmd','Recover-Worker.ps1')
foreach($name in $names){
 $dest=Join-Path $target $name
 if(Test-Path -LiteralPath $dest){Copy-Item -LiteralPath $dest -Destination (Join-Path $backup $name)}
 Copy-Item -LiteralPath (Join-Path $PSScriptRoot $name) -Destination $dest -Force
}
Write-Host "Worker installed: $target"
Write-Host "Backup: $backup"
& (Join-Path $target 'Start-Worker.ps1')
