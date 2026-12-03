平台 EF 自動任務 API 更新（2026-12-03）
用途：修正現有 EF 工具選 3 出現 PLATFORM_UPDATE_REQUIRED。
前置版本：local/energy-ops:20261202-r3-csv，或先前的 20261203-ef-tasks。
只更新平台後端與必要資料庫結構；不重裝 EF 工具、不更動登入／去重紀錄。

1. 暫停收信上傳工具、EF 工具及平台資料操作。
2. 本資料夾解壓到遠端桌面，執行：
Set-Location "$env:USERPROFILE\Desktop\EnergyOps_Platform_EF_API_20261203"
Unblock-File -LiteralPath '.\Update-Windows.ps1'
.\Update-Windows.ps1 -Action check -Org 1
.\Update-Windows.ps1 -Action update -Org 1
.\Update-Windows.ps1 -Action verify -Org 1
每一步成功才執行下一步。有錯誤先停下，保留完整訊息。
3. verify 應出現 EF TASK API PASSED。
4. 使用原工具：
Set-Location "$env:USERPROFILE\Desktop\EnergyOps_EF_Preflight_20261202"
& '.\Start-EF.ps1'
執行環境路徑按 Enter；模式輸入 3。

測試：更新後完成一張電費單的校對與審核，確認工具取得任務。
租金任務需確認租金資料，和電費單任務分開。
歷史已核准資料不會全部自動重新送到 EF；沒有新任務時等待是正常的。
工具仍停在送出前。EF 畫面、明細和附件須在遠端實測，不代表這次 API 驗證已全部通過。

保留原資料庫、檔案儲存、設定、連接埠和帳密。
更新時會備份 compose.yaml 和 database.dump 至 C:\EnergyOps\Package\backups\ef-tasks-時間。
若啟動失敗會嘗試還原舊 compose 啟動；資料庫結構升級不會自動倒退。
不要刪除 worker-state 或 credential.xml，不用安裝其他 Worker。

本次驗證：
PASS 最新後端離線編譯與本包 Docker image 建置。
PASS 兩項任務測試：審核入列、去重、領取互斥、組織隔離。
PASS 一項租金確認與附件 metadata 回歸測試。
PASS 本包 image 實際啟動、health、登入及 GET ef-tasks 回傳 items 陣列。
PASS PowerShell 更新腳本語法檢查。
NOT RUN 客戶 WSL 執行本包、真實 EF 完整填表／多筆明細／附件遠端驗收。