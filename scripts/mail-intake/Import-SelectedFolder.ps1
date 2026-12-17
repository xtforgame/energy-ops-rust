param([Parameter(Mandatory=$true)][string]$Folder,[string]$StateDirectory='C:\EnergyOps\PlatformIntake')
$ErrorActionPreference='Stop'
$agent=Join-Path $env:LOCALAPPDATA 'EnergyOps\PlatformArchive'
Set-Location -LiteralPath $agent
$config=Get-Content .\target.json -Raw -Encoding UTF8 | ConvertFrom-Json
if(![IO.Path]::IsPathRooted($Folder) -or !(Test-Path -LiteralPath $Folder -PathType Container)){throw 'Input folder unavailable.'}
$folderPath=(Get-Item -LiteralPath $Folder).FullName
if($folderPath -match '案場電費單據' -or $folderPath.TrimEnd('\') -eq [IO.Path]::GetPathRoot($folderPath).TrimEnd('\')){throw 'Use a dedicated input folder, not the archive or drive root.'}
$params=@('.\ingest-folder.mjs','--upload-only','--selected-folder','--folder',$folderPath,'--state',$StateDirectory,'--base-url',$config.baseUrl,'--org-id',$config.orgId)
try{
 if($config.serviceFile){$params+=@('--service-file',$config.serviceFile)}else{
  $cred=Import-Clixml -LiteralPath .\platform.xml
  $env:EO_INTAKE_USER=$cred.UserName
  $env:EO_INTAKE_PASSWORD=$cred.GetNetworkCredential().Password
 }
 & .\node.exe @params
 exit $LASTEXITCODE
}finally{
 $env:EO_INTAKE_USER=$null
 $env:EO_INTAKE_PASSWORD=$null
 $cred=$null
}
