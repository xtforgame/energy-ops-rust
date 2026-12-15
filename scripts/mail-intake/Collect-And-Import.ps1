param([Parameter(Mandatory=$true)][string]$CollectorDirectory,[string]$BaseUrl='http://127.0.0.1:11950',[int]$OrgId=1,[string]$StateDirectory='C:\EnergyOps\PlatformIntake',[switch]$Watch,[switch]$ImportOnly)
$ErrorActionPreference='Stop'
$node=Join-Path $CollectorDirectory 'runtime\node.exe'
if(!(Test-Path -LiteralPath $node) -or !(Test-Path -LiteralPath (Join-Path $CollectorDirectory 'cli.mjs'))){throw '找不到原收信工具與 Node，請檢查設定。'}
$serviceFile=Join-Path $PSScriptRoot 'service-config.json'
if(!(Test-Path -LiteralPath $serviceFile)){
 $serviceFile=$null
 . (Join-Path $PSScriptRoot 'Credentials.ps1')
$credential=Get-IntakeCredential -Directory $PSScriptRoot -BaseUrl $BaseUrl -OrgId $OrgId
if(!$credential){throw '未提供平台登入。'}
}
$oldUser=$env:EO_INTAKE_USER;$oldPassword=$env:EO_INTAKE_PASSWORD
$config=Join-Path $env:TEMP ('energy-mail-pipeline-'+[guid]::NewGuid().ToString('N')+'.json')
try{
 @{serviceFile=$serviceFile;collectorDirectory=[IO.Path]::GetFullPath($CollectorDirectory);baseUrl=$BaseUrl;orgId=$OrgId;stateDirectory=$StateDirectory}|ConvertTo-Json|Set-Content -LiteralPath $config -Encoding UTF8
 if(!$serviceFile){$env:EO_INTAKE_USER=$credential.UserName;$env:EO_INTAKE_PASSWORD=$credential.GetNetworkCredential().Password}
 $arguments=@((Join-Path $PSScriptRoot 'pipeline.mjs'),'--config',$config)
 if($Watch){$arguments+='--watch'};if($ImportOnly){$arguments+='--import-only'}
 $ErrorActionPreference='Continue'
 & $node @arguments
 $code=$LASTEXITCODE
 $ErrorActionPreference='Stop'
 if($code -ne 0){Write-Warning '本輪有待處理項目，請看整合結果；成功項目已保留，不必重新下載。'}
}finally{
 $env:EO_INTAKE_USER=$oldUser;$env:EO_INTAKE_PASSWORD=$oldPassword;$credential=$null
 Remove-Item -LiteralPath $config -ErrorAction SilentlyContinue
}
