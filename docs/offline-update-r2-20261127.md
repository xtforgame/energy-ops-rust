# 離線更新 R2 與 migration 相容修正

基底：17362e3。目標是保留現有資料，支援原20261104安裝及後續已有109／111 migration的資料庫。

## 問題與修正

109曾發布混合換行／LF／CRLF，111曾發布LF與CRLF；內容正規化後相同，但SQLx SHA384校驗不同。DatabasePlugin只允許已核對的這幾個雜湊組合，在記憶體中採用舊庫已記錄的checksum執行SQLx驗證，不更新`_sqlx_migrations`、不跳過migration，也不接受任意checksum。

`.gitattributes`固定migrations為歷史部署使用的CRLF，避免不同平台checkout產生新的差異。未來SQL變更應另建migration，不能改既有SQL再加入白名單。

## 更新工具

`scripts/offline-update`是交付包工具的來源，執行時須與離線映像、migration-allowlist、SHA256SUMS、data及tools一起封裝，不能只複製一支腳本就執行。

- check：包校驗、舊庫migration校驗與既有卷確認。
- update：只更新原compose的平台/OCR映像；停寫後備份DB、附件、OCR、設定及舊映像，不刪卷或重建空庫。
- rollback：驗備份與資料卷身份，先另存當前狀態，再還原指定備份；回復後的更新期間新資料保留於pre-rollback備份，不自動合併。
- master/rules/core：指定組織、先預演後匯入。rules遇人工變動／來源衝突停止；core套用前重新驗planHash。

Windows路徑透過wsl --exec傳遞。Docker Desktop可能把備份路徑轉為bind-mount別名，回復依校驗過的volume身份辨識，不使用不可靠的字串路徑前綴。

## 驗證邊界

本地Windows PowerShell→Ubuntu WSL→Docker執行交付腳本；未操作客戶遠端。升級及回復使用獨立compose專案與資料庫副本。測試包含原20261104真實PDF、已含109/111的舊庫、未知checksum拒絕、既有帳號／單據／附件／規則／合約／完成審核紀錄的資料比對。完整結果以交付包「驗證結果與限制.md」為準。

業務未完成項目不因更新包驗證成功而改成完成，特別是小港付款函自動匯入、部分案場租金資料、EF RPA與客戶排程環境。
