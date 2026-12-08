# 12/08 R1 財務展示更新

## 本次行為

- 有已辨識收入就顯示來源收入及已算出租金；不再誤寫「缺少試算收入」。零元仍是有效來源。
- 結算期不完整時保留單張試算，整期應付款保持未結算。已知結算起訖則列出缺少的台電／轉供期間；未知起訖則明說先確認結算期間，不假設月份或分攤。
- 財務預覽先顯示金額與下一步，詳細設定和附件依據可展開；下載的表單採相同內容。
- 開票預設 JVSS01／J05000，付款及租金預設 JVSS02／J03102；既有明確案場設定、已存表單優先，付款日不虛構。

## 適用安裝與保留內容

本包包含 12/07 R2 公槽歸檔整合功能、原 EF／匯入工具及背景啟動，並更新財務預覽。
適用原 C:\EnergyOps\Package、WSL EnergyOps、組織 1；可由 12/07 R1 或 R2 更新。
仍依賴既有 local/energy-ops:20261202-r3-csv 基礎映像，不是新機完整安裝包。
不重建資料庫、不重匯大表；保留帳密、附件、公司／案場／租金資料與工具去重紀錄。本包不含客戶資料。
沿用已安裝 OCR，這次沒有 OCR 或收信下載器更新。EF 保持停在送出前。

## 遠端更新步驟

1. 請 IT 將 ZIP 放入遠端並解壓縮到桌面。停止收信／匯入與 EF 工具，暫停平台操作。保留平台背景啟動排程。
2. 使用原 Windows 帳號，在 PowerShell 貼上：

```powershell
$ErrorActionPreference = 'Stop'
Set-Location "$env:USERPROFILE\Desktop\EnergyOps_Delivery_Update_20261208_R1"
Get-ChildItem -LiteralPath . -Filter '*.ps1' -File -Recurse | Unblock-File
.\Update-All.ps1
```

依序檢查、備份資料庫、離線更新平台、驗證登入及 API，再更新原工具與背景排程。錯誤會停止；請保留完整訊息。
原工具不在預設桌面位置時，可用 Update-All 的 -IntakeDirectory 與 -EfDirectory 指定原目錄，無須重新安裝。
如 Windows 剛開機，先登入原帳號等背景平台啟動；拒絕連線時先確認 EnergyOps-Platform-KeepAlive 狀態，不要重複更新。

## 更新後展示檢查

```powershell
.\Update-Windows.ps1 -Action verify
Start-Process 'http://127.0.0.1:11950'
```

瀏覽器 Ctrl+F5，從「送件」開原電費單，檢查開票與地主租金預覽。
本次可直接用原立法院單據驗證，不需重複上傳：開票 127,848 元；單張租金試算 19,292.2632 元（未進位）；申請人與部門自動帶入。
這案每六個月結算但尚缺本期起訖，租金應顯示「整期尚未結算」，不可示範成已可付款。
若遠端有明確儲存的承辦欄位則保留其值，不能用展示預設蓋掉正式資料。
需要展示 EF 自動填表時，開原 Start-EF.ps1 選 3，再用資料齊全且審核通過的案例；工具不儲存、不送出申請。

## 本地驗證與範圍

相關測試：domain 16、energy 31、前端 18，共 65 項。前端使用 web 的 Vitest 設定；repo 根目錄直接跑不會載入 DOM 測試環境。
真實立法院 PDF 重新上傳、OCR、電號對案場、兩份預覽與下載內容已核對，未人工補假日期或整期收入。
遠端套用與 EF 實站填表仍需更新後現場核對，包內不宣稱已代為部署遠端。
更新自動備份在 C:\EnergyOps\Package\backups\delivery-時間；既有業務資料指紋會前後核對。
