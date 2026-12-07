param(
    [string]$Root,
    [ValidateSet('billingPeriodStart','billingPeriodEnd','issuedAt')][string]$DateField,
    [ValidateSet('gregorian','roc')][string]$YearFormat='gregorian',
    [switch]$Disable
)
$ErrorActionPreference='Stop'
$file=Join-Path $PSScriptRoot 'archive-config.json'
$config=@{enabled=$false;root='';dateField='';yearFormat=$YearFormat;retryMinutes=30;timeoutMs=30000}
if(Test-Path -LiteralPath $file){
    $old=Get-Content -LiteralPath $file -Raw -Encoding UTF8|ConvertFrom-Json
    foreach($p in $old.PSObject.Properties){$config[$p.Name]=$p.Value}
}
if($Disable){$config.enabled=$false}else{
    if(!$Root -or !$DateField){throw '請指定 -Root 公槽完整路徑與 -DateField 年月依據；沒有設定不會開始歸檔。'}
    if(![IO.Path]::IsPathRooted($Root) -or $Root -notmatch '^(\\\\[^\\]+\\[^\\]+|[A-Za-z]:\\)'){throw '請填完整 UNC 路徑或磁碟絕對路徑。'}
    $config.root=$Root;$config.dateField=$DateField;$config.yearFormat=$YearFormat;$config.enabled=$true
}
if(Test-Path -LiteralPath $file){Copy-Item -LiteralPath $file -Destination ($file+'.backup-'+(Get-Date -Format 'yyyyMMdd-HHmmss'))}
[IO.File]::WriteAllText($file,($config|ConvertTo-Json -Depth 10),[Text.UTF8Encoding]::new($true))
Write-Host ('歸檔設定已保存。啟用：'+$config.enabled)
Write-Host '沿用原 Start.cmd；下一輪匯入會讀取設定。來源檔案不刪除；不自動審核或送 EF。'
