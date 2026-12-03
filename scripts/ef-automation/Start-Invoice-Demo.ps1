$ErrorActionPreference='Stop'
$collector=Join-Path $env:USERPROFILE 'Desktop\EnergyOps_EF_Collector_20261201'
$answer=Read-Host "EF採集工具目錄，Enter 使用 $collector"
if($answer.Trim()){$collector=$answer.Trim().Trim('"')}
$node=Join-Path $collector 'runtime\node.exe'
if(!(Test-Path -LiteralPath $node)){throw '找不到採集工具內附Node'}
$data=Join-Path $PSScriptRoot 'invoice-demo.json'
$answer=Read-Host "示範JSON位置，Enter 使用 $data"
if($answer.Trim()){$data=$answer.Trim().Trim('"')}
if(!(Test-Path -LiteralPath $data)){throw '找不到JSON檔案'}
$output=Join-Path $PSScriptRoot 'diagnostics-demo'
$credential=Import-Clixml -LiteralPath (Join-Path $PSScriptRoot 'ef-invoice.credential.xml')
if($null -eq $credential){throw '未提供帳密'}
$oldUser=$env:EF_INVOICE_USER;$oldPassword=$env:EF_INVOICE_PASSWORD
try{
 $env:EF_INVOICE_USER=$credential.UserName
 $env:EF_INVOICE_PASSWORD=$credential.GetNetworkCredential().Password
 & $node (Join-Path $PSScriptRoot 'run-invoice-demo.mjs') $collector $data $output
}finally{
 $env:EF_INVOICE_USER=$oldUser;$env:EF_INVOICE_PASSWORD=$oldPassword;$credential=$null
}
