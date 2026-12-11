# R6 原件修復整合更新（2026-12-11）

## 本包用途
在已安裝 EnergyOps 的遠端電腦更新程式、原件證據與已確認規則。包含 R5 與 R4 的平台、EF、收信、歸檔與案場電號驗證更新；不需要先裝 R4 或 R5。沿用既有登入、附件、去重紀錄、EF 任務紀錄及公槽設定。

## 更新步驟
1. 請 IT 把整包解壓縮到桌面，資料夾名保留 EnergyOps_Delivery_Update_20261211_R6。
2. 暫停收信／上傳與 EF 背景工作。已開啟的 EF 表單先處理完；不要強制中斷正在送出的申請。
3. 用原本安裝帳號開 PowerShell，執行：

```powershell
Set-Location "$env:USERPROFILE\Desktop\EnergyOps_Delivery_Update_20261211_R6"
Get-ChildItem -LiteralPath . -Filter '*.ps1' -Recurse | Unblock-File
powershell -NoProfile -ExecutionPolicy Bypass -File .\Update-All.ps1
```

4. 必須看到 ALL UPDATED。規則衝突或原件對應不唯一時會停下並留下 reports，不會覆寫人工修改；請提供錯誤文字，不要重建資料庫。
5. 瀏覽器 Ctrl+F5。測試帳號、案場與原單仍在。原件附件匯入後均會下載核對 SHA256。
6. EF 沿用已獲同意的「審核後填表並送出、交主管審核」模式；更新後背景工作會啟動。測試時不要核准不打算送到 EF 的單據。

## 驗證及仍有限制的部分
詳見包內 SOURCE-AUDIT.md。北港已完成兩電號合成一張51,701元租金任務、附件雜湊、實際平台HTML及本地EF明細驗證。四案歷史付款日、單號由資產表補入；歷史資料不重新送出EF。保留原租約及來源附件。

歷史付款紀錄匯入不是重新建立付款，程式不自動重審歷史單據。本包不代表客戶EF端實際送出驗收通過。蘇澳既有租約截圖的原檔關聯仍未完成；不能宣稱它的EF附件齊全。公司代碼等外部確認另列於SOURCE-AUDIT.md，與程式修復分開。

更新仍保留既有資料、登入、人工修改與去重紀錄；資料不符會留下reports並停止，不要刪除資料庫或重傳全部單據。
