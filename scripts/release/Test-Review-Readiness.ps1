$ErrorActionPreference='Stop'
. "$PSScriptRoot/Review-Readiness.ps1"
$report=Join-Path $env:TEMP ('review-readiness-'+[guid]::NewGuid());New-Item -ItemType Directory $report | Out-Null
function Api {return @{items=@(@{key='bill-reviewers';members=@(@{userId=1})},@{key='tianneng-reviewers';members=@()})}}
Write-ReviewReadiness
$r=Get-Content (Join-Path $report 'review-readiness.json') -Raw | ConvertFrom-Json
if($r.Count -ne 3 -or !$r[0].ready -or $r[1].ready -or $r[2].ready){throw 'Readiness mismatch'}
Write-Host 'READINESS TEST PASSED: populated, empty and absent departments'
