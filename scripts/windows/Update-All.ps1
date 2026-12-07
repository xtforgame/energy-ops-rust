param(
 [string]$IntakeDirectory=(Join-Path $env:USERPROFILE 'Desktop\EnergyOps_PlatformIntake_20261202_Private'),
 [string]$EfDirectory=(Join-Path $env:USERPROFILE 'Desktop\EnergyOps_EF_Preflight_20261202')
)
$ErrorActionPreference='Stop'
foreach($entry in @((Join-Path $IntakeDirectory 'Collect-And-Import.ps1'),(Join-Path $EfDirectory 'Start-EF.ps1'))){if(!(Test-Path -LiteralPath $entry)){throw "Existing tool missing: $entry. Specify its original directory."}}
$ps=Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
foreach($action in @('check','update','verify')){
 & $ps -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'Update-Windows.ps1') -Action $action
 if($LASTEXITCODE -ne 0){throw "Platform $action failed. Tools were not changed."}
}
& (Join-Path $PSScriptRoot 'Update-Intake.ps1') -TargetDirectory $IntakeDirectory
& (Join-Path $PSScriptRoot 'ef-worker\Install-Worker.ps1') -TargetDirectory $EfDirectory
& (Join-Path $PSScriptRoot 'Install-Platform-Autostart.ps1')
Write-Host 'ALL UPDATED. Configure archive in the platform; use the SAME intake and EF entries. No EF application saved or submitted.'
