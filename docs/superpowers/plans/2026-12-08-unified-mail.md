# 收信與上傳單一入口

使用者已同意：一個入口、自動下載後上傳、一份結果、保留兩段去重與失敗重試；不自動審核。

1. 在既有 mail-intake 增加 pipeline.mjs，依序呼叫原收信 CLI run 與 ingestFolder，不重寫下載器。
2. 測試收信部分失敗仍上傳、平台失敗保留待重試、舊報告不可誤報、重複啟動阻擋及死程序鎖恢復。
3. Start.ps1 預設啟動整合巡檢，保存非機密路徑設定；維護選單僅登入、診斷、設定。
4. 安裝小包更新原 intake 目錄，原 OutlookWeb Start.cmd/Start.bat 導向同一入口；原檔備份，原資料/profile/config/private credentials 均保留。
5. 若有指向原 collector 的登入排程，備份並改成整合入口；不強制終止正在操作的舊程序。
6. 本地測試兩段回復及實際平台匯入，驗證更新包重跑與檔案雜湊，提交與交付。
