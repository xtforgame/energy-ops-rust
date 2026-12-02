# R3 租金CSV增量包來源

前置：客戶已安裝 `local/energy-ops:20261127-r3`，本包只替換前端。

在repo的web目錄執行 `npm ci`（首次建置）與 `npm run build`，回repo根目錄執行：

```powershell
.\scripts\releases\20261202-r3-csv\Build-Package.ps1 -Destination C:\Temp\EnergyOps_R3_CSV_New
```

目的資料夾必須不存在。建置者需要Node與前端依賴；客戶套用更新不需要下載npm套件。
只在本次提交/相容R3前端版本建置；不要將未驗證的新前端任意覆蓋R3後端。

校驗清單使用ASCII Unicode escape；更新程式明確以UTF-8讀取，避免Windows PowerShell 5.1讀中文檔名亂碼。
附帶VERIFICATION記錄的是2026-12-02測試，不代表每次重新打包已再次驗證。
客戶現場只已修manifest編碼；本repo腳本另明確指定UTF-8。CSV包不修改後端、OCR或導入資料庫。
