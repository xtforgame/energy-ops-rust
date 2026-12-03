最新狀態：請先讀 [2026-12-03 本地交付補強與驗證](../../docs/2026-12-03-本地交付補強與驗證.md)。下列 12/02 紀錄保留作為歷史，不代表目前程式狀態。自動任務已接入，遠端整套流程仍待驗證。

# EF 交接工具：租金CSV與登入開表單（2026-12-02）

## 已完成
- 電費付款、開票的既有CSV解析與欄位對照；新增租金付款CSV匯出與同一解析器對接。
- 平台 RentPaymentPreview 新增「下載租金付款 CSV」，有未保存修改時不能下載。2026-12-02已透過R3_CSV增量部署遠端，使用者已下載。
- rental-csv.generated.mjs 由平台同一個 rentalCsv.ts 編譯，沒有第二套租金算法。更新來源後執行 node scripts/ef-automation/build-rental.mjs。
- session.mjs 使用提供的三個XPath登入，再點實際採集的 ODMSS001/ODMSS002 選單文字；等待指定form路徑與公司欄位出現。
- 每次啟動開獨立browser context，付款/開票不共用cookie。只登入與開表單，不儲存或送出。

## 遠端開空白表單
雙擊 Start-EF.cmd，指定原本 EnergyOps_EF_Collector_20261201 目錄，選付款或開票，輸入該表單EF帳密。
沿用採集包Node與Playwright，以及系統Edge，不需要另裝npm。未內建EF帳密，也不使用平台admin帳密。
本工具會開新瀏覽器登入。若需驗證碼或選單未展開會停止，按Enter前保留畫面供檢查。

## 本地CSV檢查
node cli.mjs application.csv manifest.json output-directory
manifest.csvSha256需與CSV一致，files需提供平台附件id、相對path與sha256。只輸出對照報告，不自動填入真實EF。

## 驗證界線
麻豆台南金聯本地平台實際租金資料12982元，使用同一平台匯出函式產出CSV，再讀取核對與模擬填寫。
這次不是重算合約正確性；測的是平台結果是否完整傳遞。原資料缺申請人/部門/付款日仍保留缺值。
已驗證附件1份，不等於整套租約/發票/計算表備件齊全。
登入測試包含兩帳號隔離、正確開單、錯誤登入停止；真實EF自動開表尚未通過；初次成功訊息有人工介入，後續導航修補能點入口但未確認正確載入。
付款摘要、費用說明、廠商、總額、指定日期、憑證補充文字與附件入口見 REMOTE-CAPTURE.md。
mock-fill 僅允許本地模擬表單，canRunLive仍為false；正式核准任務/資料版本檢查與回寫平台尚未接通。

## 開發檢查
node --test scripts/ef-automation/tests/*.test.mjs
前端 rentalCsv / rentApplication / rentDocuments 測試，以及TypeScript與Vite建置。
session測試在目前工作區沿用ef-field-collector套件；可執行套件本身不需要測試用依賴。

## 12/02 晚間交接
詳見 docs/2026-12-02-收信到EasyFlow完整流程與遠端交接.md。session.mjs 已含現場貼上的選單修補，仍待遠端續測，不能宣稱自動開表完成。
