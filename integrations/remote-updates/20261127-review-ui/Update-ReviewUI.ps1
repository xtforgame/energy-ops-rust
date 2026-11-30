param([string]$InstallDir='C:\EnergyOps\Package',[string]$Distro='EnergyOps',[switch]$NativeDocker)
$ErrorActionPreference='Stop'
function Docker { param([string[]]$DockerArgs)
 if($NativeDocker){ & docker.exe @DockerArgs } else { & wsl -d $Distro -u root --exec docker @DockerArgs }
 if($LASTEXITCODE -ne 0){throw "Docker command failed (exit $LASTEXITCODE)."}
}
function LinuxPath([string]$Path){
 if($NativeDocker){return $Path}
 $v=& wsl -d $Distro -u root --exec wslpath -a -u $Path
 if($LASTEXITCODE -ne 0){throw 'Path conversion failed.'};return ($v|Out-String).Trim()
}
$compose=Join-Path $InstallDir 'compose.yaml'
$content=[IO.File]::ReadAllText($compose)
$old='local/energy-ops:20261127-r2';$new='local/energy-ops:20261127-review-ui1'
if(!$content.Contains($old) -and !$content.Contains($new)){throw 'This patch requires the installed 20261127-r2 platform. No changes made.'}
$stamp=Get-Date -Format 'yyyyMMdd-HHmmss'
$backup=Join-Path $InstallDir "backups\review-ui-$stamp"
New-Item -ItemType Directory -Force $backup | Out-Null
Copy-Item -LiteralPath $compose -Destination (Join-Path $backup 'compose.yaml')
$composePath=LinuxPath $compose
$prefix=@('compose','-f',$composePath)
$pg=(@(Docker -DockerArgs ($prefix+@('ps','-q','postgres')))|Out-String).Trim()
if(!$pg){throw 'Postgres container not found.'}
Write-Host 'Backing up the existing database...'
Docker -DockerArgs @('exec',$pg,'pg_dump','-U','energy','-d','energy_ops','-Fc','-f',"/tmp/review-$stamp.dump")
Docker -DockerArgs @('cp',"${pg}:/tmp/review-$stamp.dump",(LinuxPath (Join-Path $backup 'database.dump')))
Write-Host 'Building the UI update offline using the installed image...'
Docker -DockerArgs @('image','inspect',$old,'--format','{{.Id}}')
Docker -DockerArgs @('build','--network','none','--pull=false','-t',$new,(LinuxPath $PSScriptRoot))
Docker -DockerArgs @('cp',(LinuxPath (Join-Path $PSScriptRoot 'repair-source.sql')), "${pg}:/tmp/repair-review-source.sql")
Docker -DockerArgs @('exec',$pg,'psql','-v','ON_ERROR_STOP=1','-U','energy','-d','energy_ops','-f','/tmp/repair-review-source.sql')
try {
 [IO.File]::WriteAllText($compose,$content.Replace($old,$new),(New-Object Text.UTF8Encoding($false)))
 Docker -DockerArgs ($prefix+@('up','-d','--no-deps','--pull','never','--wait','--wait-timeout','120','platform'))
} catch {
 Copy-Item -LiteralPath (Join-Path $backup 'compose.yaml') -Destination $compose -Force
 Docker -DockerArgs ($prefix+@('up','-d','--no-deps','--pull','never','platform'))
 throw
}
Write-Host "Updated. Existing accounts, bills, rent rules and attachments retained. Backup: $backup"
Write-Host 'Refresh the browser with Ctrl+F5. Open a bill to see review actions and both previews. No EasyFlow submission was performed.'

