# EnergyOps 內網 HTTPS 與身分驗證

這是原始碼和本機驗證方式。正式切換前先取得 IT 核准的 DNS、伺服器憑證、Entra 應用及使用者對照。不要將範例直接用於正式機。

## 本地重現

使用 Node 22、OpenSSL、Edge，於本目錄執行 npm ci，再執行 node --test test/access.test.mjs。Windows 使用相鄰專案 ef-field-collector 的 playwright-core。可設 OPENSSL 為執行檔絕對路徑。EO_TEST_WEB_PORT=443 可驗證實際連接埠，預設 24443。測試產生臨時 CA、PFX 和兩張用戶端憑證，用本地簽章與權杖交換取代 Microsoft 網路，使用暫存收件夾與 EF 模擬網站，不需任何正式密碼。

在 Linux / WSL 的專案根目錄執行 bash scripts/secure-access/test-local.sh。需 Rust 離線依賴、Node 套件、Docker 的 postgres:18 及 local/minio:2025-04-22-source。使用 56432、56900 的獨立容器，先單跑 secure_gateway_approved_task，再跑原有平台及任務測試。收件上傳和預先核准的任務為兩組獨立案例，未呼叫外部 OCR、Outlook 或 EF。

## 入口設定範例

```json
{
  "origin":"https://energy.example.internal",
  "listen":"127.0.0.1",
  "upstream":"http://127.0.0.1:11950",
  "org":1,
  "tenantId":"<tenant-guid>",
  "clientId":"<client-guid>",
  "users":{"<user-object-id>":101},
  "groups":["<allowed-group-object-id>"],
  "web":{"pfx":"C:/EnergyOps/keys/site.pfx","passwordEnv":"EO_TLS_PASSWORD","ca":"C:/EnergyOps/keys/company-ca.pem"},
  "local":{"cert":"C:/EnergyOps/keys/localhost.crt","key":"C:/EnergyOps/keys/localhost.key","ca":"C:/EnergyOps/keys/service-ca.pem"},
  "servicePort":19443,
  "services":{
    "intake":{"id":102,"cert":"C:/EnergyOps/keys/intake.crt"},
    "ef":{"id":103,"cert":"C:/EnergyOps/keys/ef.crt"}
  }
}
```

- 請將範例 ID 都換成實際值。單一租戶 Web 應用回呼為 origin 加 /auth/entra/callback。在入口程序安全注入 PFX 密碼，Entra 建議使用下方的獨立簽章憑證，舊設定可單獨使用 EO_ENTRA_SECRET。也能將 web 的 pfx 換成 cert（PEM 完整鏈）與 key。內部 CA 請配置 ca，並由 IT 讓使用者端信任該 CA。
- users 以小寫 Entra Object ID 對應既有平台 user ID，沿用平台組織與權限。若使用 groups，需在 ID Token 發出群組 ID，至少一項符合；缺少清單或超量時拒絕。省略 groups 時仍須逐人對應。入口須可連 Microsoft 登入端點。登入最長一小時，重啟入口要重新登入。
- 本機 mTLS 伺服器憑證 SAN 需有 IP 127.0.0.1。兩個工具各發一張 clientAuth 憑證，由專用 CA 簽發，入口比對個別憑證指紋。私鑰由執行帳戶讀取，分開限制檔案權限，不進 Git。輪替時同步更新憑證和指紋來源，重啟入口及工具。
- Rust 後端與入口共用 EO_GATEWAY_KEY（32 隨機位元組編成 64 位 hex），勿傳給工具或前端。後端啟用後停用舊登入、註冊和一般 cookie / bearer。入口用短效簽章傳遞身分。入口和後端時鐘需一致。工具應各有獨立平台身分，不使用管理員。測試角色權限見 tests/energy_ef_tasks.rs 的 secure_gateway_approved_task，現有任務介面仍需 energy:flow:admin，入口再依工具、組織、路由和已領取的附件限縮。請勿將服務身分映射成人員。

## 兩個工具

在 Collect-And-Import.ps1 與 Start-Worker.ps1 旁各放 service-config.json。EF 版將 intake 改成 ef，憑證和私鑰也需更換。保留兩個工具原本的 target 和 org，避免建立第二套去重紀錄。共用 service-client.mjs 位於工具資料夾上一層的 secure-access 目錄。

```json
{
  "role":"intake","org":1,"target":"http://127.0.0.1:11950",
  "webOrigin":"https://energy.example.internal","endpoint":"https://127.0.0.1:19443",
  "ca":"C:/EnergyOps/keys/service-ca.pem",
  "cert":"C:/EnergyOps/keys/intake.crt","key":"C:/EnergyOps/keys/intake.key"
}
```

未放設定檔時沿用舊模式。已有設定但驗證失敗時不會重試平台密碼。Outlook 登入、EF 付款與開票帳號、送出設定維持原有配置。

## 切換前檢查

1. 先用 node gateway.mjs C:/EnergyOps/config/gateway.json --check 驗證設定與伺服器憑證。此步驟不驗證 Entra 租戶、後端或工具私鑰。
2. 保留原設定與工作紀錄。先處理會使用平台帳密的舊維護腳本。暫停排程，確認沒有進行中的 EF 任務。移除對內網的舊 11950 轉送並確認後端僅能從本機存取。請 IT 僅開放授權來源到 TCP 443，19443 保持本機。
3. 將 listen 改為核准的內網 IP，同步設定後端及入口金鑰，重啟後端。以 node gateway.mjs C:/EnergyOps/config/gateway.json 啟動入口。正式常駐服務和開機順序需在部署時配置。
4. 測試授權及未授權人員、既有單據和角色。用測試信確認去重、歸檔、審核及兩種 EF 任務。驗收期間關閉自動送出。確認後才恢復排程。回退需同步還原後端、入口和兩份工具設定，並維持內網存取限制。

## IT 資料分批到位時的準備

1. 完整主機名待 IT 確認。若採用 energyops.jv-holding.com，內網 DNS 指向 10.10.16.21，單一租戶 Web 回呼填 https://energyops.jv-holding.com/auth/entra/callback。入口需連到 login.microsoftonline.com 的 TCP 443。使用 openid profile，以租戶與物件 ID 辨識使用者，不以信箱自動授權。群組只控制准入，平台仍管理個別權限。
2. 收到 PFX 後先從受保護的環境注入 EO_TLS_PASSWORD。執行 `node prepare.mjs pfx C:/EnergyOps/keys/site.pfx energyops.jv-holding.com C:/EnergyOps/keys/company-ca.pem`，公信 CA 可省略最後一項。僅在本機臨時連接埠測試憑證，不開放對外服務。另須從使用者電腦驗證 DNS、信任鏈及 443。
3. 若 IT 同意自簽的應用程式公鑰，在部署機上使用 Node 22、OpenSSL 3，預先限制父目錄 ACL，僅容許入口執行身分與管理員存取。注入隨機強密碼 EO_APP_KEY_PASSWORD（至少 20 字元），執行 `node prepare.mjs app C:/EnergyOps/keys/app-v1`。目標子目錄必須尚未存在。只把 entra.cer 提交給 IT 上傳到應用程式註冊，核對 SHA256，金鑰和密碼留在主機。有效期一年，到期前用新目錄輪替並先上傳新公鑰。若 IT 代發，使用相符的 RSA 簽章憑證及加密 PEM 私鑰。
4. gateway.json 根層加入下列設定，入口執行時注入 EO_APP_KEY_PASSWORD，同時移除入口環境中的 EO_ENTRA_SECRET。此憑證獨立於網站 PFX 及背景服務憑證。

```json
{"entraCertificate":{"cert":"C:/EnergyOps/keys/app-v1/entra.cer","key":"C:/EnergyOps/keys/app-v1/entra.key","passwordEnv":"EO_APP_KEY_PASSWORD"}}
```

歸檔程序的 target.json 需以 serviceFile 指向 intake 設定，並在 archive-agent.mjs 旁提供 service-client.mjs。租金附件僅由有效的已確認租金工作取得限時權限。收信工具的 Outlook、填表工具的 EasyFlow 仍各自登入原系統。
