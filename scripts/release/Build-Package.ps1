param([Parameter(Mandatory=$true)][string]$Binary,[Parameter(Mandatory=$true)][string]$Destination)
$ErrorActionPreference='Stop'
$repo=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
if(Test-Path -LiteralPath $Destination){throw 'Destination already exists; choose a new output folder.'}
if(!(Test-Path -LiteralPath $Binary) -or !(Test-Path (Join-Path $repo 'web\dist\index.html'))){throw 'Build backend and frontend first.'}
$target=[IO.Path]::GetFullPath($Destination)
New-Item -ItemType Directory -Path $target|Out-Null
Copy-Item -LiteralPath $Binary -Destination (Join-Path $target 'energy-ops')
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'Dockerfile'),(Join-Path $PSScriptRoot 'Update-Windows.ps1') -Destination $target
Copy-Item -LiteralPath (Join-Path $repo 'web\dist') -Destination (Join-Path $target 'web') -Recurse
$worker=Join-Path $target 'ef-worker';New-Item -ItemType Directory -Path $worker|Out-Null
$names=@('operator-handoff.mjs','worker-lock.mjs','Install-EF-Autostart.ps1','Run-EF-Background.ps1','task-worker.mjs','session.mjs','unified-demo.mjs','csv-fields.mjs','form-completion.mjs','ef-live-completion.mjs','rental-csv.generated.mjs','rent-calculation-document.mjs','Start-Worker.ps1','Start-Worker.cmd','Recover-Worker.ps1','Start-EF.ps1','Start-EF.cmd','Install-Worker.ps1')
foreach($name in $names){Copy-Item -LiteralPath (Join-Path $repo ('scripts\ef-automation\'+$name)) -Destination (Join-Path $worker $name)}
$intake=Join-Path $target 'mail-intake';New-Item -ItemType Directory -Path $intake|Out-Null
foreach($name in @('ingest-folder.mjs','form-fields.generated.mjs','process-lock.mjs')){Copy-Item -LiteralPath (Join-Path $repo ('scripts\mail-intake\'+$name)) -Destination (Join-Path $intake $name)}
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'Update-Intake.ps1') -Destination $target
Copy-Item -LiteralPath (Join-Path $repo 'docs\2026-12-04-交付部署與驗證.md') -Destination (Join-Path $target '部署與驗證說明.md')
Copy-Item -LiteralPath (Join-Path $repo 'docs\2026-12-04-本地交付驗證結果.md') -Destination (Join-Path $target '本地交付驗證結果.md')
# Windows PowerShell 5.1 reads UTF-8 without BOM as a legacy code page.
Get-ChildItem $target -Filter '*.ps1' -File -Recurse|ForEach-Object {[IO.File]::WriteAllText($_.FullName,[IO.File]::ReadAllText($_.FullName),[Text.UTF8Encoding]::new($true))}
$commit=(& git -C $repo rev-parse HEAD).Trim()
$version=@{sourceCommit=$commit;image='local/energy-ops:20261204-delivery';baseImage='local/energy-ops:20261202-r3-csv';builtAt=(Get-Date).ToUniversalTime().ToString('o');customerDeployed=$false;efSaved=$false;efSubmitted=$false}
[IO.File]::WriteAllText((Join-Path $target 'version.json'),($version|ConvertTo-Json),[Text.UTF8Encoding]::new($true))
$manifest=@(Get-ChildItem $target -File -Recurse|ForEach-Object {@{path=$_.FullName.Substring($target.Length+1).Replace('\','/');sha256=(Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLower()}})
[IO.File]::WriteAllText((Join-Path $target 'checksums.json'),($manifest|ConvertTo-Json -Depth 5),[Text.UTF8Encoding]::new($true))
Write-Host "Package ready: $target"
Write-Host 'No database, customer credentials, browser profile, or dedup state included.'
