# 2026 年 12 月 12 日整合更新 R1

適用已安裝 12 月 11 日 R4、R5、R6 的原電腦，須保留原本的 12 月 2 日基底映像、平台、收信工具、EF 工具與執行環境。本包含先前原件修正，請用公司核准的內部路徑傳送。不要將資料包公開。

1. 以原安裝帳號登入，確認平台可開啟。暫停收信、上傳與使用者操作，等 EF 在途申請處理完，再停止 EF 背景工作。核對佇列，更新完成後核准且齊備的任務會自動送出至 EF 主管審核。
2. 解壓至桌面，開 Windows PowerShell。

~~~powershell
Set-Location "$env:USERPROFILE\Desktop\EnergyOps_Delivery_Update_20261212_R1"
Get-ChildItem -LiteralPath . -Filter '*.ps1' -Recurse | Unblock-File
powershell -NoProfile -ExecutionPolicy Bypass -File .\Update-All.ps1
~~~

3. 看到 ALL UPDATED 後按 Ctrl+F5。確認原單與附件、公司及案場可查，reports 下 rent-rules-recheck.json 應無 errors 且動作均為 unchanged。核對大內頭社年合計 357,000 元，11 月含推算尾差，已登錄的月份不重送。請勿用歷史付款作為新申請送出。
4. 若有錯誤請保留 reports 與安裝路徑下的 backups，暫停寫入及 EF。請勿重建資料庫或刪除原工具。不同於已知版本的人工修改須核對後再更新。103 筆為累積核對範圍，並非要新增 103 筆。
5. 更新後確認 EF 排程及收信工具。實際內網、信箱、公槽和 EF 回執須於雲豹環境驗證。
