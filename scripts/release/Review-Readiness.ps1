function Write-ReviewReadiness {
 $departments=Api GET '/departments'
 $rows=@(foreach($key in @('bill-reviewers','tianneng-reviewers','rent-reviewers')){
  $d=@($departments.items | Where-Object {$_.key -eq $key})
  $members=@($d | ForEach-Object {$_.members} | Where-Object {$null -ne $_})
  [pscustomobject]@{key=$key;members=$members.Count;ready=($d.Count -eq 1 -and $members.Count -gt 0);userIds=@($members | ForEach-Object {$_.userId})}
 })
 $rows | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath (Join-Path $report 'review-readiness.json') -Encoding UTF8
 $rows | Format-Table key,members,ready | Out-Host
 if(@($rows | Where-Object {!$_.ready}).Count){Write-Warning 'Review departments missing members. Assign authorized reviewers in the platform before staff trials; administrator login alone is not a staff acceptance check. See reports/review-readiness.json.'}
}
