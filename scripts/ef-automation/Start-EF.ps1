$ErrorActionPreference='Stop'
$collector=Join-Path $env:USERPROFILE 'Desktop\EnergyOps_EF_Collector_20261201'
$answer=Read-Host "EF採集工具目錄，Enter 使用 $collector"
if($answer.Trim()){$collector=$answer.Trim().Trim('"')}
$node=Join-Path $collector 'runtime\node.exe'
if(-not(Test-Path -LiteralPath $node)){throw '找不到採集工具內附Node'}
$mode=Read-Host '1 付款申請（含租金）；2 開立發票'
if($mode -notin @('1','2')){throw '請選1或2'}
$type=if($mode -eq '1'){'payment'}else{'invoice'}
$credential=Get-Credential -Message '輸入這種表單專用的EF帳密（不是平台帳密）'
if($null -eq $credential){throw '未提供EF帳密'}
$prefix=if($type -eq 'payment'){'EF_PAYMENT'}else{'EF_INVOICE'}
$userKey=$prefix+'_USER';$passwordKey=$prefix+'_PASSWORD'
$oldUser=[Environment]::GetEnvironmentVariable($userKey,'Process');$oldPassword=[Environment]::GetEnvironmentVariable($passwordKey,'Process')
try{
 [Environment]::SetEnvironmentVariable($userKey,$credential.UserName,'Process')
 [Environment]::SetEnvironmentVariable($passwordKey,$credential.GetNetworkCredential().Password,'Process')
 & $node (Join-Path $PSScriptRoot 'open-form.mjs') $type $collector
}finally{
 [Environment]::SetEnvironmentVariable($userKey,$oldUser,'Process')
 [Environment]::SetEnvironmentVariable($passwordKey,$oldPassword,'Process')
 $credential=$null
}
