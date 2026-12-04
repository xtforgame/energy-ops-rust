param(
 [string]$InstallDir='C:\EnergyOps\Package',
 [string]$Distro='EnergyOps',
 [int]$Org=1,
 [ValidateSet('check','update','verify')][string]$Action='check',
 [switch]$NativeDocker
)
$ErrorActionPreference='Stop'
function Enable-ReminderSchedule([string]$Text,[string]$ResolvedSeconds){
 # Restrict mutation to a standard services/platform block; unsupported YAML fails closed.
 [long]$seconds=0
 if($ResolvedSeconds -and (![long]::TryParse($ResolvedSeconds,[ref]$seconds) -or $seconds -lt 0)){throw 'Invalid resolved EO_REMINDER_CHECK_SECS; no configuration changed.'}
 if($seconds -gt 0){return $Text}
 $newline=if($Text.Contains("`r`n")){"`r`n"}else{"`n"}
 $lines=New-Object 'System.Collections.Generic.List[string]'
 foreach($line in [regex]::Split($Text,'\r?\n')){$lines.Add($line)}
 $services=@(0..($lines.Count-1)|Where-Object {$lines[$_] -match '^services:\s*(?:#.*)?$'})
 if($services.Count -ne 1){throw 'Unsupported compose services layout; no configuration changed.'}
 $rootEnd=$lines.Count
 for($i=$services[0]+1;$i -lt $lines.Count;$i++){if($lines[$i] -match '^\S' -and $lines[$i] -notmatch '^#'){$rootEnd=$i;break}}
 $platform=@(($services[0]+1)..($rootEnd-1)|Where-Object {$lines[$_] -match '^  platform:\s*(?:#.*)?$'})
 if($platform.Count -ne 1){throw 'Unsupported compose platform layout; no configuration changed.'}
 $start=$platform[0];$end=$rootEnd
 for($i=$start+1;$i -lt $rootEnd;$i++){if($lines[$i] -match '^  \S'){$end=$i;break}}
 $env=@(($start+1)..($end-1)|Where-Object {$lines[$_] -match '^    environment:'})
 if($env.Count -gt 1){throw 'Duplicate platform environment blocks.'}
 if(!$env.Count){$lines.Insert($start+1,'    environment:');$lines.Insert($start+2,'      EO_REMINDER_CHECK_SECS: "1800"');return ($lines -join $newline)}
 $at=$env[0]
 if($lines[$at] -match '^    environment:\s*\{\}\s*$'){$lines[$at]='    environment:';$lines.Insert($at+1,'      EO_REMINDER_CHECK_SECS: "1800"');return ($lines -join $newline)}
 if($lines[$at] -notmatch '^    environment:\s*(?:#.*)?$'){throw 'Unsupported inline environment; no configuration changed.'}
 $envEnd=$end
 for($i=$at+1;$i -lt $end;$i++){if($lines[$i] -match '^    [^-\s]'){$envEnd=$i;break}}
 $entries=@();for($i=$at+1;$i -lt $envEnd;$i++){if($lines[$i] -match '^\s*[^#\s]'){$entries+=,$i}}
 $list=$entries.Count -gt 0 -and $lines[$entries[0]] -match '^\s*- '
 $keys=@();for($i=$at+1;$i -lt $envEnd;$i++){if($lines[$i] -match '^\s*(?:-\s*)?["'']?EO_REMINDER_CHECK_SECS(?:["'']?\s*:|=)'){$keys+=,$i}}
 if($keys.Count -gt 1){throw 'Duplicate reminder interval entries.'}
 if($keys.Count -eq 1){
  $indent=[regex]::Match($lines[$keys[0]],'^\s*').Value
  $lines[$keys[0]]=$indent+$(if($list){'- EO_REMINDER_CHECK_SECS=1800'}else{'EO_REMINDER_CHECK_SECS: "1800"'})
 }else{
  $indent=if($entries.Count){[regex]::Match($lines[$entries[0]],'^\s*').Value}else{'      '}
  $lines.Insert($at+1,$indent+$(if($list){'- EO_REMINDER_CHECK_SECS=1800'}else{'EO_REMINDER_CHECK_SECS: "1800"'}))
 }
 return ($lines -join $newline)
}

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
$new='local/energy-ops:20261204-delivery'
$pattern='(?m)^(\s*image:\s*)(local/energy-ops:(?:20261202-r3-csv|20261203-ef-tasks|20261203-delivery|20261204-delivery))\s*$'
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
function Verify-DeliveryApis {
 $tasks=Api GET '/ef-tasks'
 if($tasks.PSObject.Properties.Name -notcontains 'items'){throw 'EF task API response missing items.'}
 # This read-only empty payment-evidence filter checks report availability, not customer totals.
 $summary=Api GET '/reports?paymentState=paid'
 if($summary.PSObject.Properties.Name -notcontains 'summary' -or $summary.PSObject.Properties.Name -notcontains 'items'){throw 'Report API response missing summary/items.'}
 $null=Api GET '/bill-reminder-schedules'
 $rules=Api GET '/reminder-rules'
 foreach($kind in @('rentCalculationReady','rentPaymentDue','rentVoucherDue')){if(@($rules.items|Where-Object {$_.kind -eq $kind}).Count -ne 1){throw "Missing reminder rule API: $kind"}}
 $container=(@(Docker -ArgsList ($prefix+@('ps','-q','platform')))|Out-String).Trim()
 if(!$container){throw 'Platform container missing.'}
 $interval=(@(Docker -ArgsList @('exec',$container,'printenv','EO_REMINDER_CHECK_SECS'))|Out-String).Trim()
 [long]$seconds=0
 if(![long]::TryParse($interval,[ref]$seconds) -or $seconds -le 0){throw 'Background reminder schedule is disabled.'}
 Write-Host "EF TASK, REPORT, REMINDER APIS PASSED; reminder interval $seconds seconds."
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
 Verify-DeliveryApis
 Docker -ArgsList ($prefix+@('ps'))
 Write-Host "HEALTH AND LOGIN PASSED: $base. Open existing Start-EF.ps1 and choose 3."
 exit
}
# Resolve interpolation/env_file without displaying secrets. Read-only until backup below.
$resolvedText=(@(Docker -ArgsList ($prefix+@('config','--format','json')))|Out-String)
$resolved=$resolvedText|ConvertFrom-Json
$plannedContent=Enable-ReminderSchedule $content ([string]$resolved.services.platform.environment.EO_REMINDER_CHECK_SECS)
$resolvedText=$null;$resolved=$null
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
 $updated=[regex]::Replace($plannedContent,$pattern,('${1}'+$new))
 [IO.File]::WriteAllText($compose,$updated,[Text.UTF8Encoding]::new($false))
 $null=Docker -ArgsList ($prefix+@('config','--quiet'))
 Docker -ArgsList ($prefix+@('up','-d','--no-deps','--pull','never','--wait','--wait-timeout','180','platform'))
}catch{
 Copy-Item -LiteralPath (Join-Path $backup 'compose.yaml') -Destination $compose -Force
 Docker -ArgsList ($prefix+@('up','-d','--no-deps','--pull','never','platform'))
 throw
}
Login
Verify-DeliveryApis
$after=BusinessInventory
[IO.File]::WriteAllText((Join-Path $report 'business-after.txt'),$after,[Text.UTF8Encoding]::new($true))
if($before -ne $after){Write-Warning 'Business data fingerprint differs. Keep writes paused; compare backup/business-before.txt and reports/business-after.txt.'}else{Write-Host 'BUSINESS DATA UNCHANGED: existing bills, attachments, stations, owners, contracts, meters and rules verified.'}
Write-Host "PROGRAM UPDATED. Backup: $backup"
Write-Host "UPDATE COMPLETE: $base. Open existing Start-EF.ps1 and choose 3 to poll approved tasks. No CSV download needed. Existing data and credentials retained."
