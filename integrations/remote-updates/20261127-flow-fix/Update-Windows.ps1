param(
 [string]$InstallDir='C:\EnergyOps\Package',
 [string]$Distro='EnergyOps',
 [int]$Org=1,
 [ValidateSet('check','update','verify','data')][string]$Action='check',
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
$new='local/energy-ops:20261127-r3'
$pattern='(?m)^(\s*image:\s*)(local/energy-ops:20261127-(?:r2|review-ui1|flowfix[234]|r3))\s*$'
$match=[regex]::Matches($content,$pattern)
if($match.Count -ne 1){throw 'Requires the existing 20261127 R2 installation. No reinstall or deletion performed.'}
$prefix=@('compose','--env-file',(LinuxPath $envFile),'-f',(LinuxPath $compose))
$report=Join-Path $PSScriptRoot 'reports';New-Item -ItemType Directory -Force $report|Out-Null
foreach($entry in (Get-Content (Join-Path $PSScriptRoot 'checksums.json') -Raw|ConvertFrom-Json)){
 $file=Join-Path $PSScriptRoot $entry.path
 if(!(Test-Path -LiteralPath $file) -or (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $entry.sha256){throw "Package checksum failed: $($entry.path)"}
}
$null=Docker -ArgsList @('image','inspect','local/energy-ops:20261127-r2','--format','{{.Id}}')
$pg=(@(Docker -ArgsList ($prefix+@('ps','-q','postgres')))|Out-String).Trim()
if(!$pg){throw 'Existing postgres is not running.'}
function Query([string]$Sql){
 $v=Docker -ArgsList @('exec',$pg,'psql','-v','ON_ERROR_STOP=1','-U','energy','-d','energy_ops','-At','-c',$Sql)
 return ($v|Out-String).Trim()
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
function ApplyData {
 Login
 $results=@()
 $repaired=Query "WITH repaired AS (UPDATE tbl_energy_attachment a SET category='taipowerNotice', data=COALESCE(a.data,'{}'::jsonb)||jsonb_build_object('sourceCategoryRepair','20261127-r3') WHERE a.organization_id=$Org AND a.category IS NULL AND a.status='active' AND a.deleted_at IS NULL AND EXISTS (SELECT 1 FROM tbl_energy_bill b WHERE b.source_attachment_id=a.id AND b.organization_id=a.organization_id AND b.deleted_at IS NULL AND b.doc_type IN ('renewableSurplus','renewableNoSurplus','electricityBill','consumptionBill','consumptionDevice','consumptionDeviceRental')) RETURNING id) SELECT count(*) FROM repaired"
 $results+=@{type='attachmentCategory';result='filled';count=[int]$repaired}
 $rows=Query "SELECT COALESCE(json_agg(json_build_object('id',s.id,'company',p.name)),'[]'::json) FROM tbl_energy_station s JOIN tbl_energy_landowner p ON p.id=s.spv_payee_id AND p.organization_id=s.organization_id WHERE s.organization_id=$Org AND s.deleted_at IS NULL AND p.deleted_at IS NULL AND p.name IN ('京承能源','京承能源股份有限公司','辰宇能源','辰宇能源股份有限公司')"
 foreach($row in ($rows|ConvertFrom-Json)){
  $code=if($row.company -like '京承*'){'002'}else{'003'}
  $before=(Api GET "/stations/$($row.id)/easyflow-defaults").easyflowDefaults
  if($before.companyCode -and $before.companyCode -ne $code){$results+=@{station=$row.id;type='companyCode';result='conflict_preserved'};continue}
  if($before.companyCode -eq $code){$results+=@{station=$row.id;type='companyCode';result='unchanged'};continue}
  $before|Add-Member -NotePropertyName companyCode -NotePropertyValue $code -Force
  $null=Api PUT "/stations/$($row.id)/easyflow-defaults" $before
  $results+=@{station=$row.id;type='companyCode';result='filled'}
 }
 $e=Get-Content (Join-Path $PSScriptRoot 'spring-rent-evidence.json') -Raw -Encoding UTF8|ConvertFrom-Json
 $sid=Query "SELECT id FROM tbl_energy_station WHERE organization_id=$Org AND deleted_at IS NULL AND project_code='109RFD0002' AND customer_number_key='18442189036'"
 if($sid -match '^\d+$'){
  $rules=@((Api GET "/stations/$sid/rent-rules").items|Where-Object {$_.rule.sourceKey -eq $e.sourceKey})
  if($rules.Count -eq 1){
   $item=$rules[0];$conflict=$false
   foreach($p in $e.expected.PSObject.Properties){if([string]$item.rule.($p.Name) -ne [string]$p.Value){$conflict=$true}}
   if($null -ne $item.rule.taxPercent -and [decimal]$item.rule.taxPercent -ne 5){$conflict=$true}
   if($conflict){$results+=@{station=$sid;type='springRule';result='conflict_preserved'}}
   elseif($null -ne $item.rule.taxPercent){$results+=@{station=$sid;type='springRule';result='unchanged'}}
   else{
    $body=$item.rule
    $body|Add-Member -NotePropertyName id -NotePropertyValue $item.id -Force;$body|Add-Member -NotePropertyName expectedVersion -NotePropertyValue $item.version -Force
    $body|Add-Member -NotePropertyName taxPercent -NotePropertyValue 5 -Force;$body|Add-Member -NotePropertyName taxEvidence -NotePropertyValue $e.evidence -Force
    if(!$body.sourceKnown){$body|Add-Member -NotePropertyName sourceKnown -NotePropertyValue ([pscustomobject]@{}) -Force}
    $body.sourceKnown|Add-Member -NotePropertyName taxPercent -NotePropertyValue 5 -Force
    $null=Api POST "/stations/$sid/rent-rules" $body
    $results+=@{station=$sid;type='springRule';result='filled'}
   }
  }else{$results+=@{station=$sid;type='springRule';result='missing_or_ambiguous_rule'}}
 }else{$results+=@{type='springRule';result='station_missing_or_ambiguous'}}
 # Rematch only unmatched, unreviewed bills with no workflow. Do not submit/approve or choose staff.
 $ids=Query "SELECT COALESCE(json_agg(b.id),'[]'::json) FROM tbl_energy_bill b WHERE b.organization_id=$Org AND b.deleted_at IS NULL AND b.station_id IS NULL AND b.review_status <> 'reviewed' AND NOT EXISTS (SELECT 1 FROM tbl_energy_workflow_execution e WHERE e.organization_id=b.organization_id AND e.subject_id=b.id::text AND e.subject_type='energyBill')"
 foreach($id in ($ids|ConvertFrom-Json)){
  $b=Api GET "/bills/$id"
  if(@($b.executions).Count -eq 0){$b=Api POST "/bills/$id/rematch" @{};$results+=@{bill=$id;type='rematch';station=$b.stationId;reason=$b.binding.reason}}
 }
 $results|ConvertTo-Json -Depth 30|Set-Content (Join-Path $report 'data-results.json') -Encoding UTF8
 $results|Group-Object type,result|Select-Object Count,Name|Format-Table
 Write-Host 'No reviewer assignments changed. No bill submitted or approved. Inspect reports/data-results.json for missing/conflicting data.'
}
if($Action -eq 'check'){
 Login
 $null=Api GET '/departments'
 Docker -ArgsList ($prefix+@('ps'))
 Write-Host "CHECK PASSED: organization $Org $orgName. URL $base. Stop mail/folder jobs and user writes before update."
 exit
}
if($Action -eq 'data'){ApplyData;exit}
if($Action -eq 'verify'){
 $null=Invoke-WebRequest "$base/health" -UseBasicParsing -TimeoutSec 30
 Login
 Docker -ArgsList ($prefix+@('ps'))
 Write-Host "HEALTH AND LOGIN PASSED: $base. Test a real PDF and both forms manually."
 exit
}
Login
$stamp=Get-Date -Format 'yyyyMMdd-HHmmss'
$backup=Join-Path $InstallDir "backups\flow-r3-$stamp"
New-Item -ItemType Directory -Force $backup|Out-Null
Copy-Item -LiteralPath $compose -Destination (Join-Path $backup 'compose.yaml')
Write-Host 'Building offline (no downloads)...'
Docker -ArgsList @('build','--network','none','--pull=false','-t',$new,(LinuxPath $PSScriptRoot))
try {
 Docker -ArgsList ($prefix+@('stop','platform'))
 Write-Host 'Backing up database...'
 Docker -ArgsList @('exec',$pg,'pg_dump','-U','energy','-d','energy_ops','-Fc','-f',"/tmp/flow-r3-$stamp.dump")
 Docker -ArgsList @('cp',"${pg}:/tmp/flow-r3-$stamp.dump",(LinuxPath (Join-Path $backup 'database.dump')))
 if((Get-Item (Join-Path $backup 'database.dump')).Length -lt 1000){throw 'Database backup is unexpectedly small.'}
 $updated=[regex]::Replace($content,$pattern,('${1}'+$new))
 [IO.File]::WriteAllText($compose,$updated,[Text.UTF8Encoding]::new($false))
 Docker -ArgsList ($prefix+@('up','-d','--no-deps','--pull','never','--wait','--wait-timeout','180','platform'))
}catch{
 Copy-Item -LiteralPath (Join-Path $backup 'compose.yaml') -Destination $compose -Force
 Docker -ArgsList ($prefix+@('up','-d','--no-deps','--pull','never','platform'))
 throw
}
Write-Host "PROGRAM UPDATED. Backup: $backup"
try{ApplyData}catch{Write-Warning 'Program updated, but data step failed. Keep backup; rerun -Action data after resolving the error.';throw}
Write-Host "UPDATE COMPLETE: $base. Ctrl+F5, then verify upload, both previews and review. Existing volumes and credentials retained."
