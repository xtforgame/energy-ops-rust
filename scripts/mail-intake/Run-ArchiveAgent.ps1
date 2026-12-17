param([switch]$Once)
$ErrorActionPreference='Stop'
Set-Location -LiteralPath $PSScriptRoot
$config=Get-Content .\target.json -Raw -Encoding UTF8 | ConvertFrom-Json
try{
 if(!$config.serviceFile){
  $cred=Import-Clixml -LiteralPath .\platform.xml
  $env:EO_ARCHIVE_USER=$cred.UserName
  $env:EO_ARCHIVE_PASSWORD=$cred.GetNetworkCredential().Password
 }
 $params=@('.\archive-agent.mjs')
 if($Once){$params+='--once'}
 & .\node.exe @params
 exit $LASTEXITCODE
}finally{
 $env:EO_ARCHIVE_USER=$null
 $env:EO_ARCHIVE_PASSWORD=$null
 $cred=$null
}
