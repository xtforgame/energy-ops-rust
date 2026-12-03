$ErrorActionPreference='Stop'
$collector=Join-Path $env:USERPROFILE 'Desktop\EnergyOps_EF_Collector_20261201'
$answer=Read-Host "EF執行環境目錄，Enter使用 $collector"
if($answer.Trim()){$collector=$answer.Trim().Trim('"')}
$node=Join-Path $collector 'runtime\node.exe'
if(!(Test-Path -LiteralPath $node)){throw '找不到runtime/node.exe'}
$mode=Read-Host 'Enter/3 自動取平台已審核任務；1 付款CSV檢查；2 開票CSV檢查（不儲存、不送出）'
if(!$mode.Trim() -or $mode -eq '3'){
 & (Join-Path $PSScriptRoot 'Start-Worker.ps1')
 return
}
if($mode -notin @('1','2')){throw '請選1或2'}
$type=if($mode -eq '1'){'payment'}else{'invoice'}
$credential=Import-Clixml -LiteralPath (Join-Path $PSScriptRoot ('ef-'+$type+'.credential.xml'))
$prefix=if($type -eq 'payment'){'EF_PAYMENT'}else{'EF_INVOICE'}
$userKey=$prefix+'_USER';$passwordKey=$prefix+'_PASSWORD'
$oldUser=[Environment]::GetEnvironmentVariable($userKey,'Process')
$oldPassword=[Environment]::GetEnvironmentVariable($passwordKey,'Process')
try{
 [Environment]::SetEnvironmentVariable($userKey,$credential.UserName,'Process')
 [Environment]::SetEnvironmentVariable($passwordKey,$credential.GetNetworkCredential().Password,'Process')
 $csvPath=(Read-Host '請貼上平台下載的CSV完整路徑').Trim().Trim('"')
 if(!(Test-Path -LiteralPath $csvPath -PathType Leaf)){throw '找不到CSV檔案'}
 & $node (Join-Path $PSScriptRoot 'unified-demo.mjs') $type $collector $csvPath
}finally{
 [Environment]::SetEnvironmentVariable($userKey,$oldUser,'Process')
 [Environment]::SetEnvironmentVariable($passwordKey,$oldPassword,'Process')
 $credential=$null
}
