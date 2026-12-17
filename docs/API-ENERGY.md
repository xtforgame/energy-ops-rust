# 能源 API 契約

後端能源 plugin 照這份實作，前端照這份改接。語意（閘、狀態機、錯誤情境）以 App 5 為準（`backend/edge-functions/energy-api/energy/AcEnergyOps/AcEnergyOpsRouter.ts` 與各 service）；這份只規定**新的路徑與形狀約定**。

## 約定

- 前綴 `E = /api/v1/orgs/{orgId}/energy`。所有能源端點都在組織前綴下（含附件），組織由路徑決定、由 `OrgAccess` 判權；掛在 execution 底下的資源再過一層 `ExecutionAccess`（參與者或 `energy:flow:view-all`）。
- 每個閘都另外接受 `platform:rbac:manage`（取代舊的 `ryxis:rbac:manage`），由 `Rbac::authorize_org` 自動加上。
- JSON 一律 camelCase；id 是數字；金額、度數、比例是 decimal **字串**（例 `"4321.50"`）；日期 `YYYY-MM-DD`；時間 RFC 3339。
- 清單回 `{ items, total? }`；單筆直接回物件。
- 錯誤 `{ code, message, details? }`。`code` 沿用 App 5 的錯誤碼字串（例 `duplicate_document`、`already_in_review`、`bill_needs_station`、`no_matching_transition`、`invalid_task_transition`、`last_governor`），HTTP 狀態照 App 5。
- 舊端點在 `{ORG} = /api/energy-ops/organizations/:organizationId`；下表「舊」欄給對照。

## 組織治理

| 方法 | 新路徑 | 舊 | 閘 |
|---|---|---|---|
| GET | `E/departments` | `{ORG}/departments` | GOVERN_ORG |
| POST | `E/departments` body 可帶 `parentId`（卡 C／G01，上層部門 id；沒給或 `null`＝最上層） | `{ORG}/departments` | GOVERN_ORG |
| PATCH | `E/departments/{departmentId}` body 可帶 `parentId`（同上；給 `null` 是移到最上層） | 同 | GOVERN_ORG |
| DELETE | `E/departments/{departmentId}` | 同 | GOVERN_ORG |
| PUT | `E/departments/{departmentId}/members/{userId}` body `{role: manager\|member}` | `POST {ORG}/departments/:id/members` | GOVERN_ORG |
| DELETE | `E/departments/{departmentId}/members/{userId}` | 同 | GOVERN_ORG |
| GET | `E/members` 成員＋能源角色＋部門 | （舊用 tenant-console members） | ASSIGN_ROLE |
| DELETE | `E/members/{userId}` 移除成員（治理判定看 `energy:govern:org` ∪ `platform:rbac:manage`） | tenant-console members DELETE | ASSIGN_ROLE |
| GET | `E/assignable-roles` | `{ORG}/assignable-roles` | ASSIGN_ROLE |
| POST | `E/role-assignments` body `{userId, roleUniqueName}` | 同 | ASSIGN_ROLE（特權角色另要 `energy:role:assign-privileged`） |
| POST | `E/role-assignments/revoke` body `{userId, roleUniqueName, reason?}` | 同 | ASSIGN_ROLE（同上＋最後一位治理者） |
| GET | `E/audit-events` | 同 | `energy:audit:view` |
| GET | `E/audit-actors` | 同 | `energy:audit:view` |
| GET | `/api/v1/admin/users/{userId}/relations`（卡 C／G03，一個帳號的整體關係總覽；跨組織查，不走 `E/` 前綴） | 無 | 只准超級使用者（否則 403 `super_user_required`） |

## 儀表板、工作台

| 方法 | 新路徑 | 舊 | 閘 |
|---|---|---|---|
| GET | `E/dashboard` | 同 | FLOW_VIEW |
| GET | `E/receipt-register` | 全案場、電號、原信日期及尚未完成的應收事件 | FLOW_VIEW |
| GET | `E/rule-catalogue` | 案場、持有公司及租金規則版本 | FLOW_VIEW |
| POST | `E/rule-catalogue/label` | 核對版本及原名稱後整批變更顯示名稱，不改租金公式 | MASTER_MANAGE |
| GET | `E/calendar-events`（卡 E：多回 `stationId`／`stationName`／`occurredOn`；MPW84：同時給 `from`、`to` 時回範圍內全部，不再截 500 筆；沒給範圍照舊最多 500） | 同 | FLOW_VIEW |
| GET | `E/calendar-feed`（MPW84 行事曆資料流，見下節） | 新 | FLOW_VIEW |
| POST | `E/calendar-events`（卡 E S1：手動新增預定事件；`title`／`kind`／`eventDate` 必填） | 新 | MASTER_MANAGE |
| PATCH | `E/calendar-events/{eventId}`（卡 E S1：記實際發生日／改狀態；填 `occurredOn` 沒帶 `status` 時自動轉 `done`） | 新 | MASTER_MANAGE |
| GET | `E/me/landing` | 同 | FLOW_VIEW |
| GET | `E/workbench` | 同 | FLOW_VIEW |

## 提醒機制（卡 E）

| 方法 | 新路徑 | 說明 | 閘 |
|---|---|---|---|
| GET | `E/reminder-rules` | 固定四種 `kind`（`installmentDue`／`contractExpiry`／`contractRenewal`／`billExpected`），沒設定的回全部空值 | FLOW_VIEW |
| PUT | `E/reminder-rules` | body `{ rules: [{kind, leadDays, repeatDays, businessDays, dayOfMonth, enabled}] }`；整段 upsert | MASTER_MANAGE |
| GET | `E/holidays` | 假日表（`day`／`name`／`isWorkday` 補班日） | FLOW_VIEW |
| POST | `E/holidays` | 新增；同一天已存在回 409 `holiday_exists` | MASTER_MANAGE |
| DELETE | `E/holidays/{holidayId}` | 軟刪 | MASTER_MANAGE |
| GET | `E/notifications?unread=1` | 系統內通知（組織內共用，不指定收件人） | FLOW_VIEW |
| POST | `E/notifications/{notificationId}/read` | 標已讀 | FLOW_VIEW |
| POST | `E/reminders/run-check` | body `{ asOf? }`（不帶就是今天）；手動跑一輪檢查器，smoke／管理員用 | MASTER_MANAGE |

## 流程

| 方法 | 新路徑 | 閘 |
|---|---|---|
| GET | `E/executions` | FLOW_VIEW（範圍依 view-all） |
| POST | `E/executions` | FLOW_ACT |
| GET | `E/executions/{executionIdOrNo}` | EXEC(view) |
| GET | `E/executions/{executionId}/actions` | EXEC(view) |
| GET | `E/executions/{executionId}/graph` | EXEC(view) |
| GET | `E/executions/{executionId}/revertable` | EXEC(view) |
| GET | `E/executions/{executionId}/lineage` | EXEC(view) |
| POST | `E/executions/{executionId}/abort` | FLOW_ACT |
| POST | `E/executions/{executionId}/force-advance` | FLOW_ADMIN |
| POST | `E/executions/{executionId}/terminate`（新：引擎已有，舊版沒路由） | FLOW_ADMIN |
| POST | `E/tasks/{taskId}/claim` | FLOW_ACT |
| POST | `E/tasks/{taskId}/release` | FLOW_ACT |
| POST | `E/tasks/{taskId}/actions` body `{actionKey, reason?, payload?, note?, targetNodeKey?}` | FLOW_ACT |
| POST | `E/tasks/{taskId}/abort-decision` | ABORT_APPROVE |
| POST | `E/tasks/{taskId}/reassign` | FLOW_ADMIN |
| POST | `E/side-effects/{sideEffectId}/release` | FLOW_ADMIN |
| GET | `E/delegations`（新：列出我設的與替我設的） | FLOW_VIEW |
| POST | `E/delegations` | 替自己 FLOW_ACT；替別人 `energy:delegation:manage` |
| POST | `E/delegations/{delegationId}/revoke`（新：引擎已有，舊版沒路由） | 同上 |
| POST | `E/lineage` | FLOW_ACT |
| GET | `E/workflows` | FLOW_VIEW |
| GET | `E/workflows/{definitionId}/graph` | FLOW_VIEW |
| GET | `E/workflows/{definitionId}/nodes/{nodeKey}/tasks` | FLOW_VIEW |
| POST | `E/setup/install-defaults`（新：App 5 只在 demo seed 裝） | `energy:workflow:manage` |

`setup/install-defaults` 冪等地替組織安裝內建流程定義（`bill-approval` 七節點版、`deposit-request`、`utility-bill`、`invoice-issue`，直接發佈）、預設計算策略（`station-payout` v1「售電分潤 10%」）與定義引用的三個部門（`sales`／`accounting`／`finance`，空的）。同 key 已有任何版本就略過（新版本要走換版，不是重裝）。不建綁定：綁定是案場層的設定，走 `stations/{id}/bindings`。回 `{definitions, strategies, departments}`（這次真的新裝的）。

## 附件

| 方法 | 新路徑 | 舊 | 閘 |
|---|---|---|---|
| GET | `E/executions/{executionId}/attachments` | `/api/energy-ops/executions/:id/attachments` | EXEC(attachment:download) |
| POST | `E/executions/{executionId}/attachments`（multipart；或 JSON `{stagingKey,…}`，見 presign） | 同 | EXEC(attachment:upload) |
| GET | `E/attachments/{attachmentId}/download`（直接回檔案；`?redirect=1` 時 302 到預簽網址） | `/api/energy-ops/attachments/:id/download` | execution 的走 EXEC(download)；batch 的走組織層 download |
| POST | `E/attachment-links/{linkId}/remove` body `{reason}` | `/api/energy-ops/attachment-links/:id/remove` | EXEC(attachment:unlink) |
| POST | `E/uploads/sign`（P6：presign 直傳） | `/api/energy-ops/uploads/sign` | 同上傳 |

## 電費單與收件

| 方法 | 新路徑 | 閘 |
|---|---|---|
| POST | `E/bills/{billId}/invoice-pdf?issued=YYYY-MM-DDTHH:mm&net=未稅金額`（multipart PDF，開票時間為台灣時間，合併單歸主單，同檔重複回 409） | ATTACHMENT_UPLOAD + FLOW_ACT |
| POST | `E/stations/{stationId}/rent-invoice`（multipart PDF，之後以 voucherAttachmentIds 儲存至本期） | ATTACHMENT_UPLOAD + FLOW_ACT |
| POST | `E/bills/ingest` | FLOW_ACT |
| GET | `E/bills` | FLOW_VIEW |
| GET | `E/bills/unmatched` | FLOW_VIEW |
| GET | `E/bills/{billId}` | FLOW_VIEW |
| PATCH | `E/bills/{billId}` | FLOW_ACT（另有模式檢查） |
| GET | `E/bills/{billId}/branch-preview` | FLOW_VIEW |
| GET | `E/bills/{billId}/payouts` | FLOW_VIEW |
| POST | `E/bills/{billId}/submit` | FLOW_ACT |
| POST | `E/bills/{billId}/match` | FLOW_ACT |
| POST | `E/ingest-batches` | FLOW_ACT |
| GET | `E/ingest-batches` | FLOW_VIEW |
| GET | `E/ingest-batches/{batchId}`（先推一次辨識進度） | FLOW_VIEW |
| POST | `E/ingest-batches/{batchId}/attachments`（multipart） | `energy:attachment:upload` |
| POST | `E/ingest-batches/{batchId}/recognize` | FLOW_ACT |
| PATCH | `E/ingest-items/{itemId}` | FLOW_ACT |
| POST | `E/ingest-items/{itemId}/recognition` | FLOW_ACT |
| POST | `E/ingest-items/{itemId}/submit` | FLOW_ACT |
| POST | `E/ingest-items/{itemId}/discard` | FLOW_ACT |
| GET | `E/recognition/status`（新：辨識服務有沒有設定、能不能用） | FLOW_VIEW |

## 主檔與綁定

| 方法 | 新路徑 | 閘 |
|---|---|---|
| GET | `E/stations`（輕量搜尋） | FLOW_VIEW |
| POST | `E/stations`（卡 20261118-0427-a：新增案場，同交易建主電號＋主要受款對象 100% 分配） | MASTER_MANAGE |
| GET | `E/station-list`（可篩 `siteType`、`enabled`；回傳帶 `meterCount`、`projectCodeMissing`） | FLOW_VIEW |
| GET | `E/station-readiness`（可帶 `stationId`；每個案場的電費／租金兩條線狀態、缺項、下一步與任務帶入資料，另回 `canManage`／`canAct`／`summary`；判定見 `docs/2026-12-09-案場兩條線與建檔任務.md`） | FLOW_VIEW |
| PATCH | `E/stations/{stationId}`（卡 A：編輯，整包送上來，重算專案編號） | MASTER_MANAGE |
| GET | `E/unbound-stations` | FLOW_VIEW |
| GET | `E/stations/{stationId}/overview` | FLOW_VIEW |
| GET | `E/stations/{stationId}/geocode` | FLOW_VIEW |
| POST | `E/stations/{stationId}/geocode` | FLOW_ACT |
| GET | `E/stations/{stationId}/meters`（卡 A：電號一對多清單） | FLOW_VIEW |
| POST | `E/stations/{stationId}/meters`（新增電號；有效期重疊回 409 `meter_overlap`） | MASTER_MANAGE |
| PATCH | `E/meters/{meterId}` | MASTER_MANAGE |
| GET | `E/stations/{stationId}/allocations`（卡 A：地主分配清單） | FLOW_VIEW |
| POST | `E/stations/{stationId}/allocations`（新增分配；寫 `allocation.created`） | MASTER_MANAGE |
| PATCH | `E/allocations/{allocationId}`（一般編輯寫 `allocation.updated`；帶 `validTo`＋`changeReason` 寫 `allocation.ended`） | MASTER_MANAGE |
| GET | `E/stations/{stationId}/allocation-history`（讀稽核表，新到舊） | FLOW_VIEW |
| GET | `E/stations/{stationId}/bindings` | FLOW_VIEW |
| GET | `E/stations/{stationId}/bindings/preview` | 依 kind |
| POST | `E/stations/{stationId}/bindings` | kind=workflow：`energy:workflow:manage`；kind=rating：`energy:rating:manage` |
| POST | `E/stations/{stationId}/bindings/switch` | 同上 |
| POST | `E/stations/{stationId}/bindings/end` | 同上 |
| GET | `E/binding-options?kind=` | 依 kind |
| GET | `E/landowners`（卡 A：可篩 `partyType`，回傳帶 `partyType`、`code`、`address`） | FLOW_VIEW |
| POST | `E/landowners`（卡 A：新增受款對象） | MASTER_MANAGE |
| PATCH | `E/landowners/{landownerId}`（卡 A：編輯，整包送上來） | MASTER_MANAGE |
| GET | `E/landowners/{landownerId}` | FLOW_VIEW |
| GET | `E/landowners/{landownerId}/overview` | FLOW_VIEW |
| GET | `E/contracts`（卡 20261118-0810-a2 S1：可篩 `q`、`landownerId`、`stationId`；回傳帶 `stations:[{id,name}]`、`attachmentCount`） | FLOW_VIEW |
| POST | `E/contracts`（新增；`contractNo`／`landownerId`／`validFrom` 必填；`stationIds` 同步 `mn_energy_contract_station`；寫 `contract.created`） | MASTER_MANAGE |
| GET | `E/contracts/{contractId}` | FLOW_VIEW |
| PATCH | `E/contracts/{contractId}`（整包送上來；`validTo` 早於 `validFrom` 回 400 `bad_date_range`；`paymentFrequency` 不在白名單回 400 `bad_payment_frequency`；寫 `contract.updated`） | MASTER_MANAGE |
| PUT | `E/contracts/{contractId}/bill-codes`（body `billCodes`、`expectedBillCodes`；同一交易鎖住合約、比對讀到的舊代號，不同回 409 `contract_bill_codes_changed`、不寫入也不建綁定；相同才只寫 `bill_codes` 並依代號建工作流綁定，回合約＋`workflowBindings`；其他欄位與案場、地主關聯不碰） | MASTER_MANAGE |
| GET | `E/contracts/{contractId}/attachments`（卡 20261118-0810-a2 S2：合約檔清單） | `energy:attachment:download` |
| POST | `E/contracts/{contractId}/attachments`（multipart；合約檔上傳，照抄 `upload_to_execution`） | `energy:attachment:upload` |
| POST | `E/imports/stations`（卡 20261118-0810-a2 S3：multipart `file`＋`dryRun=1|0`，匯入「發電案場清單」；有任何錯整批不寫，回 `{dryRun, created, updated, skipped, errors}`） | MASTER_MANAGE |

閘的常數（照 App 5 `AcEnergyOpsController.ts:88-104`）：
GOVERN_ORG＝department:manage ∪ member:manage；ASSIGN_ROLE＝member:manage；FLOW_ACT＝flow:act；FLOW_VIEW＝flow:view ∪ flow:view-all；FLOW_ADMIN＝flow:admin；ABORT_APPROVE＝flow:abort-approve；MASTER_MANAGE＝`energy:master:manage`（卡 20261118-0427-a 新增：案場／電號／受款對象／地主分配的新增與編輯）（皆 `energy:` 前綴）。

## 回應形狀（本期已實作的部分）

- 清單一律 `{ items }`；流程單清單另帶 `{ tab, scope, total, page, pageSize }`；`assignable-roles` 另帶 `canAssignPrivileged`。
- 會改資料的 task 端點（`claim`、`actions`）回 `{ ok, row }`：`row` 是更新後的那一列（與工作台列同一份 DTO），前端就地替換。其餘動作回 `{ ok: true }`。
- `PUT E/departments/{id}/members/{userId}` body `{ role?: "manager"|"member" }`（預設 member），回 `{ userId, name, role }`；`DELETE` 回 `{ removed }`。
- `GET E/members` 每列 `{ userId, name, email, orgRole, energyRoles: [{uniqueName, name}], departments: [{id, key, name, role}] }`。`DELETE E/members/{userId}` 撤掉該員在本組織的所有授權、成員關係與部門成員列；撤完若組織已無人持有 `energy:govern:org` 或 `platform:rbac:manage` 就整筆拒絕（400 `cannot_remove_last_admin`）。
- 部門列（卡 C／G01）多一欄 `parentId`（`number | null`）。新增、修改可以帶 `parentId`：上層必須是同一個組織、還沒刪除的部門，不然 400 `parent_not_found`；不能把部門掛到自己或自己的下層，不然 400 `department_cycle`；刪除部門時它的子部門改掛到它的上層。
- `GET /api/v1/admin/users/{userId}/relations`（卡 C／G03）回 `{ organizations, projects, departments, grants }`：`organizations` 每列 `{ organizationId, organizationName, role }`；`projects` 每列 `{ projectId, projectName, organizationId, organizationName }`；`departments` 每列 `{ departmentId, path, organizationName, role }`（`path` 是後端組好的完整路徑，例「總管理部 › 會計部門」）；`grants` 每列 `{ roleUniqueName, roleName, scope, scopeName, grantedAt, grantedBy }`（`scope` 是 `organization`／`project`／`resource`，`scopeName` 是對應的組織／專案名稱或資源識別碼）。
- `GET E/executions/{idOrNo}`：純數字當 id，否則當單號（單號在 subject 上，同單號多列時已通過的優先）。回執行摘要＋`tasks`＋模式判定（`mode`、`modeReason`、`canEditSubject`、`canAddAttachment`、`availableActions`、`executionId`）。
- `GET E/executions/{id}/actions?nodeKey=` 回 `{ availableActions, actionBlocked, taskId, claimable, claimedByMe }`（動作已依「我」能不能做過濾）。
- `GET E/delegations?all=1`：預設列「我設的與替我設的」（`all=1` 且有 `energy:delegation:manage` 時列全組織），每列帶 `active`、`mine`、`delegatorName`、`delegateName`。`POST E/delegations/{id}/revoke` 已收回的回 409 `delegation_already_revoked`。
- `POST E/executions/{id}/terminate` body `{ reason }`；已結束（completed／aborted／terminated）的回 409 `execution_not_running`。
- 錯誤碼沿用 App 5：跨組織指到別家的資源回 403 `<resource>_not_in_org`（execution、task、department、station、landowner、definition、version），本組織查無回 404 `<resource>_not_found`。

## 前端第二階段對接時發現的落差（待後端確認；契約本身未改）

對 `rust-port`＠815dfdd 實跑（2026-11-04）。前端都已在 `web/src/api/energy.ts` 吸收或照下面的假設接好。

1. **`GET E/workflows` 不是 `{ items }`**：回 `{ definitions, stuckDays }`（與 App 5 相同）。和「清單一律 `{ items }`」的約定不一致；前端照實讀 `definitions`。要統一的話請一併改這裡，前端轉換表加一行即可。
2. **`GET E/workflows/{id}/nodes/{nodeKey}/tasks` 的 `claimable` 與 `actionBlocked` 互相矛盾**：不是候選人時列上是 `claimable: true` 且 `actionBlocked.code = "notCandidate"`；同一個 task 在 `GET E/executions/{id}/actions` 是 `claimable: false`。工作台列與流程總覽抽屜共用這份 DTO，應該照 `node_actions` 的判法（被擋就不能認領）。
3. **附件那一節（`E/executions/{id}/attachments`、`E/attachments/{id}/download`、`E/attachment-links/{id}/remove`、`E/uploads/sign`）在 rust-port 尚未有路由**（404 `route_not_found`），前端把它們和收件組一起標成「待上線」。
4. **`POST E/uploads/sign` 的形狀契約沒寫**。前端照 App 5：body `{ target: "batch"|"execution", batchId|executionId, mimeType, size, originalFilename }`，回 `{ stagingKey, signedUrl }`（也接受 `uploadUrl`／`url`，可選 `method`、`headers`），之後瀏覽器 `PUT` 原檔（`content-type` = mimeType）到簽名網址，再對原上傳端點送 JSON `{ stagingKey, originalFilename, mimeType, ...欄位 }`。端點不存在時要回 404 `route_not_found` 或 501，前端才會退回 multipart；其他錯誤碼（403、404 `batch_not_found`、413）會直接顯示給使用者。簽名網址指向 MinIO 時要開 CORS（瀏覽器直接 PUT）。
5. **`GET E/recognition/status` 的形狀契約沒寫**。前端讀法：`configured: false`（或 `enabled: false`、`status: "not_configured"`）→「辨識服務未開」；`available: false`（或 `reachable: false`、`status: "unavailable"`）→「暫時連不上」；`configured: true`／`available: true`／`status: "ok"` → 正常；其他或 404 → 不顯示。建議回 `{ configured, available, reason? }`。
6. **候選池在關卡 ready 時快照**：task 進 ready 之後才加進部門的人，仍是 `notCandidate`（工作台看不到、不能認領）。照 App 5 語意是對的，但畫面沒有提示；之後要不要給「重新解析候選池」的管理動作另議。
7. **`GET E/executions` 清單列的頂層 `stationId` 是 null**（`subject.stationId` 有值；以 `stationKey` 開的單）。前端只讀 `subject.*`，不受影響；`stationId` 篩選條件若是比這個欄位會漏。
8. **`POST E/setup/install-defaults` 的稽核**：只看到「發佈了新的計算策略版本」與三筆「新增了部門」，四個流程定義的安裝沒有稽核事件。

### 處理結果（2026-11-04，後端）

- 1：`GET E/workflows` 維持 `{definitions, stuckDays}`（App 5 的形狀，前端已直接使用），這裡記為例外。
- 2：已改。節點待辦清單的 `claimable` 與 `executions/{id}/actions` 同語意＝ready 且我是候選人。
- 6：維持 App 5 行為（候選人在關卡進入 ready 時快照）。部門之後異動不影響已開出的關卡；要重新指派用 `tasks/{id}/reassign`。
- 7：已改。清單列的 `stationId` 在 execution 沒有時退回 subject 推導的值。
- 8：維持 App 5。稽核 registry 沒有「安裝流程定義」事件，install-defaults 只對策略與部門留紀錄。
## 回應形狀：附件、電費單與收件

### 附件

- `GET E/executions/{id}/attachments` → `{ items: [{ id, originalFilename, mimeType, size, hash, status: active|superseded, uploadedByUserId, uploadedAt, supersedesAttachmentId, links: [{ id, taskId, role, seq, note }] }] }`（新到舊）。閘：`energy:attachment:download` ＋ execution 可視度（非參與者 403 `execution_not_visible`）。
- `POST E/executions/{id}/attachments`：multipart 欄位 `file`，其餘 form 欄位 `taskId`、`role`（預設 `submitted`；`added` 另記 `flow.attachment_added`）、`note`、`supersedesAttachmentId`；或 JSON 直傳（見下）。回 `{ id, originalFilename, mimeType, size, hash, status, executionId, ingestBatchId, supersedesAttachmentId }`。錯誤：415 `unsupported_mime_type`（`details.allowed`）、400 `empty_file`／`filename_required`／`file_required`／`task_not_in_execution`／`supersedes_not_in_execution`、413 `file_too_large`、409 `too_many_files`／`execution_quota_exceeded`、502 `storage_verify_failed`（物件沒落地，不寫 DB）。
- `GET E/attachments/{id}/download`：回檔案本體，`Content-Type` 為原 mime、`Content-Disposition` 同時帶 `filename` 與 `filename*=UTF-8''…`。`?redirect=1` 回 302，`Location` 是 15 分鐘的預簽 GET（帶 `response-content-disposition`）。兩種都記 `attachment.downloaded`（best-effort）。execution 的附件走可視度；收件批次的附件只看組織層 `energy:attachment:download`。別家的 403 `attachment_not_in_org`，查無 404。
- `POST E/attachment-links/{linkId}/remove` body `{ reason }` → `{ ok: true }`。只解除連結，附件列與物件都留著；`reason` 空白 400 `reason_required`。閘：`energy:attachment:unlink` ＋ 可視度。
- `POST E/uploads/sign` body `{ target: "batch"|"execution", batchId|executionId, mimeType, size, originalFilename? }` → `{ stagingKey, signedUrl, method: "PUT", headers: { "content-type": mimeType }, expiresInSeconds }`。閘與真正的上傳相同（batch：`energy:attachment:upload` ＋ 批次屬於本組織，查無 404 `batch_not_found`；execution：同上＋可視度）。415／400 `empty_file`／413 照上傳的規則先擋。瀏覽器把原檔 PUT 到 `signedUrl`（網址的主機就是設定的 `EO_S3_ENDPOINT`），再對原上傳端點送 JSON `{ stagingKey, originalFilename, mimeType, …其餘欄位 }`。`stagingKey` 必須以 `energy/staging/u<我的 userId>/<batch-<id>|exec-<id>>/` 開頭（否則 400 `staging_key_invalid`），物件不在 400 `staged_file_missing`；成功或失敗都會刪掉暫存物件。
  - CORS：MinIO 社群版沒有 bucket 層級的 PutBucketCors，預設（`MINIO_API_CORS_ALLOW_ORIGIN` 未設＝`*`）已允許任何來源的 PUT；正式環境若收緊 CORS，要把前端來源加進 MinIO 的 `MINIO_API_CORS_ALLOW_ORIGIN`。直傳失敗時前端仍可退回 multipart。

### 電費單

單據列（`BillView`）：`{ id, stationId, customerNumberRaw, sourceAttachmentId, ocrExtracted, billingPeriodStart, billingPeriodEnd, totalAmount, generationKwh, issuedAt, dueDate, templateId, docType, recognizedDocType, reviewStatus: pendingMatch|pendingReview|reviewed, changedFields: string[], businessKey, documentNo, approvalState }`。三層值：`ocrRaw`（只在詳情）／`ocrExtracted`（辨識抽出值，永不被校對改）／其餘欄位是最終值。金額 `"98765.00"`、度數 `"4321.500"`。

- `POST E/bills/ingest` body `{ ocrJson, sourceAttachmentId? }` → `{ billIds, matched, unmatched }`；一筆都抽不到 422 `nothing_extracted`。
- `GET E/bills?reviewStatus&stationId&limit&from&to` → `{ items: [BillView & { executionId }] }`（`executionId` 是最新一筆流程，null ＝ 尚未送審；`from`/`to` 是計費期間起日的半開區間，格式錯 400 `invalid_date`）。
- `GET E/bills/unmatched` → `{ items: [BillView] }`（例外件）。
- `GET E/bills/{id}` → `BillView` ＋ `ocrRaw`、`station {id,name,customerNumber}|null`、`executions [{id,status,currentNodeKey,businessDate,workflowKey}]`（新到舊）、`ingest {batchId,itemId,originalFilename,attachmentId,submittedAt,submittedByName}|null`、`binding { bound, reason: null|no_station|no_binding|definition_not_published, docType, stationName?, flows: [{workflowKey,workflowName,version,matchedDocType,contractId,contractNo}] }`、`docTypeEditable`，以及模式判定（`mode`、`modeReason`、`canEditSubject`、`canAddAttachment`、`availableActions`、`executionId`）。
- `PATCH E/bills/{id}` body 只收最終值：`customerNumberRaw`、`billingPeriodStart`、`billingPeriodEnd`、`totalAmount`、`generationKwh`、`issuedAt`、`dueDate`（皆可 null）、`docType`、`markReviewed`；其他鍵丟棄。回與 `GET` 相同的整包。模式不是 intake／revise → 403 `subject_not_editable`（`details.mode`）。改電號重新配案場、改電號或期間重算 `businessKey`；流程在跑時改電號／單別 409 `customer_number_locked_by_execution`／`doc_type_locked_by_execution`；沒有案場卻標已校對 409 `station_required_before_review`；單別值域外 400 `invalid_doc_type`。改金額跨過門檻另記 `bill.route_gate_removed`（critical）／`bill.route_gate_added`。
- `GET E/bills/{id}/branch-preview?totalAmount=` → `{ available, reason, definitionId, definitionName, version, currentAmount, previewAmount, nodes: [{nodeKey,name,added}], removed: [{nodeKey,name}] }`；沒案場／沒綁定時 `{ available: false, reason: no_station|no_binding, nodes: [], threshold: null }`；金額不是數字 400 `invalid_amount`。
- `GET E/bills/{id}/payouts` → `{ items: [PayoutView & { strategyName, strategyVersion }] }`（含被取代的）。
- `POST E/bills/{id}/submit` body `{ businessDate? }` → `{ id, status, currentNodeKey, executionIds }`。錯誤：409 `bill_needs_station`、409 `bill_already_submitted`（`details.executionId`）、409 `duplicate_document`／`already_in_review`（`details`：`executionId, status, currentNodeName, submittedByName, submittedAt, subjectId, documentNo?`）、404 `no_binding_for_business_date`。
- `POST E/bills/{id}/match` body `{ stationId }` → `{ id, reviewStatus, stationId }`；送件那一列若是 `unmatched` 一併轉 `extracted`。

### 收件

項目列（`ItemView`）：`{ id, batchId, originalFilename, docType, workflowKey, classifyConfidence, classifyReason, attachmentId, billId, installmentId, executionId, executionIds, status: uploaded|recognizing|classified|extracted|unclassified|unmatched|failed|submitted|discarded, errorMessage, amountMismatch, alreadyPaid, extracted, recognition: RecognitionSummary|null, recognitionErrorCode }`；批次詳情裡再加 `subjectType, subjectId, documentNo, businessKey, approvalState, stationId, reviewStatus, duplicateOfItemId, duplicateOfSeq`（同批重複：第一筆是本尊，`duplicateOfSeq` 是畫面上的第幾筆）。

- `POST E/ingest-batches` body `{ fileCount? , files?: [{ originalFilename, attachmentId?, ocrRaw }], note? }` → 批次詳情。`fileCount` 1–50（400 `no_files`／`too_many_files`）。帶 `ocrRaw` 的檔案直接分類抽取（外部管線）；UI 只開批、再逐檔上傳。
- `GET E/ingest-batches?limit` → `{ items: [{ id, submittedAt, submittedByUserId, submittedByName, fileCount, status, note, counts: {submitted,classified,extracted,unclassified,unmatched,discarded,failed}, pendingCount, billIds, workflowCounts }] }`，未完成的置頂。
- `GET E/ingest-batches/{id}` → `{ id, submittedAt, submittedByUserId, submittedByName, fileCount, status: uploading|recognizing|ready|partial|completed|failed, note, pendingCount, items: [ItemView…] }`。讀取前先對這一批推一次辨識進度。
- `POST E/ingest-batches/{id}/attachments`（multipart `file` 或直傳 JSON）→ `{ id, originalFilename, size, mimeType, itemId }`；閘 `energy:attachment:upload`。
- `POST E/ingest-batches/{id}/recognize` body `{ passwords?: { "<itemId>": "…" } }` → `{ jobId, itemCount, chunks?, skipped?: nothing_to_recognize|tpr_not_configured|no_readable_files|<服務錯誤碼>, configured, batch }`。密碼不落地、不進稽核。
- `PATCH E/ingest-items/{id}` body `{ docType?, workflowKey?, installmentId? }` → `{ id, status, docType, workflowKey, billId, installmentId }`。指定電費單類單別而沒有單時建一張空白單（`bill.created_manually`），item 轉 `unmatched`；指定 `workflowKey` 會釘住（送審不再依綁定解析）；`installmentId` 必須是本組織的期數。
- `POST E/ingest-items/{id}/recognition` body `{ ocrRaw }` → 批次詳情（記 `ingest.recognition_supplied`）；缺 `ocrRaw` 400 `ocr_raw_required`。
- `POST E/ingest-items/{id}/submit` body `{ businessDate? }` → `{ executionId, subjectType, subjectId, executionIds }`。錯誤：409 `item_needs_doc_type`／`item_needs_source_match`／`item_already_submitted`／`item_discarded`／`item_has_no_bill`／`bill_needs_station`／`duplicate_in_batch`（`details: {itemId, seq, originalFilename}`）／`duplicate_document`／`already_in_review`，422 `unsupported_doc_type`，404 `no_binding_for_business_date`。依綁定一次開所有流程（同一交易），每條都接上原檔。
- `POST E/ingest-items/{id}/discard` body `{ reason? }` → `{ id, status }`；已送審 409 `item_already_submitted`。
- `GET E/recognition/status` → `{ configured, available, reason?: tpr_not_configured|tpr_not_ready, batchSize, tickSeconds }`。

辨識驅動：`recognize` 只送第一批（`EO_TPR_BATCH_SIZE`，預設 10、上限 50），其餘留在 `recognizing`；之後每次 tick（批次詳情被讀取時，或背景任務每 `EO_RECOGNITION_TICK_SECS` 秒，預設 60、0 ＝ 不啟動）只問服務一次，完成就寫回並送下一批。同一批同時只有一個 tick（批次 `data.driverLeaseUntil` 的原子租約，3 分鐘）。超過時間預算（每份 120 秒、最少 120 秒）或連不上 → 退回 `uploaded` 並記 `ingest.recognition_failed`；400／413／415 是永久錯誤，直接標 `failed`。停在 `uploading` 超過 10 分鐘的批次由背景任務重送。
# EasyFlow application preparation (2026-11-19)

`GET E/bills/{billId}/easyflow-application` (FLOW_VIEW): read-only draft from saved bill/master data.
Default JSON; `?format=csv` returns UTF-8 CSV. No workflow advancement or EasyFlow submission.
See [EASYFLOW-APPLICATION-EXPORT.md](EASYFLOW-APPLICATION-EXPORT.md) for schema, field provenance and pending rules.

# Landlord rent cycle drafts (2026-11-19)

`GET/POST E/contracts/{contractId}/rent-cycle` reads/saves cycle draft settings.
`GET E/contracts/{contractId}/rent-cycle/bills?start=YYYY-MM-DD` lists same-station candidates.
`POST E/contracts/{contractId}/rent-cycle/preview` checks coverage and computes base rent from confirmed draft inputs.
Saving requires MASTER_MANAGE; other operations require FLOW_VIEW. No payout record, tax calculation, workflow transition, or EasyFlow submission.
See [RENT-CYCLE-HANDOFF-20261119.md](RENT-CYCLE-HANDOFF-20261119.md) for schemas, supported rules and integration boundaries.

Optional backward-compatible Plan fields: `feeKind` (rent/management), `monthlyMinimum` (decimal string), `commercialOperationDate` (YYYY-MM-DD).
Monthly floors require an operation date and within-month receipt amounts; missing coverage is not substituted by the floor. A fully pre-operation cycle has zero base fee; a cycle containing the operation date after its first day requires clarification rather than automatic proration.
Preview adds `monthlyBreakdown`, `feeKind`, and `chargeStatus`; tax and payable remain pending. Details: [CONTRACT-RULES-20261119.md](CONTRACT-RULES-20261119.md).

Three additional `kind`s (2026-11-26): `fixedAnnual` requires `annualAmount` (whole-contract annual amount, no area/unit price); `annualTiered` requires `annualAmount` (經營年租金 baseline) and `sharePercent` (售電回饋%) with `months` fixed at 12, and looks up the 39-row school-roof tier table (獅甲公證書第五條第二項) to produce `referenceRent`/`ratioPercent`/`tierPercent`, returning an issue instead of `baseRent` when the ratio reaches 200%; `kwhRate` requires `ratePerKwh` and `sharePercent`, computing each bill as kwh × rate × share%.
T-12 rounding (2026-11-26): every line — each selected bill, each month under a monthly minimum, or the single fixed-area/fixed-annual period — is rounded to a whole yuan first and then summed; `roundingPlaces` is kept only so older saved plans still deserialize and no longer affects the computed `baseRent`.
T-11 cross-period bills (2026-11-26): a bill whose billing period is valid but falls outside the settlement period now returns the issue "計費期間跨結算期，與 PM 11/25 確認不符，請人工確認" for manual confirmation, instead of being silently rejected as incomplete.

# 2026-12-09～2026-12-15 異動（5f2e0d6..d0e73ca，對齊 d0e73ca）

逐筆核對 `5f2e0d6..d0e73ca` 的路由註冊（`crates/eo-energy/src/**/mod.rs` 的 `cfg.<method>(&path(..))`）、handler、閘與錯誤碼。區間內**新增 2 條路由**，沒有刪除路由；其餘是既有端點的行為與錯誤碼異動。背景說明見 [2026-12-15-系統架構與規則更新總覽.md](2026-12-15-系統架構與規則更新總覽.md)。

## 新增端點

| 方法 | 路徑 | 閘 | 說明 | 程式 |
|---|---|---|---|---|
| POST | `E/ingest-batches/{batchId}/mail-source` | FLOW_ACT | 收信工具回報這一批原檔的郵件來源。body `{ mailSources: [{ messageId, receivedDate \| receivedAt }] }`；`receivedAt` 為 RFC 3339 時換算台灣日期。與既有 `data.mailSources` 去重合併，回 `{ updated: true }`。錯誤：400 `mail_sources_required`（不是陣列）／`too_many_mail_sources`（超過 50）／`mail_message_id_required`／`invalid_mail_received_date`；批次不存在 404 `batch_not_found`、屬於別的組織 403 `batch_not_in_org`。 | `ingest/handlers.rs::set_mail_source`、`ingest/mail_dates.rs`（30ccf7f 前後、fef1d49） |
| POST | `E/stations/{stationId}/rent-invoice` | `energy:attachment:upload` ＋ FLOW_ACT | 上傳租金代付案（恩富三案）的 ERP 發票 PDF，附件歸屬「租金案場」（`tbl_energy_attachment.rent_station_id`，migration 0118），存放前綴 `energy/rent/{stationId}/`。multipart `file` 或直傳 JSON（同 `uploads/sign` 流程）。只收 `application/pdf`、副檔名 `.pdf`、檔頭 `%PDF-`，否則 422 `invalid_invoice_pdf`；案場不存在 404 `station_not_found`；其餘上傳錯誤同附件上傳（415／413／409 配額）。回附件摘要（同 `POST E/executions/{id}/attachments`）。 | `attachments/handlers.rs::rent_invoice`（d0e73ca） |

## 認證與安全入口（ac0ae5b）

不新增後端路由；以環境變數切換模式。

- 後端設 `EO_GATEWAY_KEY`（32 位元組、64 字 hex；格式錯則啟動失敗）後進入「安全入口模式」：
  - `CurrentUser`／`MaybeUser` 只認入口送來的 `x-eo-proof: <unix秒>.<userId>.<HMAC-SHA256 hex>`（簽 `時間\nuserId\nmethod\nuri`，時差超過 30 秒無效），忽略 cookie 與 bearer；使用者須存在且未停用。
  - `POST /api/v1/auth/login`、`POST /api/v1/auth/register` 回 403 `entra_required`。
  - 未設 `EO_GATEWAY_KEY` 時行為與 12-14 以前相同（session token）。
  - 程式：`crates/eo-platform/src/auth.rs::gateway_actor`／`identify`、`core.rs`（`gateway_key`）、`plugins/authn.rs`。
- 入口 `scripts/secure-access/gateway.mjs`（Node）：
  - 對使用者（HTTPS，`web`）：`GET /auth/mode` 回 `{"mode":"entra"}`；`GET /auth/entra/login` 302 到 Microsoft Entra（OIDC）；`GET /auth/entra/callback` 驗證後以 Entra Object ID 對應平台 userId（可另限群組）；`POST /api/v1/auth/logout` 清入口 session；入口擋下 `/api/v1/auth/login`、`/api/v1/auth/register`（403）；未登入打 `/api/*` 回 401。
  - 對兩個本機工具（mTLS，`servicePort`）：以用戶端憑證指紋分辨 `intake`（收信）與 `ef`（EasyFlow 自動化），各自映射到獨立的服務帳號 userId，只放行 `/api/v1/orgs/{org}/energy/` 下的白名單：
    - `intake`：`GET ingest-batches/{id}`、`GET bills/{id}[/easyflow-application|/rent-payment]`、`GET stations/{id}/rent-payment`、`GET archive/config|tasks`、`POST ingest-batches[/{id}/mail-source|/attachments|/recognize]`、`POST archive/tasks/{id}/claim|report`；
    - `ef`：`GET ef-tasks`、`POST ef-tasks/claim`、`POST ef-tasks/{id}`、`POST ef-tasks/{id}/resolve`；
    - `GET attachments/{id}/download` 只放行該工具 10 分鐘內領取（`claim` 回應）到的附件 id；其餘 403。
  - 工具端 `scripts/secure-access/service-client.mjs`：只允許打同一 org 的 `energy/` 路徑，移除 cookie／authorization、拒絕 3xx；工具旁有 `service-config.json` 才啟用，否則沿用舊模式。
- 設定與切換步驟見 `scripts/secure-access/README.md`；測試 `scripts/secure-access/test/access.test.mjs`、`tests/energy_ef_tasks.rs::secure_gateway_approved_task`。

## 主檔：案場電號（edee5a0、f49724f）

| 方法 | 路徑 | 閘 | 異動 |
|---|---|---|---|
| POST | `E/stations`、`E/onboard` | MASTER_MANAGE | 電號**一律必填**（12/16 方案 A，取代 edee5a0 的無電號例外）：`customerNumber`（`onboard` 為 `station.customerNumber`）正規化後（只留 ASCII 英數、轉大寫）至少要有一個字元，否則 400 `station_meter_required` —— 空白、純符號、純中文都算沒有；**不再接受** `noMeterException`／`noMeterReason`（帶了也照電號規則判斷，`meter_exception_conflict` 已移除）。無正式台電電號的特殊案場請自訂唯一英數代號（例 `NO-METER-01`）。電號（正規化後，例 `no-meter-01` 與 `NO-METER-01` 相同）已是任一案場主電號或電號明細 409 `station_meter_duplicate`。只擋新增：既有缺電號舊案場（`customer_number IS NULL`）照常查看、`PATCH` 其他欄位，匯入流程不受影響。 |
| POST | `E/stations/{stationId}/meters` | MASTER_MANAGE | 新增電號時另查「其他案場主電號」（舊主檔可能只有主電號沒有明細），撞到 409 `station_meter_duplicate`（既有 409 `meter_overlap` 不變）。 |
| PATCH | `E/meters/{meterId}` | MASTER_MANAGE | 電號更正（f49724f）：body 可只帶 `customerNumber`（其餘欄位沿用原值，不再被清掉）；帶 `expectedCustomerNumber` 與現值不同 409 `meter_changed`（樂觀鎖，列以 `FOR UPDATE` 鎖住）；body 不是物件 400 `invalid_meter`；合併後沒有電號 400 `customer_number_required`。改號時：撞其他案場主電號 409 `station_meter_duplicate`；若改的是案場**主電號**，同交易改 `tbl_energy_station.customer_number` 並把此案場的工作流綁定 `station_key` 換成新號（舊電費單與執行紀錄不動），若新號已被別的綁定使用 409 `meter_binding_conflict`、主檔被同時改掉 409 `meter_changed`。每次改號寫稽核 `meter.number_changed`（payload `stationId`、`before`、`to`、`primary`）。 |
| GET | `E/stations/{stationId}/meters` | FLOW_VIEW | 每筆電號多回 `numberHistory: [{ at, actor, before, to }]`（新到舊，讀 `meter.number_changed` 稽核）。 |

## 收件、財務審核與 EF 自動送審（8aeffdc、5a0a36e、4ebf053、0274690）

| 方法 | 路徑 | 閘 | 異動 |
|---|---|---|---|
| POST | `E/ingest-items/{itemId}/recognition`、`E/ingest-batches/{batchId}/recognize` | FLOW_ACT | 已送審的項目不可重新辨識：409 `submitted_item_cannot_be_rerecognized`。 |
| POST | `E/ingest-items/{itemId}/submit` | FLOW_ACT | 佐證文件（`supporting`）不是電費單，送審 409 `supporting_document_not_a_bill`；送審電費單時同交易以 `markReviewed` 補完校對確認（內部轉換失敗 400 `invalid_review`）。 |
| GET／POST | `E/bills/{billId}/easyflow-application` | GET：FLOW_VIEW；POST：FLOW_ACT | 新增 query `purpose=primary\|payment`（其他值 400 `invalid_application_purpose`）；`payment` 取同一電費單的「代付付款」副單，沒有副單 404 `companion_payment_not_applicable`；`primary` 另回 `relatedApplications`。`format` 增 `ledger`（其他 400 `invalid_export_format`）。天能開票的預計收款日（0274690）：公司代碼 049／050（綠順／綠青）取申請當月月底，其餘取天能主單**首次收信日**（`mail-source` 回報的最早日期）加一個月、次月無同日取月底；缺收信日留空待財務填；已填日期保留。 |
| GET | `E/ef-tasks` | FLOW_ADMIN | 回 `{ items, capabilities: { automaticSubmission: true } }`；每列含 `state`、`attempt`、`history`、`kind`（`bill`／`rent`）。 |
| POST | `E/ef-tasks/claim` | FLOW_ADMIN | body `{ worker }`（缺 400 `worker_required`）。領取前把逾 10 分鐘的 `submitting` 轉 `submission_unknown`、逾 10 分鐘的 `claimed` 轉 `needs_attention`（不自動重排，避免重複填單）。 |
| POST | `E/ef-tasks/{taskId}` | FLOW_ADMIN | 回報狀態。`state` 限 `claimed`／`submitting`／`submitted`／`submission_unknown`／`awaiting_manual_submit`／`needs_attention`（400 `invalid_task_state`）；必帶 `saved: false`（400 `independent_save_not_supported`）與領取 `token`（400 `claim_token_required`，非領取中 409 `claim_not_active`）；`submitted` 須 `submitted: true` 且附送出回執（422 `submission_receipt_required`）；`submission_unknown` 不可帶 `submitted`（400 `unknown_is_not_unsent`）；其餘狀態 `submitted` 須為 `false`（400 `invalid_submission_flag`）；`submitting`／`awaiting_manual_submit` 須附完整填單證據（422 `task_completion_evidence_required`）；來源單據已變 409 `task_source_changed`（任務轉 `needs_attention`）；狀態轉移不合法 409 `invalid_task_transition`。migration 0117 擴充 `tbl_energy_ef_task.state`（加 `submitting`、`submitted`、`submission_unknown`）。 |
| POST | `E/ef-tasks/{taskId}/resolve` | FLOW_ADMIN | body `{ action: retry\|close\|cancel, reason, oldFormClosed: true }`；錯誤 400 `invalid_resolution`／`resolution_reason_required`／`confirm_previous_form_closed`。 |

## 歸檔（f4ce4d1、069d4bb）

| 方法 | 路徑 | 閘 | 異動 |
|---|---|---|---|
| POST | `E/archive/config` | FLOW_ADMIN | 新增日期依據（`noticeYearMonth`／`billingPeriodStart`／`billingPeriodEnd`／`issuedAt`）、年制（`gregorian`／`roc`）、版面（`legacy`／`finance`）與公司資料夾別名；錯誤 400 `invalid_archive_date_setting`／`invalid_archive_layout`／`invalid_archive_folder_label`。GET 另接受 `energy:flow:view-all`。 |
| POST | `E/archive/tasks/{attachmentId}/report` | FLOW_ADMIN | 受保護 PDF 改存加註副本時，須回報原件路徑（在歸檔根目錄下、不含 `..`）與 64 字 hex 的加註檔雜湊，否則 400 `annotated_archive_evidence_required`。 |

## 租金：規則、收款人異動、分戶與歷史重送防護（aac2478、8186295、10596ba、537c82d、d0e73ca）

| 方法 | 路徑 | 閘 | 異動 |
|---|---|---|---|
| POST | `E/stations/{stationId}/rent-rules` | MASTER_MANAGE | **收款人異動**（d0e73ca）：body 帶 `id`、`expectedVersion` 與 `recipientChange`。一般案件 `recipientChange = { effectiveFrom, owner, payee, kind: individual\|company, reason }`，依結算期末日套用；恩富三案（規則 `sourceProjectCode` 為三個代付專案之一）改填 `{ periodStart, periodEnd（完整一年）, owners: [{ parcel, owner, payee, area }], reason }`，依公頃年租單價計全案金額並另加 5% 稅。異動只追加到 `rule.recipientHistory`（含 `version`、`actor`、`at`），原合約欄位不改。錯誤：版本不符 409 `rent_rule_changed`；沒有原規則 422 `rent_rule_required`；該期已「資料確認」409 `recipient_period_confirmed`；同一代付專案已在別的案場建歷程 409 `use_original_project_station`；內容不合 422 `recipient_invalid`（`details.message`）。不帶 `recipientChange` 卻改動 `recipientHistory`、或已有歷程時改 `payee`／`sourceProjectCode`：409 `recipient_history_protected`。其餘規則驗證 422 `rent_rule_invalid`。新規則型別：`annualReference` 的兩種校舍續約級距（537c82d，綁定專案、5% 門檻與 12 個月，否則列為缺項）；二期併入一期（10596ba，`settledThroughProject`，回 sourceBlocker 不重複付款）。 |
| GET | `E/stations/{stationId}/rent-payment` | FLOW_VIEW | 每期依期末日只套用當時生效的收款人版本（`rule.recipient`、`originalPayee`）；恩富三案每個年度一列代付項目（`agencyProject`、`ownerDetails`、`taxMode: added`、`invoiceTiming: before`）；同期已有歷史付款紀錄時帶 `historicalPayment` 與 `sourceBlockers`（勿重送）；回 `mailReceivedDate`／`mailDateEvidence`（只取收入來源原件的收信日）。 |
| POST | `E/stations/{stationId}/rent-payment/application` | 存草稿 FLOW_ACT；`action=confirm` 另須租金審核組成員（或 `energy:flow:admin`），否則 403 `rent_review_group_required` | 確認時同交易建立 EF 租金任務（`handoff`）。恩富三案：`invoiceTiming` 必須 `before`，確認時必須恰好一張 `rent-invoice` 上傳的 PDF（422 `agency_invoice_required`／`agency_invoice_invalid`），同一張發票（同雜湊）已被別期確認用過 422 `agency_invoice_already_used`。合併付款群組（共用電號分戶）重新讀全部成員：成員設定缺 422 `rent_group_meters_missing`／`rent_group_meters_invalid`、電號對不到唯一案場 422 `rent_group_station_not_unique`、成員缺同期規則 422 `rent_group_period_or_rule_missing`；歷史付款紀錄不一致或缺另一電號同期資料時不能先送一半。既有錯誤：`application_source_changed`／`application_draft_changed`（409）、`rent_sources_incomplete`（422）。 |

## 行事曆資料流（MPW84）

`GET E/calendar-feed?from=YYYY-MM-DD&to=YYYY-MM-DD[&stationId=1,2][&companyId=3][&kind=billForecast,billExpected][&status=pending,overdue]`，閘 FLOW_VIEW（與舊行事曆相同）。

- `from`、`to` 必填，`to ≥ from`，最多 400 天（`maxRangeDays`）；違反回 400 `range_required`／`invalid_range`／`range_too_long`。清單跨更長的範圍由前端分段載入（每段 ≤ 12 個月）。
- 回 `{ from, to, today, items, stats, pendingConfirm, options, maxRangeDays }`；`stats`（`total`／`pending`／`overdue`／`done`／`estimated`）與 `items` 用同一套篩選算，數字與展開一致。`options` 是可選的公司（案場 `spv_payee_id`）與案場。
- `items[]`：`id`、`date`、`kind`、`title`、`status`（`pending`／`overdue`／`done`／`cancelled`／`estimated`）、`dateType`（日期本身的性質：`estimated` 預估／`trial` 試算／`planned` 依 B03 設定推算／`explicit` 明訂／`actual` 實際；正式事件講的是排定日，記了實際發生日也不改成 `actual`）、`basis`（日期依據文字）、`nextStep { key, label, done }`、`stationId`／`stationName`／`companyId`／`companyName`、`source { type: energyStation|energyBill|energyStationRent, id }`（前端決定路由）、`editable`（只有正式事件可記實際發生日）、正式事件另有 `eventId`、`scheduledDate`（排定日＝`date`）、`occurredOn`（實際發生日，與排定日分列；前端詳情分兩列，唯讀也看得到）。
- `kind`：
  - 正式事件（提醒規則照舊）：`contractExpiry`、`contractRenewal`、`billExpected`（B03 25 日未收檢查）、`rentCalculationReady`、`rentPaymentDue`、`rentVoucherDue`、`installmentDue`、手動事件。
  - 只顯示、不寫表、不發通知、不轉逾期：
    - `billForecast` 預估收單：同組（案場＋電號＋來源種類）最近 3～12 期「有效附件首次收信日」（作廢附件與上傳日不算），月差眾數（≥ 2/3）＋日號中位數（.5 進位）、月底截短；`forecast { sampleCount, dayMedian, dayLow, dayHigh, confidence, monthOffset }`。1～2 期上期同日順延一個週期、`confidence=low`；跨月不穩、無歷史或沒有週期不出預估，列在 `pendingConfirm`。已收的那一期由 `billReceived` 取代。**同期已到件與日期樣本分開判斷（母場審查 1）**：同組同一期（期末年月）已有有效單（未刪、未被辨識取代、附件未作廢；不論有沒有收信日，例如手動上傳沒有 `mailSources`）就不出該期預估、往下一期推；沒有收信日的單不進樣本、不補造實收日（照舊列 `pendingConfirm`「沒有收信日」）；作廢後該期預估恢復。
    - `billReceived` 實收（日期＝首次收信日）＋下一步：指認案場 → 補合約 → 校對 → 平台資料審核 → 付款類「匯款或核對自扣」（單上有明確自扣欄位才標自扣）／開票類「建立 EF 開票申請」→ 已登錄發票顯示「已開票（發票登錄日）」並 `done=true`。
    - `billPaymentDue` 繳費期限：只依電費單 `dueDate`；沒有期限的付款類單列 `pendingConfirm`，不推定逾期。
    - `billReceiptExpected` 天能預計收款：沿用 EF 開票申請的 `expectedReceiptDate`（含綠青／綠順月底例外），與開票步驟分列。
    - `rentPaymentPlanned` 租金付款日：租金申請頁的有效付款日與來源（`paymentDateSource`：草稿＞案場設定＞明訂日期＞來源附件首次收信日最晚者＋10 日曆天）；只有收信日＋10 標 `trial=true`、`dateType=trial`、`status=estimated`。已存草稿的付款日已有正式 `rentPaymentDue` 事件，不重複列。缺日期列 `pendingConfirm`，不補固定天數（Q-21、Q-22、Q-54）。
- `pendingConfirm[]`：沒有日期的下一步（`kind`、`title`、`reason`、`nextStep`、`source`、`status=pending`）；全部回傳、不受查詢日期範圍限制（`pendingConfirmScope` 說明），套用案場、公司、種類、狀態篩選（狀態篩選不含 `pending` 時為空）。有收信日但下一步沒有期限的未完成單（開票、校對、審核等）也列在這裡，不推定逾期。
- `formal`（是否通知，與 `dateType` 分開）：`true`＝事件表裡的正式事件，照既有提醒規則發通知、轉逾期；`false`＝只顯示、不寫表、不發通知、不轉逾期（預估收單、實收與下一步、繳費期限、天能預計收款、租金付款日、B03 未來月份檢查）。`false` 不等於推算：實收是 `actual`、繳費期限與天能收款是 `explicit`、預估 `estimated`、租金收信日＋10 `trial`、B03 未來月份 `planned`。
- B03 未來月份（驗收退回 1）：`billExpected` 規則啟用、案場啟用且 `billReminderSchedule` 有效時，依 `firstDueMonth`、月／雙月逐月推算查詢範圍內的 25 日檢查（`id=billExpectedPlan:*`、`dateType=planned`、`formal=false`）；同案場同日已有正式事件不重複。到齊判斷同檢查器：同計費期、未作廢、`expectedDocTypes` 每一種都有 → `done`；部分到件 `nextStep.key=partial` 並列出缺的種類。
- 天能預計收款（驗收退回 2）：開票（含登錄發票）不等於收款，登錄後仍顯示 `billReceiptExpected`（下一步「確認天能是否入帳」）。合併電號（同附件、同一組 `meterGroup.meters`）主單＝最小 id，其他電號 `nextStep.key=invoiceByLeader`、`done=true`，不另催、不出收款。
- `source`（追加交辦）：依實際關聯指到最相關的資源。`energyContract { id, landownerId }`（合約到期、續約、保證金期數；前端落在受款對象的合約頁籤並標示該合約，沒有受款對象時落合約清單）、`energyStationBill`（25 日檢查、預估收單、收單待補設定；案場電費頁籤）、`energyStationRent`（租金類；案場租金頁籤）、`energyBill`（實收、繳費期限、天能預計收款）、`energyStation`／`energyLandowner`（手動事件依掛的案場或受款對象）；都沒有關聯時是 `null`，不造假連結。落點頁沿用各頁原有權限（唯讀角色可讀、不能寫）。
- 天能預計收款（驗收退回第 2 次）：依開票申請的有效 `expectedReceiptDate`（承辦手填／草稿已存值優先，其次收信日＋1 個月、綠青／綠順申請月底）判定是否落在查詢區間，不以收件日硬截、不要求一定有收信日；算不出也沒有已存值時列 `pendingConfirm`，不猜。已開票但申請日只是系統預設的「今天」、又走月底例外時，視為無有效日期（避免每天移動）。
- 預估分組（驗收退回 3）：案場＋電號＋來源種類；電號取單上原始電號正規化，沒有才用 `station_meter_id` 查回電號；兩者皆無不分組。停用或已刪案場不出預估、不出待補設定；單指向已刪案場不會讓整頁失敗。

## 前端路由數

`web/src/api/energy.test.ts` 的端點數斷言：MPW84 加 `GET /calendar-feed` 後為 119。
