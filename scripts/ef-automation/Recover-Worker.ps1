$ErrorActionPreference='Stop'
$config=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'worker-config.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$state=Join-Path $PSScriptRoot $config.stateDir
$lock=Join-Path $state 'worker.lock'
if(Test-Path -LiteralPath $lock){
 $workerPid=[int](Get-Content -LiteralPath $lock -Raw)
 if(Get-Process -Id $workerPid -ErrorAction SilentlyContinue){throw '該程序仍存在，請先關閉舊工具，避免重複執行。'}
 Remove-Item -LiteralPath $lock
}
Write-Host '已解除停止程序的鎖定。執行紀錄保留；中斷任務不會自動重填。請重新啟動 Start-Worker.cmd。'
