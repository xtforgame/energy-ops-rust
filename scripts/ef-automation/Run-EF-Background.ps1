$ErrorActionPreference='Stop'
$logs=Join-Path $PSScriptRoot 'worker-logs'
New-Item -ItemType Directory -Force -Path $logs|Out-Null
$log=Join-Path $logs ('worker-'+(Get-Date -Format 'yyyyMMdd-HHmmss')+'.log')
try {
 & (Join-Path $PSScriptRoot 'Start-Worker.ps1') -Unattended *> $log
 if($LASTEXITCODE -ne 0){exit $LASTEXITCODE}
}catch{
 $_|Out-String|Add-Content -LiteralPath $log -Encoding UTF8
 exit 1
}
