import base64, hashlib, pathlib, zipfile
root = pathlib.Path(__file__).resolve().parents[2]
out = root.parent / 'deliverables' / 'EnergyOps_EF_Handoff_20261208_R1'
out.mkdir(parents=True, exist_ok=True)
names = ['operator-handoff.mjs', 'task-worker.mjs']
entries = []
for name in names:
    data = (root / 'scripts/ef-automation' / name).read_bytes()
    entries.append("@{Name='%s';Hash='%s';Data='%s'}" % (name, hashlib.sha256(data).hexdigest(), base64.b64encode(data).decode()))
script = r'''param([string]$TargetDirectory = "$env:USERPROFILE\Desktop\EnergyOps_EF_Preflight_20261202")
$ErrorActionPreference='Stop'
$target=(Resolve-Path -LiteralPath $TargetDirectory).Path
if(!(Test-Path -LiteralPath (Join-Path $target 'worker-config.json'))){throw 'Existing worker config not found. No changes made.'}
$active=@(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object {$_.CommandLine -like '*task-worker.mjs*' -and $_.CommandLine -like ('*'+$target+'*')})
if($active.Count){throw 'EF worker is running. Close its current form and stop the worker before updating. No changes made.'}
$payload=@(__PAYLOAD__)
foreach($item in $payload){
 $bytes=[Convert]::FromBase64String($item.Data)
 $sha=[Security.Cryptography.SHA256]::Create()
 try{$hash=([BitConverter]::ToString($sha.ComputeHash($bytes))).Replace('-','').ToLowerInvariant()}finally{$sha.Dispose()}
 if($hash -ne $item.Hash){throw 'Patch checksum mismatch. No changes made.'}
}
$backup=Join-Path $target ('backup-before-handoff-'+(Get-Date -Format 'yyyyMMdd-HHmmss')+'-'+[guid]::NewGuid().ToString('N').Substring(0,6))
New-Item -ItemType Directory -Path $backup | Out-Null
foreach($item in $payload){
 $dest=Join-Path $target $item.Name
 if(Test-Path -LiteralPath $dest){Copy-Item -LiteralPath $dest -Destination (Join-Path $backup $item.Name)}
}
foreach($item in $payload){[IO.File]::WriteAllBytes((Join-Path $target $item.Name),[Convert]::FromBase64String($item.Data))}
Write-Host "UPDATE OK: $target"
Write-Host "BACKUP: $backup"
Write-Host 'Credentials, config, task records retained. No worker started. No EF save or submit.'
'''.replace('__PAYLOAD__', ',\n'.join(entries))
(out / 'Update-EF-Handoff.ps1').write_text(script, encoding='utf-8-sig')
(out / 'README.txt').write_text('EF 關閉與交接補丁\n只更新原 EF 工具，不更新平台。\n先確保舊 EF 工具已停止，再執行 Update-EF-Handoff.ps1。\n開原本 Start-EF.ps1，選 3。填完後在「EF 填表控制」分頁核對、勾選，再按繼續或暫停。\n未儲存內容可能消失；工具不儲存、不送出。若直接關閉視窗或異常斷線，不會自動認定交接完成。\n本地 31 項 EF 測試通過；真實 EF 視窗關閉仍須遠端驗證。\n', encoding='utf-8-sig')
with zipfile.ZipFile(out.with_suffix('.zip'), 'w', zipfile.ZIP_DEFLATED) as z:
    for f in out.iterdir(): z.write(f, out.name+'/'+f.name)
print(out)
