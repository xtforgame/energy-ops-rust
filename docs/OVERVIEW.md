# energy-ops-rust 說明文件

雲豹能源的營運租戶後台：把散在 Excel 的地主、案場、合約、台電電費單、分潤收進系統，
兩條主線：
- 電費：收信或上傳 → 辨識 → 校對 → 財務審核 → EasyFlow（EF）付款申請／開票 → 歸檔；
- 租金：主檔與租金規則 → 週期試算 → 租金審核組確認 → EF 付款申請。

這個 repo 是 Rust 版：後端是單一 binary，外部只依賴 Postgres 與 MinIO；前端是 Vite＋React（react-admin＋MUI）。
另外有三個 Windows 端工具：Outlook 收信、EF 自動化、安全入口；還有離線更新整合包。

狀態（2026-12-15，程式基準 `d0e73ca`；前端 2026-12-16 再更新兩批，見第 6-1 節）：已交付客戶主機，用整合更新包持續更新。migration 到 `0118`。
最新一輪的變更見 [2026-12-15-系統架構與規則更新總覽.md](2026-12-15-系統架構與規則更新總覽.md)；端點見 [API-ENERGY.md](API-ENERGY.md)。

> 下面第 1～8 節中，沒有另外標日期的內容寫於 2026-11-04 移植完成時，架構部分仍然有效。2026-12 的增量集中在第 3-1 節、第 5 節增補、第 6-1 節（12/16 前端改版）、第 10 節導覽。

---

## 1. 從哪裡來

| 範圍 | 規格來源 |
|---|---|
| 能源業務（端點、資料表、規則） | App 5（Supabase 版，最新規格），commit `85631c6` |
| 多組織、RBAC、登入、邀請 | az repo master 的 Multitenancy／Rbac／Authn／TenantConsole plugin |
| 能源原版與設計文件、e2e crawler | az repo `feat-tenant-console-route-transition`（`0afe402aba`） |
| RBAC 管理頁 | az repo raadmin5 |

細節與 fixture 的 sha256 在 `PROVENANCE.md`；當初的調研與決定在 `docs/PLAN.md`。

## 2. 起服務

```sh
docker compose up -d            # Postgres 18（56432）＋MinIO（56900，console 56901）
./dev-run.sh --demo             # 後端 :10950 ＋ 前端 :5190，灌示範資料
cargo run -- fake-tpr 18080     # （另開）假的辨識服務；再以 EO_TPR_URL=http://127.0.0.1:18080 起後端
```

本機開發帳號：超級使用者由 `EO_BOOTSTRAP_ADMIN_USER`／`EO_BOOTSTRAP_ADMIN_PASSWORD` 建立；`--demo` 會建一個示範組織，裡面有管理員、承辦、主管、高層、財務、會計、唯讀等角色帳號（定義在 `crates/eo-energy/src/demo_seed.rs`）。本文件不列密碼。

正式部署：`cargo build --release`，設定 `.env.example` 列的環境變數，`EO_WEB_DIR` 指到 `web/dist`（`cd web && npm run build`），
啟動時自動套 migration、寫 RBAC seed、建 bucket。

## 3. 架構

```
src/                 組裝根：build_system（註冊 plugin）、configure_app、binary
crates/eo-domain     純邏輯，不碰 IO
crates/eo-platform   plugin 框架與平台
crates/eo-energy     能源 plugin
migrations/          sqlx migration（編進 binary）
web/                 前端（Vite＋React 19＋react-admin＋MUI）
tests/               整合測試（每條自己開一個資料庫）
scripts/             交付與維運工具（見 3-1）
integrations/        OCR 與遠端更新的整合資料
```

## 3-1. 2026-12 現行部署架構

```
使用者瀏覽器 ──HTTPS 443──▶ 安全入口（scripts/secure-access，Entra 登入）──▶ Rust 後端（只聽本機）──▶ Postgres／MinIO
                                  ▲ mTLS（本機）                                   │
             收信工具（scripts/mail-intake）／EF 自動化（scripts/ef-automation）        └─▶ 外部辨識服務（EO_TPR_URL）
```

| 元件 | 位置 | 說明 |
|---|---|---|
| 安全入口（12-15 起） | `scripts/secure-access/` | HTTPS 入口與 Microsoft Entra OIDC 登入。後端設 `EO_GATEWAY_KEY` 後只信任入口簽的 `x-eo-proof`，舊帳密登入停用。收信與 EF 兩個工具各用一張 mTLS 服務憑證，入口依路由白名單限縮可呼叫的端點。沒設這把金鑰時沿用帳密 session。 |
| 收信工具 | `scripts/mail-intake/` | Outlook 收信 → 建收件批次、上傳原檔、送辨識；回報 `mail-source`（郵件 id 與收信日），供租金付款日與天能預計收款日使用。 |
| EF 自動化 | `scripts/ef-automation/` | 領取 `ef-tasks`，用瀏覽器填 EasyFlow 付款申請或開票單，已核准的可以自動送出（12-11 起）。送出結果分成 `submitted`／`submission_unknown`／`needs_attention` 等狀態保存。 |
| 歸檔 | `ingest/archive.rs`＋工具端 | 依通知月份與公司資料夾把 PDF 歸到公槽；受保護的 PDF 存加註副本並回報雜湊。 |
| 離線更新整合包 | `scripts/offline-update/`、`scripts/release/`、`scripts/windows/` | 客戶主機離線升級：預檢、套用、核對租金匯入結果、失敗回復。 |
| 資料匯入與核對 | `scripts/data-import/` | 核心大表、租金資料包、公司代碼、原件核對腳本。原件與快照只放本地，不進 repo。 |


- **plugin**：照 ryxis-core 的 azldi。每個 plugin 實作 `AppPlugin`：`configure_routes`、`on_start`、`on_destroy`、`rbac_seeds`。
  依賴與順序用 `deps`／`run_before` 宣告，開機時拓撲排序。`/health` 列出實際註冊的全部路由。
- **型別閘**：handler 拿到 `OrgAccess`（組織）、`ProjectAccess`、`ResourceAccess`、`ExecutionAccess`（流程單可視度）的唯一路是判權函式；
  資料存取函式都收這些型別、從它取組織條件。漏判權或漏組織條件編不過。
- **交易**：業務變更與稽核寫在同一個交易（稽核寫不進去整筆回滾）；授權變更用 `Rbac::commit` 提交後才讓權限快取失效。
- **時間**：一律取 `core.clock`（測試可快轉）；「今天」以台灣時間計。
- **依賴方向**：`tests/layer_guard.rs` 守住 eo-domain 不碰 IO、eo-platform 不依賴 eo-energy。

## 4. 平台功能（eo-platform）

| plugin | 內容 |
|---|---|
| database／storage／health／static_web | 連線池與 migration、MinIO（自寫 SigV4，含 presign）、健康檢查、供應前端（SPA fallback） |
| authn | 帳密登入（bcrypt cost 10，與 az 原版互通）、DB 存的 session token（cookie `eo_session` 或 Bearer）、閒置 14 天滑動、絕對 183 天、登出即失效、註冊需憑邀請 |
| user | 個人資料、改密碼（撤其他 session）、超級使用者的帳號管理 |
| multitenancy | 組織、專案（每個組織一個 lobby）、個人組織、成員、邀請（組織／專案入口、preset、token、未註冊者先註冊再接受） |
| rbac | permission（simple／complex）、角色、三層 scope 授權、超級使用者、行程內快取、seed 收集與驗證、自訂角色與 permission（可屬於某組織）、最後一位管理者防呆、`/me/permissions` 等 |

平台權限：`platform:rbac:manage`（萬能鑰匙，所有閘都接受）、`platform:org:manage`、`platform:member:manage`、`platform:project:manage`；
角色 `platform:org-admin`（建組織者自動持有）、`platform:project-admin`。

## 5. 能源功能（eo-energy，前綴 `/api/v1/orgs/{orgId}/energy`）

| 模組 | 內容 |
|---|---|
| audit | 56 種事件 registry（payload 白名單、severity）、寫入與查詢 |
| org | 部門與部門成員、能源成員清單、角色指派（五角色；指派管理者要特權、最後一位治理者防呆） |
| master_data | 地主、案場、合約（多對多、效期）、電號（一對多、更正與異動歷程，12-15）、核心大表匯入、案場兩條線狀態（`station-readiness`）、總覽頁資料、地理編碼（mock） |
| bindings／rating | 流程與計費的效期綁定（綁、換版、解除、預覽）；計費策略與定點數計算、不可變的應付紀錄 |
| workflow | 流程引擎：人工關卡、計算節點、五種動作（推進／回退／設狀態／副作用／中斷）、並行、回退鎖、中斷核可、代理、轉移、強制推進、終止、血緣；可視度、模式判定、清單、流程圖；`setup/install-defaults` 安裝內建流程 |
| workbench | 工作台、登入落點、儀表板、行事曆 |
| attachments | 先存 MinIO 驗過才寫 DB、sha256、上限、換版、只解除連結不刪、RFC 5987 檔名、presign 直傳 |
| ingest | 收件批次、電費單三層值（辨識原始／抽取／最終）、校對、去重、送審開流程、例外件、辨識驅動（背景任務、租約、分批、時間預算）；**2026-12 增補**：EF 申請草稿與匯出（`easyflow-application`，主單＋代付副單）、`ef-tasks` 任務佇列與自動送出、歸檔任務、收信日回報（`mail-source`）、天能開票附件配對、租金規則（`rent-rules`）、租金付款預覽與申請（`rent-payment`，含分戶合併、歷史重送防護、收款人異動歷程、恩富代付）|
| reminders | 提醒規則、假日表、系統內通知、合約到期與未收單檢查 |
| demo_seed | `EO_DEMO_SEED=1` 建示範組織；`EO_DEMO_SAMPLE_BILLS=1` 另灌四份範本電費單 |

能源五角色：系統管理員、高階主管、業務承辦、財務、唯讀（`energy:admin|cxo|operator|finance|viewer`）。
完整路由與形狀見 `docs/API-ENERGY.md`。

辨識服務：正式環境接外部的 taipower-recognition（`EO_TPR_URL`）；`energy-ops fake-tpr` 是講同一協定的假服務，
依檔名回四份真範本的辨識結果，給開發與測試用。

## 6. 前端（web/）

- react-admin＋MUI 的能源頁沿用 App 5；外殼由 Next.js 換成 Vite，建置後由後端供應。
- 新增：多組織／專案切換器（記住上次選擇、吃 `?org=`）、成員與邀請、接受邀請（公開頁）、專案、RBAC 管理（角色、permission、授權）、個人資料、超級使用者帳號管理、成員的能源角色指派。
- 所有能源呼叫經 `web/src/api/energy.ts`（路由表＋回應轉換，頁面拿到的仍是原本的形狀）。舊→新對照在 `web/ENERGY_API_CALLS.md`。

## 6-1. 2026-12-16 前端改版（MPW68、MPW70、全站 UI 重構第 1、2 批）

**MPW68：新增案場一律必填唯一電號（方案 A，`963ec61`）**
- 後端 `validate_station_entry`：電號正規化（只留英數、轉大寫）後是空的，回 400 `station_meter_required`；`POST E/stations` 與 `POST E/onboard` 都走這個檢查。
- 拿掉「來源文件沒有電號」例外開關。沒有正式電號的特殊案場，自訂唯一英數代號（例：`NO-METER-01`）。
- 重複的電號回 409 `station_meter_duplicate`，畫面上已輸入的值保留。
- 前端提示與檢查統一放在 `energyOps/meterEntry.ts`。
- 既有缺電號的舊案場不追溯阻擋。
- **待辦（TODO）**：修改電號時，解除舊電號的既有綁定（流程綁定、電號表）。MPW68 沒做，12/15 的電號更正也沒做。

**MPW70：OCR／電費單全視窗校對工作台（`b1153c7`）**
- `reviewLayout.tsx` 的 `ReviewWorkbench`：外層鎖高、不捲；唯一頂部列＋只在觸發時出現的警示條＋左右兩欄各自捲動。
- 雙欄比例可切 60/40 ↔ 70/30；右欄三個分頁用 CSS 切換，內容保持掛載。
- 原檔舞台（`SourcePreviewFrame` 的 `fill` 模式）：
  - 工具列只有一列、不換行；
  - Ctrl／⌘＋滾輪縮放；
  - 作用中的欄位框自動捲到中央。
- 套用的地方：
  - `BillDetailDrawer`：預設全螢幕；
  - `ReviewConsolePage`：整頁、避開 AppBar 鎖高；
  - `IngestBatchDetailPage`：`?item=` 開全視窗工作台，可切上一筆／下一筆。
- 手機（容器寬 < 768）改分段：［原檔預覽｜校對欄位｜流程與其他］；`FieldDiffGrid` 窄時改成卡片列。

**全站 UI 重構第 1 批（卡 20261216-0630-ui-redesign-wizard-tabs）**
- 設計系統 `web/src/admin/themes/jvTheme.ts`：
  - 色票不變：深紫 #5B4A96、燒橘 #B4522C、成功綠 #2F6B41。
  - 圓角：按鈕／輸入 8px、卡片 10px、Chip 6px、膠囊 999px。
  - 畫布 `#F6F7FA`，卡片白底＋1px `#E5E7EB`＋微陰影。
  - `MuiButton` 全域 `white-space: nowrap`，最小高度 small 32／medium 36（中文按鈕不准換行爆框）。
  - 表頭底色 `#F9FAFB`，數值用等寬數字。
  - 側欄維持透明（相容 CloudTransition），選中項是圓角 8px 深紫膠囊。
- 共用元件 `energyOps/uiKit.tsx`：`PageHeader`、`SectionCard`、`ReadinessPill`（電費線／租金線狀態膠囊）、`StepProgressChip`（建檔 N/5）、`EmptyState`、`FilterPills`（單行篩選膠囊，窄時橫捲）。
- 左側導覽 4 群（`getMenuItems.tsx`、`layout/Menu.tsx`、`layout/SubMenu.tsx`）：
  - 日常作業、案場與主檔：預設展開。
  - 報表與追蹤、系統與設定：預設收合，展開狀態記在 localStorage `eo.menu.groups`。
  - 目前頁所在的群會自動展開。
  - 收合時項目仍掛在 DOM，`menu-*` testid 與全部路由不變。
  - 「首頁」留在最上方；超級管理員兩項依權限放在「系統與設定」最後。
- 案場 5 步直線 Wizard（`siteTasks/SiteTaskPanel.tsx`＋`TaskShell.tsx` 的 `WizardShell`＋`wizardSteps.ts`）：
  - 5 步：案場與電號 → 地主與分配 → 合約與類型範本 → 租金規則 → EasyFlow 預設與總覽。
  - 外框：桌機是置中 Dialog（820px），手機全螢幕。上方是 Stepper，底部固定操作列：左「先存檔離開」「上一步」，右「跳過此步」「儲存並下一步 →」。
  - 存檔：每一步存完就落庫。「跳過」不寫資料，例如第 2 步的「業主自建／無地主，跳過此步 →」。
  - 入口：
    - 清單、建檔首頁、詳情頁點補件任務（補地主、補分配、補合約、補 EasyFlow 預設）：開 Wizard 並直達該步。
    - 清單、建檔首頁、詳情頁的「設定／建立／續作租金規則」：直連專屬租金規則頁（清單與建檔首頁進交辦任務頁 `RentRuleTaskPage`，詳情頁進案場租金規則管理頁 `RentRuleManagePage`），不開 Wizard。
    - Wizard 流程裡走到第 4 步時，內嵌的是同一套完整 3 階段表單（`RentRuleWizardStep`，含稅額處理、租約備件與附件、分階段擋關）。
  - 「先存檔離開」存檔失敗時，使用者接著自己按任何一顆按鈕都會清掉「存完就關」，改按主按鈕存成功會照常進下一步（第 2 批順修）。
  - 第 3 步：合約租金類型是卡片選擇器（R-A、R-B、R-C、R-D、R-0、還不知道）。
  - 第 4 步：承接第 3 步選的類型，用租金規則頁同一套 3 階段表單就地填寫；合約 R-0 時標示「不需設定」。
  - 第 5 步：可略過；收尾畫面呈現兩條線摘要，按鈕「完成並查看案場」「返回清單」。
  - 建檔 N/5 由前端依 `station-readiness` 計算；後端回的 `onboarding` 說還缺地主或合約時，以後端為準。
  - 補電費代號不屬於 5 步，照舊是獨立面板。
- 案場詳情 `StationDetailPage.tsx`：
  - 上方：英雄卡（名稱、狀態、建檔進度；電號、專案編號、座標；編輯基本資料、繼續補齊、刷新）。
  - 中間：電費線、租金線並排兩張卡。
  - 下方 5 個頁籤：總覽與待辦、電費與電號、地主與合約、租金規則與付款、全部事件與紀錄。
  - 頁籤用 CSS 切換，內容全部保持掛載，原有區塊與 testid 全部保留。
- 清單與建檔首頁（`StationsPage.tsx`、`OnboardingHomePage.tsx`、`SiteRow.tsx`）：
  - 套 `PageHeader`、搜尋（`?q=`），篩選是單行膠囊。
  - 表格欄：案場名稱｜建檔進度／電費線｜租金線｜下一步。
  - 手機改卡片列。
- 說明版導覽腳本 `web/e2e/crawlers/record-site-lanes.ts` 改成只用自建假資料，走完新版流程（narrate 標題卡＋紅框編號＋真實點擊）。

**全站 UI 重構第 2 批（卡 20261216-0757-ui-phase2-sitewide）**
- 範圍：只動前端與測試腳本，不動後端、migration、`web/package.json`。MPW70 校對工作台（`IngestBatchDetailPage`、`BillDetailDrawer`、`ReviewConsolePage`）與第 1 批的 Wizard、案場詳情不動，只驗銜接。
- `uiKit.tsx` 只新增，不改既有元件介面：
  - `CardTable`：表格外框。md 以上是白卡內表格，窄時卡內橫捲；窄於 md（含 390 手機）用純 CSS 把每一列轉成卡片，每格一行、左側印欄名。表格 DOM 不變，列上的 testid、點擊、排序照舊。
  - `StatCard`／`StatGrid`：統計小卡格線（桌機自動排、手機兩欄）。
  - `DetailHero`：詳情頁英雄卡（返回、名稱、狀態膠囊、一行摘要、右上動作）。
  - `DetailTabs`／`DetailTabPanel`：頁籤，CSS 切換、內容全部保持掛載。
  - `StatusPill`／`toneOf`：任意狀態鍵對到膠囊色調；`CodeChip`：E／R／RP 代號標章，滑過看名稱。
  - `FilterPills`、`SectionCard` 加了選填的 `rootProps`／`attrs`，讓既有選擇器（`data-count`、`data-active`、`data-section`）照舊找得到。
- 套用的頁面（全部有 `PageHeader` 或 `DetailHero`，內容在白卡，篩選是單行膠囊，表格手機改卡片列）：
  - 日常作業：我的工作（含它組的 `WorkbenchPage`、`PendingBillInbox`、內嵌的 `ExecutionsPage`）、送件（白底虛線上傳卡＋批次篩選膠囊）、電費單（待指認／找不到合約膠囊帶件數）、流程單清單與詳情（英雄卡＋下一步＋流程圖＋關卡紀錄）、EasyFlow 交接（狀態篩選膠囊、每筆一張卡）。
  - 主檔：受款對象清單（類型膠囊）與詳情（英雄卡＋4 頁籤：基本資料與帳戶、案場與分配、合約、進行中流程與電費單）、合約（效期膠囊：生效中／尚未生效／已到期；代號標章）。
  - 報表與追蹤：發電與租金報表（統計卡）、公槽歸檔（設定卡＋結果卡）、行事曆（MPW84 改為月／週／清單三檢視，見下方「行事曆」）、儀表板（KPI 統計卡，`kpi-card`／`data-kpi` 照舊）。
  - 系統與設定：提醒設定、通知（未讀膠囊）、流程總覽、稽核、部門。
- `contractCodes.ts`：R-D 名稱改成「度數×躉購費率」（原誤植「差購」）。`scripts/site-workflow-inventory/代號表.csv` 同字錯字未改（不在本批範圍）。
- **行事曆（卡 MPW84）**：`CalendarPage.tsx`＋純邏輯 `calendarModel.ts`，資料來自 `GET /calendar-feed`（後端 `workbench/calendar.rs`、`calendar_rent.rs`，純邏輯 `eo-domain/src/calendar_plan.rs`）。
  - 月／週／清單；今天、上一期、下一期；每格最多 3 筆、其餘收成「＋N」，點開看當日全部並可開詳情。週檢視可跨月跨年；清單一段 3 個月，「再載入 3 個月」分段查。
  - 篩選公司、案場、事件種類、狀態，寫進網址參數（換月、換週、重新整理都保留），一鍵清除。手機（< 600px）改逐日清單；手機月曆只列當月，也只查當月 1 日～月底，統計數字與逐日清單同一段日期（桌機月曆含前後月補格，統計也含）。快速切期或篩選時只有最新一次查詢能更新資料、錯誤與載入中；最新查詢失敗會清空清單與待確認、顯示錯誤與「重試」，不沿用前一個篩選的結果。
  - 詳情顯示日期依據、日期性質（預估／試算／推算／明訂／實際）、狀態、下一步與來源入口（原單、案場、租金頁籤 `?tab=rent`）；正式事件仍可記實際發生日／改狀態，頁首可手動新增事件（MASTER_MANAGE）。
  - 預估收單（最近 3～12 期首次收信日中位數，Q-50 範例＝次月 25 日、歷史 18～28 日）與租金試算付款日只在行事曆顯示，不寫事件表、不發通知、不轉逾期；B03 的 25 日檢查照舊是獨立的正式事件，未來月份依 B03 設定推算顯示（標［推算］）。沒有期限的下一步列在頁底「待確認」（每頁 50 筆可翻頁，不受日期範圍限制）。
  - 正式事件的詳情分列「排定日期（明訂）」與「實際發生日」（沒填寫顯示「未填」，唯讀也看得到）；是否通知另列「正式提醒（照提醒規則通知）」或「只顯示、不發通知」，跟日期性質分開（例如真實收件標「實際」＋「只顯示、不發通知」，不再標推算）。同組同一期已有有效單（含沒有收信日的手動上傳單）就不預估該期。「開啟…」按鈕依實際關聯直達最相關頁面：合約→受款對象合約頁籤（標示該合約，`?tab=contracts&contract=`）、25 日檢查與預估→案場電費頁籤、租金→案場租金頁籤、電費事件→原單；沒有關聯的手動事件不給連結。
  - 行事曆專用說明版實跑片腳本 `web/e2e/crawlers/record-calendar-tour.ts`（沿用 narrate.ts；登入選組織後全程點 UI，每次點進來源頁都核網址 ID 與頁面內容，寫 landing.json；最後一段以唯讀角色示範）。天能預計收款在登錄發票後仍顯示；合併電號由主單開票，其他電號不另催。
- 全流程有說明版導覽腳本 `web/e2e/crawlers/record-full-tour.ts`：
  - 100% 自建假資料（示範案場、`DEMO-*` 電號、示範地主、自畫的假電費單 PDF），不需要任何外部真檔。
  - 流程：4 群側欄 → 5 步案場 Wizard → 送件頁上傳假單 → MPW70 全視窗校對工作台校對並送審 → 我的工作、電費單、流程單、EasyFlow 交接 → 受款對象（含詳情）、合約 → 報表、公槽歸檔、行事曆、儀表板、提醒設定、通知。
  - 假辨識服務回的是真範本的值，這支腳本不用它：上傳後以「外部辨識管線回寫」介面（`POST E/ingest-items/:id/recognition`）送入假單自己的值與座標。
  - 全程 narrate（標題卡、紅框編號、字幕、真實點擊），`node web/e2e/crawlers/lib/check-narrated.mjs web/e2e/crawlers/record-full-tour.ts` 要 0 筆。
  - 環境：`npm run build`、docker compose 起 Postgres／MinIO、建獨立測試庫、`EO_DEMO_SEED=1`、`EO_DEMO_SAMPLE_BILLS=0`；錄影前在這個用完就丟的庫裡把示範 seed 的案場、地主、合約軟刪，避免露出範本電號；跑完刪庫。
- `record-real-run.ts`：第 2 段改走 Wizard 第 1 步（MPW68 起電號必填，填設定檔既有的 `match.customerNumberHint`），設定檔格式不變。

## 7. 測試

| 層 | 指令 | 數量 |
|---|---|---|
| Rust（純邏輯、平台、能源整合、layer guard） | `cargo test --workspace` | 266 |
| 前端單元 | `cd web && npx vitest --run` | 479（52 檔，2026-12-16 全站 UI 第 2 批） |
| 完整關卡 | `./scripts/gate.sh`（clippy、上兩者、前端 build；約 30 秒） | — |
| e2e crawler（真瀏覽器，12 支，移植自 az） | `web/e2e/run-crawlers.sh [名稱…]`（全部約 14 分鐘） | 595 條斷言 |

crawler 每支在重建的專用資料庫 `eo_e2e` 上跑，自起假辨識服務與後端；截圖與 log 在 `web/e2e/shots/`。
整合測試用 docker compose 的 Postgres 與 MinIO，每條自開資料庫、結束自刪。

## 8. 刻意與原版不同的地方

- API 重新設計：`/api/v1/...`、camelCase、金額為 decimal 字串、清單 `{items}`、錯誤 `{code, message, details}`。
- session 存在 DB（不用 JWT）；萬能鑰匙改名 `platform:rbac:manage` 並正式 seed。
- 修掉的原版缺陷：部門依 key 查沒限定組織（跨租戶）、副作用可重複套用（連按兩下記兩筆付款）、工作台「被退回」區永遠是空的、
  geocode 稽核在交易外、節點待辦的 `claimable` 語意不一致、成員頁沒有能源角色指派入口、登出換人登入會落在上一個人的頁面。
- 沒搬：App 5 的 RLS 與 plpgsql 判權（判定在 Rust）、pg_cron（改背景任務）、辨識的「平台模式」（Supabase 部署專用）、標記回報工具、解說影片腳本。
- 逐項差異記在 `docs/API-ENERGY.md` 各節與各模組開頭註解。

## 9. 已知限制與後續

- rustfmt 不在共用工具鏈裡，gate 只在有裝時檢查格式。
- 前端主 bundle 約 1.7MB（gzip 540KB），可再拆。
- 主檔（地主、案場、合約）與流程定義、計費策略沒有建立／編輯畫面，與原版相同（靠匯入或 seed）。
- 多個流程綁在同一案場時，分支預覽取第一條（照 App 5）。
- 解說影片腳本沒有移植（使用者決定不需要）。之後另寫了說明版腳本（`web/e2e/crawlers/record-*.ts`，見第 6-1 節）。
- 修改電號時解除舊電號的既有綁定，仍是待辦（見第 6-1 節 MPW68）。
- 全站 UI 重構第 1、2 批已涵蓋能源各頁。平台頁（組織成員、邀請、專案、權限、超管、個人資料）只套新主題，版面沒改。

## 10. `docs/` 文件導覽（2026-12-15）

日期前綴或後綴是寫作日；同一主題有好幾份時，以較新的為準。舊文件開頭若註明「已被取代」，照它指的那一份讀。

**入口與契約**
- [OVERVIEW.md](OVERVIEW.md)（本文）、[API-ENERGY.md](API-ENERGY.md)（端點契約，對齊 `d0e73ca`）、[PLAN.md](PLAN.md)（移植當初的調研）
- [2026-12-15-系統架構與規則更新總覽.md](2026-12-15-系統架構與規則更新總覽.md)（12-14～12-15 六筆 commit）

**交付、部署與整合更新包**
- [2026-12-03-交付完成計畫.md](2026-12-03-交付完成計畫.md)、[2026-12-03-交付部署與驗證.md](2026-12-03-交付部署與驗證.md)、[2026-12-03-本地交付補強與驗證.md](2026-12-03-本地交付補強與驗證.md)
- [2026-12-04-交付部署與驗證.md](2026-12-04-交付部署與驗證.md)、[2026-12-04-本地交付驗證結果.md](2026-12-04-本地交付驗證結果.md)
- [finance-delivery-20261208.md](finance-delivery-20261208.md)、[rent-archive-delivery-20261209.md](rent-archive-delivery-20261209.md)、[invoice-pairing-delivery-20261210.md](invoice-pairing-delivery-20261210.md)、[archive-month-20261210.md](archive-month-20261210.md)
- [delivery-recheck-20261211.md](delivery-recheck-20261211.md)、[source-r6-delivery-20261211.md](source-r6-delivery-20261211.md)、[ledger-delivery-20261212.md](ledger-delivery-20261212.md)
- 安全入口設定：`scripts/secure-access/README.md`

**電費：收信、辨識、財務審核、EF、歸檔**
- 收信與單一入口：[2026-12-02-收信到EasyFlow完整流程與遠端交接.md](2026-12-02-收信到EasyFlow完整流程與遠端交接.md)、[mail-pipeline-verification-20261208.md](mail-pipeline-verification-20261208.md)
- 財務審核：[finance-verification-20261208.md](finance-verification-20261208.md)、[finance-review-20261210.md](finance-review-20261210.md)
- EF：[EASYFLOW-APPLICATION-EXPORT.md](EASYFLOW-APPLICATION-EXPORT.md)、[EF自動交接-20261203.md](EF自動交接-20261203.md)、[payment-hotfix-20261208.md](payment-hotfix-20261208.md)、[automatic-submission-20261211.md](automatic-submission-20261211.md)
- 天能開票：[tianneng-invoice-sop-20261209.md](tianneng-invoice-sop-20261209.md)（含 12-15 預計收款日）、[invoice-pairing-verification-20261210.md](invoice-pairing-verification-20261210.md)
- 歸檔：[platform-archive-verification-20261207.md](platform-archive-verification-20261207.md)、[share-archive-verification-20261207.md](share-archive-verification-20261207.md)
- 全流程：[full-journey-20261210.md](full-journey-20261210.md)、[task-regression-20261212.md](task-regression-20261212.md)
- 發電量來源：[2026-12-04-發電量報表來源核對.md](2026-12-04-發電量報表來源核對.md)

**租金：規則、原件核對、付款**
- 規則：[CONTRACT-RULES-20261119.md](CONTRACT-RULES-20261119.md)、[2026-11-25-station-rent-rules.md](2026-11-25-station-rent-rules.md)、[RENT-REQUIREMENTS-20261122.md](RENT-REQUIREMENTS-20261122.md)
- 人工建檔與資料包：[rental-manual-entry-20261204.md](rental-manual-entry-20261204.md)、[rent-import-package.md](rent-import-package.md)、[rent-canonical-reconciliation.md](rent-canonical-reconciliation.md)
- 收信日與付款日：[mail-date-payment-20261211.md](mail-date-payment-20261211.md)
- 原件核對：[source-crosscheck-20261211.md](source-crosscheck-20261211.md)、[source-r5-delivery-20261211.md](source-r5-delivery-20261211.md)、[source-r6-verification-20261211.md](source-r6-verification-20261211.md)
- 地主與付款紀錄複核（目前以這份為準）：[owner-ledger-20261212.md](owner-ledger-20261212.md)；舊輪：[conditional-readiness-20261211.md](conditional-readiness-20261211.md)、[rick035-reconciliation-20261212.md](rick035-reconciliation-20261212.md)

**主檔與前端畫面**
- 公司主檔盤點：[company-master-audit-20261211.md](company-master-audit-20261211.md)；案場電號建檔：[station-entry-20261211.md](station-entry-20261211.md)
- 畫面：[2026-12-08-前端欄位分級準則.md](2026-12-08-前端欄位分級準則.md)、[2026-12-09-案場兩條線與建檔任務.md](2026-12-09-案場兩條線與建檔任務.md)、[2026-12-09-案場列表與租金規則頁.md](2026-12-09-案場列表與租金規則頁.md)

**較早的交接與審查（11 月）**
- `REVIEW-2026-11-*`、`RENT-CYCLE-HANDOFF-20261119.md`、`RENT-PREVIEW-20261120.md`、`LOCAL-DEMO-20261120.md`、`2026-11-2x-*`、`bill-rent-separation-20261123.md`、`inverter-reconciliation-20261122.md`、`offline-update-r2-20261127.md`、`20261130-r3-s6-integration.md`
- `docs/<日期>-<卡名>/`：free-work 早期的卡資料夾（11-18～11-26）。

**規格快照**
- `docs/spec/`：本地規格網頁，`docs/spec/src/` 已停止更新；正本是線上規格書。`docs/spec/online/` 放線上規格的匯出快照。
