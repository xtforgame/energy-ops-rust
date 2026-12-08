$ErrorActionPreference='Stop'
$source=Split-Path $PSScriptRoot -Parent
$target=Join-Path $env:TEMP ('ef-native-stderr-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $target|Out-Null
Copy-Item -LiteralPath (Join-Path $source 'Start-Worker.ps1') -Destination $target
$node=(Get-Command node.exe).Source
$collector=Join-Path $target 'collector';New-Item -ItemType Directory -Path (Join-Path $collector 'runtime')|Out-Null
Copy-Item -LiteralPath $node -Destination (Join-Path $collector 'runtime\node.exe')
@{collector=$collector}|ConvertTo-Json|Set-Content (Join-Path $target 'worker-config.json') -Encoding UTF8
$secret=ConvertTo-SecureString 'fixture-only' -AsPlainText -Force
foreach($kind in @('platform','payment','invoice')){[pscredential]::new('fixture',$secret)|Export-Clixml (Join-Path $target "ef-$kind.credential.xml")}
Set-Content (Join-Path $target 'task-worker.mjs') "console.error('temporary platform connection failure');setTimeout(()=>{console.log('RESUMED');},100);" -Encoding UTF8
$log=Join-Path $target 'result.log'
$command="& '$target\Start-Worker.ps1' -Unattended *> '$log'"
& powershell.exe -NoProfile -ExecutionPolicy Bypass -Command $command
if($LASTEXITCODE -ne 0 -or (Get-Content $log -Raw) -notmatch 'RESUMED'){throw 'FAIL: harmless native stderr killed the worker before recovery'}
Write-Host 'PASS: transient worker diagnostics do not terminate Windows PowerShell runner.'
