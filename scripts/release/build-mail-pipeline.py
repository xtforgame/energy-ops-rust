"""Build a tool-only update; never include credentials, profiles or processing state."""
from pathlib import Path
import hashlib, json, sys, zipfile
repo = Path(__file__).resolve().parents[2]
dest = Path(sys.argv[1])
dest.mkdir(parents=True, exist_ok=False)
names = ['Start.ps1','Start.cmd','Collect-And-Import.ps1','pipeline.mjs','process-lock.mjs','ingest-folder.mjs','form-fields.generated.mjs','platform-archive.mjs','share-archive.mjs','pdf-station-label.generated.mjs','Install-Unified.ps1']
for name in names:
    data = (repo / 'scripts/mail-intake' / name).read_text(encoding='utf-8-sig')
    (dest / name).write_text(data, encoding='utf-8-sig' if name.endswith('.ps1') else 'utf-8')
(dest / 'START-HERE.md').write_text('''# 收信與上傳整合更新
1. 在舊收信、上傳視窗按 Ctrl+C 停止；若原收信排程執行中，先停止該排程。
2. PowerShell 切至本資料夾，執行 `powershell -NoProfile -ExecutionPolicy Bypass -File .\\Install-Unified.ps1`。
3. 照舊開 OutlookWeb 資料夾的 Start.bat 或 Start.cmd，按 Enter 持續收信與上傳；選 1 只跑一次。
4. 到平台「我的工作」核對待辦，或由「送件」查看每份來源。此工具不審核、不送 EasyFlow。

不需重裝平台，不含 R3 平台更新；請先完成既有平台更新。保留原 Credentials.ps1、platform.private.json、Outlook 設定、登入、附件與去重紀錄。
每輪問題信仍保留重試；已下載附件會繼續上傳；上傳失敗留在原處，下輪續處理。
最近結果：原上傳狀態目錄的 pipeline-last-run.txt / .json（預設 C:\\EnergyOps\\PlatformIntake）。
原 EnergyOps-OutlookWeb 登入排程若已存在，改接整合入口並保留原觸發設定；不會立即啟動。沒有原排程時仍用 Start 啟動。
不要同時開原 Menu.ps1 的獨立巡檢與新整合入口。更新前會備份被替換的入口與程式。
自訂位置可傳 -IntakeDirectory、-CollectorDirectory；自訂狀態目錄可在更新後、啟動前編輯原上傳目錄 pipeline-config.json。
本地已測失敗恢復、去重與更新保留；客戶 Outlook 登入與真實收信需更新後跑一輪確認。
''',encoding='utf-8-sig')
entries=[{'path':p.name,'sha256':hashlib.sha256(p.read_bytes()).hexdigest()} for p in sorted(dest.iterdir())]
(dest/'checksums.json').write_text(json.dumps(entries,ensure_ascii=False,indent=2),encoding='utf-8-sig')
with zipfile.ZipFile(dest.with_suffix('.zip'),'w',zipfile.ZIP_DEFLATED) as z:
    for p in dest.iterdir(): z.write(p,p.relative_to(dest.parent))
print(dest.with_suffix('.zip'))
