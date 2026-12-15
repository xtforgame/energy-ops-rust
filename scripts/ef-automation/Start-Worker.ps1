param([switch]$Unattended)
$ErrorActionPreference='Stop'
$configPath=Join-Path $PSScriptRoot 'worker-config.json'
if(!(Test-Path -LiteralPath $configPath)){
 $config=@{url='http://127.0.0.1:11950/';org=1;collector=(Join-Path $env:USERPROFILE 'Desktop\EnergyOps_EF_Collector_20261201');pollMs=15000;stateDir='worker-state'}
 $config | ConvertTo-Json | Set-Content -LiteralPath $configPath -Encoding UTF8
}
$config=Get-Content -LiteralPath $configPath -Raw -Encoding UTF8 | ConvertFrom-Json
$node=Join-Path $config.collector 'runtime\node.exe'
if(!(Test-Path -LiteralPath $node)){throw '找不到 EF 採集工具的 runtime\node.exe；請檢查 worker-config.json'}
$old=@{}
try{
 foreach($kind in @('platform','payment','invoice')){
  if($kind -eq 'platform' -and (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'service-config.json'))){continue}
  $file=Join-Path $PSScriptRoot ('ef-'+$kind+'.credential.xml')
  if(!(Test-Path -LiteralPath $file)){
   if($Unattended){throw "Missing existing credential: $kind. Background service never prompts for credentials."}
   $name=switch($kind){'platform'{'admin@energy.local'} 'payment'{'JVSS02'} 'invoice'{'JVSS01'}}
   Get-Credential -UserName $name -Message "首次設定 $kind 帳密（只保存在這台電腦、目前Windows帳號）" | Export-Clixml -LiteralPath $file
  }
  $cred=Import-Clixml -LiteralPath $file
  foreach($suffix in @('USER','PASSWORD')){
   $key='EF_'+$kind.ToUpper()+'_'+$suffix
   $old[$key]=[Environment]::GetEnvironmentVariable($key,'Process')
   $value=if($suffix -eq 'USER'){$cred.UserName}else{$cred.GetNetworkCredential().Password}
   [Environment]::SetEnvironmentVariable($key,$value,'Process')
  }
 }
 # Windows PowerShell 5.1 converts redirected native stderr into ErrorRecord.
 # The worker logs recoverable connection errors there; only its exit code is fatal.
 $nativePreference=$ErrorActionPreference
 try{$ErrorActionPreference='Continue'; & $node (Join-Path $PSScriptRoot 'task-worker.mjs')}
 finally{$ErrorActionPreference=$nativePreference}
 if($LASTEXITCODE -ne 0){throw "EF worker stopped: $LASTEXITCODE"}
}finally{
 foreach($key in $old.Keys){[Environment]::SetEnvironmentVariable($key,$old[$key],'Process')}
 $cred=$null;$value=$null
}
