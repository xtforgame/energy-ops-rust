# Tests extract only the pure edit function; never run Docker or the updater.
$ErrorActionPreference='Stop'
$tokens=$null;$parseErrors=$null
$ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot 'Update-Windows.ps1'),[ref]$tokens,[ref]$parseErrors)
if($parseErrors.Count){throw 'Updater parse failed'}
$fn=$ast.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Enable-ReminderSchedule'},$true)
if(!$fn){throw 'Missing Enable-ReminderSchedule'}
Invoke-Expression $fn.Extent.Text
function Assert([bool]$Ok,[string]$Message){if(!$Ok){throw $Message}}
$map="services:`n  postgres:`n    environment:`n      EO_REMINDER_CHECK_SECS: 0`n  platform:`n    image: local/energy-ops:20261203-delivery`n    environment:`n      KEEP: original`n      EO_REMINDER_CHECK_SECS: '0'`n    ports:`n      - '11950:10950'`nvolumes:`n  data: {}`n"
$updated=Enable-ReminderSchedule $map '0'
Assert ($updated.Contains('      EO_REMINDER_CHECK_SECS: "1800"')) 'Zero timer must become 1800'
Assert ($updated.Contains("  postgres:`n    environment:`n      EO_REMINDER_CHECK_SECS: 0")) 'Other service changed'
Assert ($updated.Contains('KEEP: original')) 'Unrelated setting lost'
Assert ((Enable-ReminderSchedule $map '7200') -ceq $map) 'Positive custom timer changed'
$missing="services:`n  platform:`n    image: local/energy-ops:20261203-delivery`n    ports:`n      - '11950:10950'`n"
Assert ((Enable-ReminderSchedule $missing '').Contains("    environment:`n      EO_REMINDER_CHECK_SECS: `"1800`"")) 'Missing environment not inserted'
$list="services:`n  platform:`n    environment:`n      - KEEP=original`n      - EO_REMINDER_CHECK_SECS=0`n"
Assert ((Enable-ReminderSchedule $list '0').Contains('- EO_REMINDER_CHECK_SECS=1800')) 'List environment not updated'
$withoutKey=$map.Replace("      EO_REMINDER_CHECK_SECS: '0'`n",'')
Assert ((Enable-ReminderSchedule $withoutKey '').Contains('      EO_REMINDER_CHECK_SECS: "1800"')) 'Missing key not inserted'
$failed=$false;try{Enable-ReminderSchedule $map '-1'|Out-Null}catch{$failed=$true};Assert $failed 'Negative interval must fail safely'
$failed=$false;try{Enable-ReminderSchedule $map.Replace('  platform:','  "platform":') '0'|Out-Null}catch{$failed=$true};Assert $failed 'Unsupported layout must fail safely'
$empty="services:`n  platform:`n    environment:`n    ports:`n      - '11950:10950'`n"
Assert ((Enable-ReminderSchedule $empty '').Contains("    environment:`n      EO_REMINDER_CHECK_SECS: `"1800`"`n    ports:")) 'Empty environment must keep child indentation'
$again=Enable-ReminderSchedule $updated '1800';Assert ($again -ceq $updated) 'Update is not idempotent'

Write-Host 'RELEASE CONFIG TESTS PASSED: map/list/missing/custom/other-service/invalid/layout/empty/idempotent'
