# 公槽歸檔（2026/12/07）

沿用原收件上傳工具 Start.cmd，選 1 單次或 3 每 30 分鐘。每輪先上傳，完成後獨立處理歸檔；不審核、不送 EF。未設定或 disabled 時不碰公槽。

## 設定

安裝後，原工具內的 archive-config.json 預設停用。拿到實際路徑與月份規則後：

```powershell
Set-Location "$env:USERPROFILE\Desktop\EnergyOps_PlatformIntake_20261202_Private"
.\Set-Archive.ps1 -Root '\\伺服器\共用\案場電費單據' -DateField billingPeriodEnd -YearFormat gregorian
```

上例路徑是示意，billingPeriodEnd 不是替客戶確認的規則。可選 billingPeriodStart（計費起日）、billingPeriodEnd（計費迄日）、issuedAt（開立日期）；年格式 gregorian 西元、roc 民國。月份固定兩位數 01～12；客戶若既有資料夾用「10月」等命名，須先對齊格式，不能直接啟用建立另一套。根目錄必須已存在；工具不建立公槽根、不設定帳密、也不替使用者掛磁碟。建議 UNC 路徑，不依賴登入時才出現的 X:。

停用：`.\Set-Archive.ps1 -Disable`。只停歸檔，上傳照常。

## 自動流程與資料依據

- 僅處理此 intake 狀態中已完成辨識的原 PDF，包含先前匯入的檔案。每輪讀取當前平台 bill detail 與 EasyFlow application。
- 單據須已校對（reviewStatus=reviewed），且有確定案場、公司、單別與選定日期。公司取平台 application 的 companyName，案場取 bill.station.name；不從檔名猜電號、公司或日期。
- 台電：台電電費單/年/月/公司/原檔名.pdf。
- 轉供：轉供電費單/公司/案場/年/月/原檔名.pdf。平台 retailerSale 歸此類，包含其他購電公司，不只天能；押金、租金計算表等不硬歸入電費單。
- 一份 PDF 若拆出不同案場或不同歸檔目錄，列 mixed_pdf_requires_split 待拆分；不把整份原件任意歸到第一個案場。
- 原始下載收據提供唯一原檔名時沿用收據名；否則沿用首次上傳檔名。非法 Windows 檔名不偷改，列待處理。
- 同分類目錄內按 SHA-256 比對現有 PDF，相同內容即使改名也不複製。同名不同內容存 _同名不同內容/完整雜湊/原檔名.pdf 並提示核對，既有檔案不覆寫、不刪除。跨分類不合併不同業務歸檔。
- 本地來源一直保留；雜湊與目的檔案核對完成才記成功。已成功檔案的分類若後來修改，只提示人工核對，不自動搬走舊檔。

## 離線與恢復

公槽不存在、權限不足或寫入逾時，記待重試；30 分鐘起退避到最多 6 小時，下輪到期再試。檔案操作隔離在子程序，預設 30 秒逾時終止；整輪歸檔最多約 2 分鐘加最後一筆操作，不阻止既已完成的上傳，也不自動重傳平台。

狀態在既有 StateDirectory 下 archive/：
- archive-state.json：成功與重試記錄。
- archive-last-run.txt：可直接閱讀的結果及下次重試時間。
- archive-last-run.json：詳細診斷。上層 last-run.json 也有 archive_summary。

正常關閉重開會沿用狀態。若斷電留下 scan.lock 或 archive.lock，須先確認沒有程序執行再清理殘留鎖，不刪除 state.json 或 archive-state.json；不以清空狀態處理重複問題。複製中斷留下不同雜湊的目的檔會保留並隔離/報錯，不自動刪除可能由他人建立的檔案。

## 驗證界線

本機資料夾、隔離子程序與模擬平台 API 已測；不是雲豹 SMB 權限或長期穩定性驗收。目前不掃描公槽舊檔匯入，不處理只從平台網頁手動上傳且未在 intake 狀態中的單據，也不將租約/EF 表單歸檔到上述電費目錄。
