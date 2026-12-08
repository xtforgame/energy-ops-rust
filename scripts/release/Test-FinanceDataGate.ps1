param([string]$UpdaterPath)
$ErrorActionPreference='Stop'
$tokens=$null;$errors=$null
$ast=[Management.Automation.Language.Parser]::ParseFile($UpdaterPath,[ref]$tokens,[ref]$errors)
if($errors.Count){throw 'Updater parse failed'}
$gate=$ast.Find({param($n) $n -is [Management.Automation.Language.IfStatementAst] -and $n.Extent.Text.StartsWith('if($before -ne $after)')},$true)
if(!$gate){throw 'Missing business inventory gate'}
$before='bill|6|original';$after='bill|6|changed'
$stopped=$false
try{Invoke-Expression $gate.Extent.Text}catch{$stopped=$true}
if(!$stopped){throw 'FAIL: changed business data allows Update-All to continue and start EF'}
$after=$before
Invoke-Expression $gate.Extent.Text
Write-Host 'PASS: business data difference stops update; unchanged data proceeds.'
