$ErrorActionPreference = 'Stop'
$taskName = 'EnergyOps-Platform-KeepAlive'
$startupDir = 'C:\EnergyOps\Startup'
if (!(Test-Path -LiteralPath 'C:\EnergyOps\Package\compose.yaml')) { throw 'Existing compose.yaml not found.' }
$existing = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
if ($existing -and $existing.State -eq 'Running') { Write-Host 'Existing platform keepalive is running; retained without interruption.'; return }
New-Item -ItemType Directory -Force -Path $startupDir | Out-Null
if (Test-Path -LiteralPath "$startupDir\platform-start.sh") {
    $backupDir = Join-Path $startupDir ('backup-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
    New-Item -ItemType Directory -Path $backupDir | Out-Null
    Get-ChildItem -LiteralPath $startupDir -File | Copy-Item -Destination $backupDir
    if ($existing) { Export-ScheduledTask -TaskName $taskName | Set-Content -LiteralPath "$backupDir\task.xml" -Encoding UTF8 }
}
$linuxScript = @'
#!/bin/sh
set -eu
echo "$(date -Iseconds) Starting EnergyOps"
n=0
until docker info >/dev/null 2>&1; do
  n=$((n+1))
  if [ "$n" -ge 60 ]; then echo 'Docker not ready after 120 seconds'; exit 1; fi
  sleep 2
done
docker compose --env-file /mnt/c/EnergyOps/Package/.env -f /mnt/c/EnergyOps/Package/compose.yaml up -d --pull never --wait --wait-timeout 180
echo "$(date -Iseconds) PLATFORM_READY; WSL keeper active"
exec sleep infinity
'@
[IO.File]::WriteAllText("$startupDir\platform-start.sh", ($linuxScript -replace "`r`n","`n"), [Text.UTF8Encoding]::new($false))
$runner = @'
$ErrorActionPreference = 'Continue'
$log = Join-Path $PSScriptRoot ('startup-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.log')
& "$env:SystemRoot\System32\wsl.exe" -d EnergyOps -u root --exec sh /mnt/c/EnergyOps/Startup/platform-start.sh 2>&1 | Out-File -LiteralPath $log -Encoding UTF8
exit $LASTEXITCODE
'@
[IO.File]::WriteAllText("$startupDir\Run-Platform.ps1", $runner, [Text.UTF8Encoding]::new($true))
$user = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$action = New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -Argument '-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "C:\EnergyOps\Startup\Run-Platform.ps1"'
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description 'Keep EnergyOps WSL and existing platform running after Windows user logon. Does not run mail or EF workers.' -Force | Out-Null
Start-ScheduledTask -TaskName $taskName
Write-Host 'INSTALLED. Logs: C:\EnergyOps\Startup\startup-*.log'
Write-Host 'Starts after this Windows user logs in; does not start before logon.'
Write-Host 'Keep the temporary WSL window open until PLATFORM_READY appears in the new log.'
