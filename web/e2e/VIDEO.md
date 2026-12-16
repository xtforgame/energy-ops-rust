# 能源作業錄影索引

以下六支入口都在 `web/e2e/crawlers/`。先用隔離環境與假資料，錄影可能新增或修改單據。不可指向正式服務。帳密只經環境變數傳入，影片、畫格及本機設定均留在版本庫外。

| 入口 | 內容 | 另需準備 |
| --- | --- | --- |
| [record-calendar-tour.ts](crawlers/record-calendar-tour.ts) | 月週切換、待確認、來源跳轉 | 承辦及唯讀帳號、假資料清單 E2E_SEED |
| [record-full-tour.ts](crawlers/record-full-tour.ts) | 建檔、假電費單、校對、報表 | 承辦帳號及可寫入的檔案服務 |
| [record-site-lanes.ts](crawlers/record-site-lanes.ts) | 案場清單與五步建檔 | 可建檔的示範帳號 |
| [record-rent-rule.ts](crawlers/record-rent-rule.ts) | 租金規則與任務 | 預置租金案例，DEMO_MOBILE=1 可錄手機段 |
| [record-core-tour.ts](crawlers/record-core-tour.ts) | 已建資料與合約導覽 | 預置案例及 E2E_CORE_TOUR_CONFIG，見[範例](core-tour.example.json) |
| [record-real-run.ts](crawlers/record-real-run.ts) | 逐步處理單據 | E2E_REAL_RUN_CONFIG 與對應測試 PDF，見[範例](real-run.example.json)及[操作說明](REAL-RUN.md) |

## 執行條件

在 web 目錄安裝鎖定的套件與 Puppeteer 瀏覽器。使用支援直接執行 TypeScript 的 Node.js、FFmpeg 和 ffprobe。從 web 目錄執行 `node e2e/crawlers/record-名稱.ts`，先指定 E2E_BASE_URL、E2E_ORG_ID 和 S3_OUT（新 MP4 的絕對路徑）。前三支另可指定 SHOTS_DIR 保存畫格。

前四支使用 E2E_DEMO_EMAIL 和 E2E_DEMO_PASSWORD。行事曆另需 E2E_VIEWER_EMAIL 和 E2E_VIEWER_PASSWORD。最後兩支使用 E2E_SUPER_USER 和 E2E_SUPER_PASSWORD，設定檔請用絕對路徑。

共用 [瀏覽器操作](lib/energyOpsHarness.ts) 與 [字幕標注](crawlers/lib/narrate.ts)。可用 `node e2e/crawlers/lib/check-narrated.mjs e2e/crawlers/record-calendar-tour.ts` 檢查有無跳過操作提示。請保留同目錄的其他入口，部分互相引用操作函式。

## 從空白環境重拍

從專案根目錄執行。準備 Node.js 24、Python 3.9 以上、Rust、Docker（本機引擎）與支援 libx264 的 FFmpeg。將 ffmpeg、ffprobe 加入 PATH，或分別指定 FFMPEG、FFPROBE 絕對路徑。首次建置需要下載相依套件及容器映像。

```bash
cargo build --bin energy-ops
(cd web && npm ci && npm run build)
# 僅取用專案內建示範密碼，不要填正式帳密。
export E2E_DEMO_PASSWORD="$(node --input-type=module -e "import {DEMO_PW} from './web/e2e/lib/energyOpsHarness.ts';process.stdout.write(DEMO_PW)")"
export E2E_VIEWER_PASSWORD="$E2E_DEMO_PASSWORD"
OUT="$(mktemp -d)"
python3 -B web/e2e/video/record.py calendar-tour "$OUT/calendar"
python3 -B web/e2e/video/record.py full-tour "$OUT/full"
python3 -B web/e2e/video/record.py site-lanes "$OUT/site"
```

三條錄影指令可獨立執行。只驗證假資料時，執行 `python3 -B web/e2e/video/record.py calendar-tour "$OUT/check" --seed-only`。每次指定新目錄。這三支會建立一次性 Postgres 18、MinIO、假辨識和本地後端，使用新容器與隨機埠，結束後清掉本次資源。行事曆會先寫入 2026 年 12 月的示範案例。其餘三支需另備指定情境，不套用空白環境。

輸出包含 raw.mp4、轉成 H.264 的影片、日誌及 shots。這些是內部素材，含登入與帳號畫面，不要提交或直接交付。中斷後若有容器殘留，先比對本次名稱與容器 ID 再處理。

## 行事曆去登入與章節

1. 執行 `python3 -B web/e2e/video/video-chapters.py "$OUT/calendar"`。依深紫章節卡校正實錄和牆鐘的時間差。章節數不符就先停下確認素材。
2. 對照 calendar-tour-h264.mp4，複製 login-cuts-video.json 為 reviewed.json，逐格確認開場登入與切換唯讀帳號兩段的 from、to（秒）。以影片為準，保留兩筆且第一段從 0 開始。勿沿用別次錄影的秒數。
3. 執行 `python3 -B web/e2e/video/finish.py "$OUT/calendar" --cuts "$OUT/calendar/reviewed.json"`。產生 edited/calendar.mp4、章節檔、probe.json 與每章代表畫格。重新剪輯前移走既有 edited 目錄，工具不覆寫成片。
4. 核對各章跳轉、兩個剪接處與片頭，確認沒有帳密或登入畫面。全流程與案場影片的章節安排不同，請另外檢視並裁去登入段。

行事曆錄影專用頁面以台灣時間 2026/12/16 中午作為示範日，每次重新載入或換帳號都會套用。實際經過秒數、登入驗證與指定日期仍正常計算。建立租金規則、設定提醒或執行提醒檢查任一步回傳非 2xx，錄影前就會停止並列出失敗的 API 與狀態碼，請修正後使用新輸出目錄重跑。
