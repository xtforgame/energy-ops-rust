$ErrorActionPreference='Stop'
$collector=Join-Path $env:USERPROFILE 'Desktop\EnergyOps_OutlookWeb_20261106'
Write-Host '收信附件 -> 平台辨識（不自動審核、不送 EF）'
$answer=Read-Host "收信工具目錄，Enter 使用 $collector"
if($answer.Trim()){$collector=$answer.Trim().Trim('"')}
$url=Read-Host '平台網址，Enter 使用 http://127.0.0.1:11950'
if(-not $url.Trim()){$url='http://127.0.0.1:11950'}
$org=Read-Host '組織 ID，Enter 使用 1'
if(-not $org.Trim()){$org='1'}
Write-Host '1 只匯入已下載附件（第一次先用這個）'
Write-Host '2 收信並匯入一次'
Write-Host '3 持續收信並匯入，每30分鐘（勿同時開舊選單4）'
$mode=Read-Host '選擇'
if($mode -notin @('1','2','3')){throw '未選擇有效模式'}
& (Join-Path $PSScriptRoot 'Collect-And-Import.ps1') -CollectorDirectory $collector -BaseUrl $url.Trim() -OrgId ([int]$org) -ImportOnly:($mode -eq '1') -Watch:($mode -eq '3')
