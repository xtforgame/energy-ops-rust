param(
 [string]$InstallDir='C:\EnergyOps\Package',
 [string]$RuntimeDirectory=(Join-Path $env:USERPROFILE 'Desktop\EnergyOps_EF_Collector_20261201'),
 [int]$Org=1,
 [string]$BaseUrl='http://127.0.0.1:11950',
 [switch]$PlanOnly
)
$ErrorActionPreference='Stop'
$node=Join-Path $RuntimeDirectory 'runtime\node.exe'
$envFile=Join-Path $InstallDir '.env'
if(!(Test-Path -LiteralPath $node)){throw "Existing Node runtime missing: $node"}
if(!(Test-Path -LiteralPath $envFile)){throw 'Existing platform .env missing; no credentials changed.'}
$report=Join-Path $PSScriptRoot 'reports\rent-rules-plan.json'
$script=Join-Path $PSScriptRoot 'data-import\import-rent-package.mjs'
$pack=Join-Path $PSScriptRoot 'data-import\rent-corrections.json'
& $node $script --base $BaseUrl --org $Org --env-file $envFile --package $pack --out $report
if($LASTEXITCODE -ne 0){throw 'Rental import preview failed. Nothing applied.'}
$plan=Get-Content -LiteralPath $report -Raw -Encoding UTF8 | ConvertFrom-Json
if($plan.errors.Count -gt 0){throw 'Rental rule conflicts found. Inspect reports/rent-rules-plan.json; no rules applied.'}
if($PlanOnly){Write-Host "Preview only: $report";return}
& $node $script --base $BaseUrl --org $Org --env-file $envFile --apply-plan $report --out (Join-Path $PSScriptRoot 'reports\rent-rules-applied.json')
if($LASTEXITCODE -ne 0){throw 'Rental import interrupted. Report retained; rerun safely after checking.'}
& $node $script --base $BaseUrl --org $Org --env-file $envFile --package $pack --out (Join-Path $PSScriptRoot 'reports\rent-rules-recheck.json')
if($LASTEXITCODE -ne 0){throw 'Rental import readback failed.'}
$sql=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'data-import\rent-contract-codes.sql') -Raw -Encoding UTF8
$codeReport=$sql | & wsl.exe -d EnergyOps -u root --exec docker exec -i energy-ops-offline-postgres-1 psql -U energy -d energy_ops -v "org=$Org" 2>&1
if($LASTEXITCODE -ne 0){throw "Contract classification reconciliation failed: $codeReport"}
$codeReport | Out-File -LiteralPath (Join-Path $PSScriptRoot 'reports\rent-contract-codes.txt') -Encoding UTF8
Write-Host 'Rental rules reconciled. Existing attachments and unrelated edits retained. No EF application submitted.'
