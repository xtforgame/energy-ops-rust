param([int]$Org=1,[string]$InstallDir='C:\EnergyOps\Package',[string]$Distro='EnergyOps',[string]$BaseUrl='http://127.0.0.1:11950',[string]$RuntimeDirectory=(Join-Path $env:USERPROFILE 'Desktop\EnergyOps_EF_Collector_20261201'))
$ErrorActionPreference='Stop'
$node=Join-Path $RuntimeDirectory 'runtime\node.exe'
& $node (Join-Path $PSScriptRoot 'data-import\import-source-evidence.mjs') --base $BaseUrl --org $Org --env-file (Join-Path $InstallDir '.env') --manifest (Join-Path $PSScriptRoot 'data-import\originals\manifest.json') --out (Join-Path $PSScriptRoot 'reports\original-evidence.json')
if($LASTEXITCODE -ne 0){throw 'Original evidence needs attention; see reports/original-evidence.json. No automatic bill approval or EF submission.'}
$sql=Join-Path $PSScriptRoot 'data-import\muguang-original-repair.sql'
$linux=(& wsl.exe -d $Distro -u root --exec wslpath -a $sql).Trim()
if($LASTEXITCODE -ne 0){throw 'Source path conversion failed'}
$tmp='/tmp/energy-source-repair-'+[guid]::NewGuid().ToString('N')+'.sql'
& wsl.exe -d $Distro -u root --exec docker cp $linux ('energy-ops-offline-postgres-1:'+$tmp)
if($LASTEXITCODE -ne 0){throw 'Source repair copy failed'}
& wsl.exe -d $Distro -u root --exec docker exec energy-ops-offline-postgres-1 psql -U energy -d energy_ops -v ON_ERROR_STOP=1 -v "org=$Org" -v apply=true -f $tmp
if($LASTEXITCODE -ne 0){throw 'Source repair failed'}
Write-Host 'Original evidence imported and downloaded for checksum verification. Existing attachments retained.'
