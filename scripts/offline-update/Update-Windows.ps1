param(
 [ValidateSet('check','orgs','backup','update','verify','rollback','master-plan','master-apply','core-plan','core-apply','rules-plan','rules-apply','rules-recheck')][string]$Action='check',
 [string]$InstallDirectory='C:\EnergyOps\Package',
 [string]$Distribution='EnergyOps',
 [int]$Org=0,
 [string]$AdminEnvFile='',
 [string]$BackupDirectory=''
)
$ErrorActionPreference='Stop'
if($Distribution -notmatch '^[A-Za-z0-9_.-]+$'){throw 'Invalid WSL distribution'}
if($Action -match '^(master|core|rules)-' -and $Org -lt 1){throw 'Specify the real organization with -Org.'}
function Convert-WslPath([string]$Path) {
 $result=(& wsl.exe -d $Distribution -u root --exec wslpath -a $Path.Replace('\','/') | Out-String).Trim()
 if($LASTEXITCODE -ne 0 -or !$result){throw "Cannot resolve path: $Path"}
 return $result
}
$target=Convert-WslPath $InstallDirectory
$release=Convert-WslPath $PSScriptRoot
$adminPath='-'; if($AdminEnvFile){$adminPath=Convert-WslPath (Resolve-Path -LiteralPath $AdminEnvFile).Path}
$restorePath='-'; if($BackupDirectory){$restorePath=Convert-WslPath $BackupDirectory}
if($Action -eq 'rollback' -and $restorePath -eq '-'){throw 'Specify -BackupDirectory. Rollback saves current state before restoring the selected backup.'}
& wsl.exe -d $Distribution -u root --cd $release --exec bash ./manage-update.sh $Action $target "$Org" "$adminPath" "$restorePath"
if($LASTEXITCODE -ne 0){throw 'Stopped. Preserve reports and backups. Do not reinstall or delete volumes.'}

