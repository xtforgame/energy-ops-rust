param([switch]$Watch)
$ErrorActionPreference='Stop'
$configPath=Join-Path $PSScriptRoot 'pipeline-config.json'
if(!(Test-Path -LiteralPath $configPath)){throw '請先執行整合更新，建立原工具路徑設定。'}
$config=Get-Content -LiteralPath $configPath -Raw -Encoding UTF8|ConvertFrom-Json
$mode=''
if(!$Watch){
 Write-Host '=== 收信並上傳平台 ==='
 Write-Host 'Enter：持續收信並上傳（一般使用）'
 Write-Host '1：收信並上傳一次　2：只補傳已下載附件'
 Write-Host '3：開啟平台　4：最近結果'
 Write-Host '5：重新登入 Outlook　6：收信診斷　7：收信設定'
 $mode=Read-Host '選擇'
}
$node=Join-Path $config.collectorDirectory 'runtime\node.exe'
switch($mode){
 '3' {
   $file=Join-Path $PSScriptRoot 'service-config.json'
   if(Test-Path -LiteralPath $file){
     $url=[uri](Get-Content -LiteralPath $file -Raw -Encoding UTF8 | ConvertFrom-Json).webOrigin
     if($url.Scheme -ne 'https' -or !$url.IsAbsoluteUri){throw '平台網址必須是 HTTPS'}
     Start-Process $url.AbsoluteUri
   }else{Start-Process $config.baseUrl}
   return
 }
 '4' {Get-Content -LiteralPath (Join-Path $config.stateDirectory 'pipeline-last-run.txt') -Encoding UTF8;return}
 '5' {& $node (Join-Path $config.collectorDirectory 'cli.mjs') login;return}
 '6' {& $node (Join-Path $config.collectorDirectory 'cli.mjs') diagnose;return}
 '7' {& $node (Join-Path $config.collectorDirectory 'cli.mjs') setup;return}
}
if($mode -notin @('','1','2')){throw '請選擇有效選項。'}
& (Join-Path $PSScriptRoot 'Collect-And-Import.ps1') -CollectorDirectory $config.collectorDirectory -BaseUrl $config.baseUrl -OrgId $config.orgId -StateDirectory $config.stateDirectory -Watch:($mode -eq '') -ImportOnly:($mode -eq '2')
