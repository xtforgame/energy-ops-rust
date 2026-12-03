param(
 [string]$InstallDir='C:\EnergyOps\Package',
 [string]$Distro='EnergyOps',
 [int]$Org=1,
 [ValidateSet('check','update','verify')][string]$Action='check',
 [switch]$NativeDocker
)
$ErrorActionPreference='Stop'
if($Org -lt 1){throw 'Specify a valid organization.'}
function Docker { param([string[]]$ArgsList)
 if($NativeDocker){ & docker.exe @ArgsList }else{ & wsl -d $Distro -u root --exec docker @ArgsList }
 if($LASTEXITCODE -ne 0){throw "Docker failed: $LASTEXITCODE"}
}
function LinuxPath([string]$Path){
 if($NativeDocker){return $Path}
 $v=& wsl -d $Distro -u root --exec wslpath -a -u $Path
 if($LASTEXITCODE -ne 0){throw 'Path conversion failed'}
 return ($v|Out-String).Trim()
}
$compose=Join-Path $InstallDir 'compose.yaml';$envFile=Join-Path $InstallDir '.env'
if(!(Test-Path $compose) -or !(Test-Path $envFile)){throw 'Existing compose.yaml or .env missing.'}
$content=[IO.File]::ReadAllText($compose)
$new='local/energy-ops:20261203-delivery'
$pattern='(?m)^(\s*image:\s*)(local/energy-ops:(?:20261202-r3-csv|20261203-ef-tasks|20261203-delivery))\s*$'
$match=[regex]::Matches($content,$pattern)
if($match.Count -ne 1){throw 'Requires the existing 20261202 R3 CSV installation. No reinstall or deletion performed.'}
$prefix=@('compose','--env-file',(LinuxPath $envFile),'-f',(LinuxPath $compose))
$report=Join-Path $PSScriptRoot 'reports';New-Item -ItemType Directory -Force $report|Out-Null
foreach($entry in (Get-Content (Join-Path $PSScriptRoot 'checksums.json') -Raw -Encoding UTF8|ConvertFrom-Json)){
 $file=Join-Path $PSScriptRoot $entry.path
 if(!(Test-Path -LiteralPath $file) -or (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $entry.sha256){throw "Package checksum failed: $($entry.path)"}
}
$null=Docker -ArgsList @('image','inspect','local/energy-ops:20261202-r3-csv','--format','{{.Id}}')
$pg=(@(Docker -ArgsList ($prefix+@('ps','-q','postgres')))|Out-String).Trim()
if(!$pg){throw 'Existing postgres is not running.'}
function Query([string]$Sql){
 $v=Docker -ArgsList @('exec',$pg,'psql','-v','ON_ERROR_STOP=1','-U','energy','-d','energy_ops','-At','-c',$Sql)
 return ($v|Out-String).Trim()
}
function BusinessInventory {
 $rows=@()
 foreach($table in @('tbl_energy_bill','tbl_energy_attachment','tbl_energy_station','tbl_energy_landowner','tbl_energy_contract','tbl_energy_station_meter','tbl_energy_station_rent_rule')){
  $rows+=Query "SELECT '$table|' || count(*) || '|' || md5(COALESCE(string_agg(to_jsonb(t)::text,'' ORDER BY id),'')) FROM $table t"
 }
 return ($rows -join "`n")
}
$orgName=Query "SELECT name FROM tbl_organization WHERE id=$Org"
if(!$orgName){throw 'Target organization missing'}
$settings=@{}
Get-Content -LiteralPath $envFile -Encoding UTF8|ForEach-Object {
 if($_ -match '^\s*(ADMIN_USER|ADMIN_PASSWORD|PLATFORM_PORT)=(.*)$'){$settings[$matches[1]]=$matches[2].Trim().Trim('"').Trim("'")}
}
$port=if($settings.PLATFORM_PORT){$settings.PLATFORM_PORT}else{'11950'}
$base="http://127.0.0.1:$port"
function Login {
 $body=@{username=$settings.ADMIN_USER;password=$settings.ADMIN_PASSWORD}|ConvertTo-Json -Compress
 $null=Invoke-RestMethod "$base/api/v1/auth/login" -Method Post -ContentType 'application/json' -Body ([Text.Encoding]::UTF8.GetBytes($body)) -SessionVariable script:session -TimeoutSec 30
}
function Api([string]$Method,[string]$Path,$Data=$null){
 $p=@{Uri="$base/api/v1/orgs/$Org/energy$Path";Method=$Method;WebSession=$script:session;TimeoutSec=120;UseBasicParsing=$true}
 if($null -ne $Data){$p.ContentType='application/json';$p.Body=[Text.Encoding]::UTF8.GetBytes(($Data|ConvertTo-Json -Depth 80 -Compress))}
 $r=Invoke-WebRequest @p
 return ([Text.Encoding]::UTF8.GetString($r.RawContentStream.ToArray())|ConvertFrom-Json)
}
if($Action -eq 'check'){
 Login
 $null=Api GET '/departments'
 Docker -ArgsList ($prefix+@('ps'))
 Write-Host "CHECK PASSED: organization $Org $orgName. URL $base. Stop mail/folder jobs and user writes before update."
 exit
}
if($Action -eq 'verify'){
 $null=Invoke-WebRequest "$base/health" -UseBasicParsing -TimeoutSec 30
 Login
 $tasks=Api GET '/ef-tasks'
 if($tasks.PSObject.Properties.Name -notcontains 'items'){throw 'EF task API response missing items.'}
 Write-Host 'EF TASK API PASSED (items response verified).'
 Docker -ArgsList ($prefix+@('ps'))
 Write-Host "HEALTH AND LOGIN PASSED: $base. Open existing Start-EF.ps1 and choose 3."
 exit
}
Login
$stamp=Get-Date -Format 'yyyyMMdd-HHmmss'
$backup=Join-Path $InstallDir "backups\delivery-$stamp"
New-Item -ItemType Directory -Force $backup|Out-Null
Copy-Item -LiteralPath $compose -Destination (Join-Path $backup 'compose.yaml')
Copy-Item -LiteralPath $envFile -Destination (Join-Path $backup '.env')
Write-Host 'Building offline (no downloads)...'
Docker -ArgsList @('build','--network','none','--pull=false','-t',$new,(LinuxPath $PSScriptRoot))
try {
 Docker -ArgsList ($prefix+@('stop','platform'))
 $before=BusinessInventory
 [IO.File]::WriteAllText((Join-Path $backup 'business-before.txt'),$before,[Text.UTF8Encoding]::new($true))
 Write-Host 'Backing up database...'
 Docker -ArgsList @('exec',$pg,'pg_dump','-U','energy','-d','energy_ops','-Fc','-f',"/tmp/ef-tasks-$stamp.dump")
 Docker -ArgsList @('cp',"${pg}:/tmp/ef-tasks-$stamp.dump",(LinuxPath (Join-Path $backup 'database.dump')))
 if((Get-Item (Join-Path $backup 'database.dump')).Length -lt 1000){throw 'Database backup is unexpectedly small.'}
 $updated=[regex]::Replace($content,$pattern,('${1}'+$new))
 [IO.File]::WriteAllText($compose,$updated,[Text.UTF8Encoding]::new($false))
 Docker -ArgsList ($prefix+@('up','-d','--no-deps','--pull','never','--wait','--wait-timeout','180','platform'))
}catch{
 Copy-Item -LiteralPath (Join-Path $backup 'compose.yaml') -Destination $compose -Force
 Docker -ArgsList ($prefix+@('up','-d','--no-deps','--pull','never','platform'))
 throw
}
Login
$tasks=Api GET '/ef-tasks'
if($tasks.PSObject.Properties.Name -notcontains 'items'){throw 'Updated service did not return EF task API. Keep jobs paused and inspect backup/logs.'}
$after=BusinessInventory
[IO.File]::WriteAllText((Join-Path $report 'business-after.txt'),$after,[Text.UTF8Encoding]::new($true))
if($before -ne $after){Write-Warning 'Business data fingerprint differs. Keep writes paused; compare backup/business-before.txt and reports/business-after.txt.'}else{Write-Host 'BUSINESS DATA UNCHANGED: existing bills, attachments, stations, owners, contracts, meters and rules verified.'}
Write-Host "PROGRAM UPDATED. Backup: $backup"
Write-Host "UPDATE COMPLETE: $base. Open existing Start-EF.ps1 and choose 3 to poll approved tasks. No CSV download needed. Existing data and credentials retained."
