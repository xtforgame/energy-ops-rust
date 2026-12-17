param([string]$TargetDirectory=(Join-Path $env:USERPROFILE 'Desktop\EnergyOps_OutlookWeb_20261106'),[switch]$CheckOnly)
$ErrorActionPreference='Stop'
$target=[IO.Path]::GetFullPath($TargetDirectory)
$file=Join-Path $target 'outlook.mjs'
if(!(Test-Path -LiteralPath $file)){throw 'Existing Outlook tool not found; specify -TargetDirectory.'}
$text=[IO.File]::ReadAllText($file)
$marker="import {readReceivedDate} from './received-date.mjs';"
if(!$text.Contains($marker) -and !$text.Contains('return {...message,attachments};')){throw 'Outlook adapter differs from supported version. No changes made.'}
if(!(Test-Path -LiteralPath (Join-Path $PSScriptRoot 'received-date.mjs'))){throw 'received-date.mjs missing.'}
$active=Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object {$_.CommandLine -and $_.CommandLine.IndexOf($target,[StringComparison]::OrdinalIgnoreCase) -ge 0 -and $_.CommandLine -match 'cli\.mjs'}
if($active){throw 'Stop the Outlook scan before updating. No running scan was terminated.'}
$corePath=Join-Path $target 'core.mjs'
$core=[IO.File]::ReadAllText($corePath)
$existing='return {existing:true,path:prior.savedPath};'
if(!$core.Contains('EF_RECEIPT_BACKFILL')){
 if(!$core.Contains($existing) -or !$core.Contains('async save(item,download)') -or !$core.Contains('function atomic(')){throw 'Unsupported core.mjs. Existing files retained.'}
 $change=@'
/* EF_RECEIPT_BACKFILL */
      if(!prior.receivedDate&&!prior.receivedAt&&item.receivedDate&&prior.messageId===item.messageId&&prior.attachmentKey===item.attachmentKey){
        await atomic(receipt,JSON.stringify({...prior,receivedDate:item.receivedDate,receivedDateSource:item.receivedDateSource},null,2));
      }
      return {existing:true,path:prior.savedPath};
'@
 $core=$core.Replace($existing,$change)
}
if($CheckOnly){Write-Host 'OUTLOOK DATE PATCH PRECHECK PASSED';return}
$backup=Join-Path $target ('backup-before-mail-date-'+(Get-Date -Format 'yyyyMMdd-HHmmss-fff')+'-'+[guid]::NewGuid().ToString('N').Substring(0,6))
New-Item -ItemType Directory $backup | Out-Null
Copy-Item -LiteralPath $file -Destination $backup
Copy-Item -LiteralPath $corePath -Destination $backup
if(Test-Path (Join-Path $target 'received-date.mjs')){Copy-Item (Join-Path $target 'received-date.mjs') $backup}
if(!$text.Contains($marker)){$text=$marker+"`n"+$text.Replace('return {...message,attachments};','return {...message,...await readReceivedDate(this.page,this.config.selectors),attachments};')}
$hadModule=Test-Path -LiteralPath (Join-Path $target 'received-date.mjs')
try {
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'received-date.mjs') -Destination (Join-Path $target 'received-date.mjs') -Force
[IO.File]::WriteAllText($corePath,$core,[Text.UTF8Encoding]::new($false))
[IO.File]::WriteAllText($file,$text,[Text.UTF8Encoding]::new($false))
} catch {
 $failure=$_
 Copy-Item -LiteralPath (Join-Path $backup 'core.mjs') -Destination $corePath -Force
 Copy-Item -LiteralPath (Join-Path $backup 'outlook.mjs') -Destination $file -Force
 if($hadModule){Copy-Item -LiteralPath (Join-Path $backup 'received-date.mjs') -Destination (Join-Path $target 'received-date.mjs') -Force}else{Remove-Item -LiteralPath (Join-Path $target 'received-date.mjs') -Force -ErrorAction SilentlyContinue}
 throw $failure
}
Write-Host "MAIL DATE UPDATED. Original login, config, downloaded files and dedup records retained. Backup: $backup"
