param([Parameter(Mandatory=$true)][string]$Destination)
$ErrorActionPreference='Stop'
$repo=(Resolve-Path (Join-Path $PSScriptRoot '../../..')).Path
$dist=Join-Path $repo 'web/dist'
if(!(Test-Path (Join-Path $dist 'index.html'))){throw 'Run npm run build in web first.'}
if(Test-Path -LiteralPath $Destination){throw 'Destination must be a new directory.'}
$package=New-Item -ItemType Directory -Path $Destination
foreach($name in @('Update-Windows.ps1','Dockerfile','部署說明.txt','VERIFICATION.txt')){
 Copy-Item -LiteralPath (Join-Path $PSScriptRoot $name) -Destination $package.FullName
}
Copy-Item -LiteralPath $dist -Destination (Join-Path $package.FullName 'web') -Recurse
[IO.File]::WriteAllText((Join-Path $package.FullName '.dockerignore'),"reports/`n",[Text.UTF8Encoding]::new($false))
[IO.File]::WriteAllText((Join-Path $package.FullName 'web/release-info.json'),'{"release":"20261202-r3-csv","base":"20261127-r3","change":"rental-payment-csv"}',[Text.UTF8Encoding]::new($false))
$entries=@(Get-ChildItem -LiteralPath $package.FullName -Recurse -File | ForEach-Object {
 @{path=$_.FullName.Substring($package.FullName.Length+1).Replace('\','/');sha256=(Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLower()}
})
$json=ConvertTo-Json -InputObject $entries -Depth 5
$ascii=[regex]::Replace($json,'[^\x00-\x7F]',{param($m) '\u'+([int][char]$m.Value).ToString('x4')})
[IO.File]::WriteAllText((Join-Path $package.FullName 'checksums.json'),$ascii,[Text.UTF8Encoding]::new($false))
if(Test-Path -LiteralPath ($package.FullName+'.zip')){throw 'ZIP already exists; choose another destination.'}
Compress-Archive -Path (Join-Path $package.FullName '*') -DestinationPath ($package.FullName+'.zip')
Write-Host ('Package: '+$package.FullName+'.zip')
