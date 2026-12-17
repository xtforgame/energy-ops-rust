import * as React from 'react';
import {
  Box, Typography, Button, Table, TableHead, TableBody, TableRow, TableCell,
  Stack, Tooltip, IconButton, TextField, Alert, Tabs, Tab, Chip, MenuItem, Select, Menu,
  Dialog, DialogTitle, DialogContent, DialogActions,
} from '@mui/material';
import RefreshIcon from '@mui/icons-material/Refresh';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import DownloadIcon from '@mui/icons-material/Download';
import SaveIcon from '@mui/icons-material/Save';
import InboxIcon from '@mui/icons-material/MoveToInbox';
import LinkIcon from '@mui/icons-material/Link';
import CloseIcon from '@mui/icons-material/Close';
import OpenInFullIcon from '@mui/icons-material/OpenInFull';
import CloseFullscreenIcon from '@mui/icons-material/CloseFullscreen';
import MoreHorizIcon from '@mui/icons-material/MoreHoriz';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import { energyHttp, energyBase, attachmentDownloadUrl, uploadViaStorage } from '@/api/energy';
import { useNotify, useTranslate } from 'react-admin';
import { useNavigate } from 'react-router-dom';
import { useSelection } from '@/platform/selection/store';
import { apiErrorCode, apiErrorPayload } from '../../../dataProvider/apiError';
import {
  EnergyPageFrame, EmptyRow, StatusChip, jvTokens, SourcePreviewFrame,
} from './shared';
import RecognitionNote from './RecognitionNote';
import { stationRoute, ingestBatchRoute, executionRoute, billRoute } from './routes';
import FlowGraph from './FlowGraph';
import ActionBar, { type TaskAction, type ActionBlocked } from './ActionBar';
import FieldDiffGrid, { billFieldLabelKey, type ReviewField } from './FieldDiffGrid';
import {
  ReviewSplitToggle, ReviewWorkbench, WhenVisible, WorkbenchAlert, WorkbenchBar, useReviewSplit, workbenchToolbarHeight,
  type WorkbenchLayout, type WorkbenchPane,
} from './reviewLayout';
import BillDocTypeField from './BillDocTypeField';
import BillReviewGroupField from './BillReviewGroupField';
import EasyFlowApplication, { type PreviewTriggerHandle } from './EasyFlowApplication';
import RentPaymentPreview from './RentPaymentPreview';
// 第四個「接縫」：欄位在原檔上的位置。mock 也是介面 —— 真 OCR 接上時這頁不用改。
import {
  sourceFieldBoxes,
  billReviewFieldsFor,
  ALL_BILL_REVIEW_FIELDS,
  BILL_DETAIL_FIELDS,
  BILL_DETAIL_FIELD_KEYS,
  recognitionSummary,
  type SourceFieldBox,
} from 'common/plugins/EnergyOpsCommonPlugin/taipowerExtractor';

interface StationOption { id: number; name: string; customerNumber: string | null; noMeter?: boolean; hasContract?: boolean }

/** 附件類別：封閉代碼，照後端 `eo_domain::attachment_limits::AttachmentCategory`。 */
const ATTACHMENT_CATEGORIES = ['taipowerNotice', 'bankbookCopy', 'transferList', 'approvalSheet', 'receipt', 'other'] as const;

// 欄位清單與那一格的呈現規則都在 `FieldDiffGrid` —— 這裡只是消費它。

interface BillDetail {
  id: number;
  stationId: number | null;
  customerNumberRaw: string | null;
  sourceAttachmentId: number | null;
  /** 上游送件批次（沒有＝遷移／seed 建的單，不是錯誤）。 */
  ingest: {
    batchId: number; itemId: number; originalFilename: string | null;
    attachmentId: number | null;
    submittedAt: string | null; submittedByName: string | null;
  } | null;
  ocrRaw: Record<string, any>;
  ocrExtracted: Record<string, any>;
  reviewStatus: string;
  changedFields: string[];
  station: { id: number; name: string; customerNumber: string } | null;
  executions: Array<{
    id: number; status: string; currentNodeKey: string; businessDate: string;
    /** 哪一條流程 —— 一張單可以同時開多條（核可 ＋ 開發票）。 */
    workflowKey?: string | null;
  }>;
  /**
   * **後端是模式的唯一真相**（`LIFECYCLE.md §6.4`）。
   *
   * 前端的唯讀只是**體驗**不是防線 —— `PATCH /bills/:id` 自己會再判一次、
   * `act`/`readonly` 一律 403。但只有後端擋是不夠的：
   * 一個看起來可以編輯、按下去才說「不能改」的頁面，
   * 使用者已經把校對的工做完了。**最貴的失敗時機。**
   */
  businessKey?: string | null;
  documentNo?: string | null;
  mode?: 'intake' | 'revise' | 'act' | 'readonly' | 'denied';
  modeReason?: {
    code: string; nodeName?: string | null; assigneeHint?: string | null; at?: string | null;
  } | null;
  canEditSubject?: boolean;
  canAddAttachment?: boolean;
  [k: string]: any;
}

/**
 * 單據詳情的**內容**（`LIFECYCLE.md §8.4`）——
 * 全案最重的一塊，而且**全站只有這一份實作**。
 *
 * 它有兩個容器，內容一模一樣：
 *
 * | 容器 | 用在哪 | 差別 |
 * |---|---|---|
 * | `ReviewConsolePage` | 路由 `#/energyBillConsole/:id` | 有返回鍵 |
 * | `BillDetailDrawer` | 「我的工作」的抽屜 | 有「第 N / M 筆」＋佇列語意的動作列 |
 *
 * **不要為抽屜複製一份。** 複製出來的那份會在第三次改版時開始說謊 ——
 * 而第三次改版一定會發生，因為這是全案最重的一頁。
 *
 * 佇列模式（`queue` 有值）只改**兩件事**：動作按鈕的文案、以及做完之後往哪去。
 * 載入、欄位、流程圖、附件、理由對話框**全部共用同一份程式碼**。
 *
 * ---
 *
 * P3 單據詳情／校對台（`FRONTEND.md §2-P3`、`REQUIREMENTS.md §五-4`）。
 *
 * 版面（雙欄，僅桌機）：
 * ```
 * ┌──────────────┬──────────────────────────┐
 * │ 左：原檔      │ 右：辨識值 vs 最終值       │
 * ├──────────────┴──────────────────────────┤
 * │ 流程圖（C2 的元件）＋ 動作按鈕列           │
 * ├─────────────────────────────────────────┤
 * │ 附件 ｜ 稽核歷程 ｜ 血緣  —— 分頁籤        │
 * └─────────────────────────────────────────┘
 * ```
 *
 * **這頁的核心是「辨識值與最終值並排」**（`DESIGN.md §1.4` 的三層值）：
 * **不要用最終值覆蓋辨識值的顯示** —— 「OCR 準不準」要看得出來，
 * 否則沒人知道該不該繼續信任辨識結果。被人工改過的列要標出來。
 *
 * 校對只動 ③ 最終值。`ocrRaw` / `ocrExtracted` 一個字都不能碰（後端也擋著）。
 *
 * **窄螢幕**：`REQUIREMENTS.md 附錄 A.4` 標了「OCR 頁僅桌機」，
 * v1 顯示一句「請用桌機開啟」的擋板（`FRONTEND.md §8-3` 可改）。
 */
export interface BillDetailQueue {
  /** 第幾筆（1-based）／共幾筆 —— 佇列的進度感，沒有它使用者不知道還要多久。 */
  index: number;
  total: number;
  /** 這一筆處理完 → 換下一筆（跳過已處理的）。到底了容器自己關掉抽屜。 */
  onNext: () => void;
  /** 處理完就關掉（不接下一筆）。 */
  onClose: () => void;
  /** 動作成功後把**更新後的那一列**交回容器，讓它就地替換（不重抓整頁）。 */
  onRowChanged?: (row: any) => void;
  /** 這一筆對應的 task —— 佇列模式下動作打的是 task 不是 bill。 */
  taskId?: number | null;
  /**
   * **這個待辦屬於哪一條流程**。
   *
   * 一張單現在可以同時開多條（核可 ＋ 開發票），而抽屜以前一律綁
   * `bill.executions[0]` —— 於是主管點開「承辦確認」那一筆時，
   * 抽屜綁到的是**另一條**流程，畫面說「這一關沒有待處理的任務」，
   * 按鈕一個都沒有。使用者看到的是「點開來什麼都不能做」。
   */
  executionId?: number | null;
  /** 還沒認領時要畫〔認領並開始處理〕。 */
  claimable?: boolean;
  claimedByMe?: boolean;
}

export interface BillDetailBodyProps {
  billId: number;
  /** 有才畫返回鍵。路由頁傳 navigate、抽屜傳關閉。 */
  onBack?: () => void;
  /** 有值 ＝ 佇列模式（在「我的工作」的抽屜裡）。 */
  queue?: BillDetailQueue | null;
  /**
   * 容器（抽屜）交進來的控制項 —— 畫進**唯一的頂部列**，不再另疊一層 header。
   * 沒給就不畫（整頁路由沒有寬度切換與關閉鍵）。
   */
  chrome?: BillDetailChrome | null;
  /** 精實列高（整頁路由：上面還有一條 AppBar，頂部列與工具列要更薄）。 */
  dense?: boolean;
}

export interface BillDetailChrome {
  /** 「第 N / M 筆」佇列進度（`drawer-progress`）。 */
  progress?: string;
  /** 抽屜寬度：全螢幕 ↔ 側邊 56%（`drawer-width-toggle`）。 */
  width?: 'full' | 'side';
  onToggleWidth?: () => void;
  /** 關閉抽屜（`drawer-close`）。 */
  onClose?: () => void;
}

const BillDetailBody: React.FC<BillDetailBodyProps> = ({
  billId, onBack, queue, chrome, dense = false,
}) => {
  const notify = useNotify();
  const translate = useTranslate();
  const navigate = useNavigate();
  const orgId = useSelection()?.organizationId;

  const [loading, setLoading] = React.useState(false);
  const [denied, setDenied] = React.useState(false);
  const [bill, setBill] = React.useState<BillDetail | null>(null);
  const [draft, setDraft] = React.useState<Partial<Record<ReviewField, string>>>({});
  /** 卡 B S3：電費單明細 19 欄（＋通知單號），獨立一份草稿、獨立存檔，不混進上面 7 欄的。 */
  const [detailDraft, setDetailDraft] = React.useState<Partial<Record<string, string>>>({});
  const [tab, setTab] = React.useState(0);
  const [attachments, setAttachments] = React.useState<any[]>([]);
  const [audit, setAudit] = React.useState<any[]>([]);
  /** 卡 G3：finance 沒有 `energy:audit:view`，/audit-events 回 403——要分得出「沒權限」
   *  跟「真的沒資料」（HF11，B 文案），不能兩種都顯示「沒有資料。」。 */
  const [auditDenied, setAuditDenied] = React.useState(false);
  const [lineage, setLineage] = React.useState<any[]>([]);
  const [actions, setActions] = React.useState<TaskAction[]>([]);
  /** 不能做事時後端會說**為什麼**（C7 增補 A）。前端不自己算。 */
  const [blocked, setBlocked] = React.useState<ActionBlocked | null>(null);
  /** 這一關的「本關要求」：`.../executions/:id/actions` 頂層回的，每項帶 met（流程引擎：必傳附件／必填欄位）。 */
  const [reviewInfo,setReviewInfo]=React.useState<any>(null);
  const [requirements, setRequirements] = React.useState<any[]>([]);
  /** 按下動作被 422 step_requirements_unmet 擋下時，逐項列出缺項。 */
  const [requirementsBlocked, setRequirementsBlocked] = React.useState<{ missingAttachments: string[]; missingFields: string[] } | null>(null);
  const [openTaskId, setOpenTaskId] = React.useState<number | null>(null);
  /**
   * 這一關**認領了沒**（後端給，前端不自己從 state 推）。
   *
   * 人工關卡要 assignee 才做得了動作。這一頁原本沒有認領的入口 ——
   * 認領在【9】被搬進「我的工作」的抽屜，於是從流程單／單據詳情頁進來的人
   * 看得到動作按鈕、按下去 403，而畫面上是「按了沒反應」。
   */
  const [claimState, setClaimState] = React.useState<
    { claimable: boolean; claimedByMe: boolean } | null
  >(null);
  const [pendingAction, setPendingAction] = React.useState<TaskAction | null>(null);
  /** 理由對話框關掉之後要「接下一筆」還是「關抽屜」—— 記住按的是哪一顆。 */
  const [pendingThen, setPendingThen] = React.useState<'next' | 'close' | undefined>(undefined);
  const [reason, setReason] = React.useState('');
  /** 增補 B-1：點右欄欄位 → 左欄原檔高亮那一格。 */
  const [focusField, setFocusField] = React.useState<string | null>(null);
  /** 原檔／欄位比例（58/42 ↔ 68/32），記在 localStorage。 */
  const [split, setSplit] = useReviewSplit();
  /** 增補 B-2：改金額 → 分支即時重算的結果。 */
  const [branch, setBranch] = React.useState<any>(null);
  /** 應付紀錄（US-6：財務要看得到「它是怎麼算的」）。 */
  const [payouts, setPayouts] = React.useState<any[]>([]);

  const base = energyBase(orgId);
  /**
   * 這一頁在講**哪一條流程**。
   *
   * 一張單可能有多筆 execution —— 以前只有「中斷後重跑」一種情形，取最新的就對了；
   * 現在還會**同時**開多條（核可 ＋ 開發票，`RECOGNITION.md §9-9`）。
   *
   * 所以順序是：佇列指定的那一條（點開的待辦自己的流程）→ 還在跑的 → 最新的。
   * 少了第一條，從「我的工作」點開待辦會綁到另一條流程，
   * 畫面說「這一關沒有待處理的任務」而按鈕全部消失。
   */
  const execution = React.useMemo(() => {
    const list: any[] = bill?.executions ?? [];
    if (!list.length) return null;
    if (queue?.executionId) {
      const owned = list.find((e: any) => Number(e.id) === Number(queue.executionId));
      if (owned) return owned;
    }
    return list.find((e: any) => ['running', 'abortPending'].includes(String(e.status))) ?? list[0];
  }, [bill?.executions, queue?.executionId]);

  const load = React.useCallback(async () => {
    if (!orgId || !billId) return;
    setLoading(true); setDenied(false);
    try {
      const { data } = await energyHttp.get(`${base}/bills/${billId}`);
      setBill(data);
      // 草稿一律從**最終值**起始，不是從辨識值 —— 使用者要改的是最終值。
      const d: any = {};
      ALL_BILL_REVIEW_FIELDS.forEach((f) => { d[f] = data[f] == null ? '' : String(data[f]); });
      setDraft(d);
      // 卡 B S3：明細 19 欄的草稿也從最終值（`detailFields`）起始。
      const dd: any = {};
      const detailFields = data.detailFields ?? {};
      BILL_DETAIL_FIELD_KEYS.forEach((f) => { dd[f] = detailFields[f] == null ? '' : String(detailFields[f]); });
      setDetailDraft(dd);
    } catch (e: any) {
      if (e?.response?.status === 403) setDenied(true);
      else notify(apiErrorCode(e) || e?.message || 'load failed', { type: 'error' });
      setLoading(false);
      return;
    }
    setLoading(false);
  }, [orgId, billId, base, notify]);

  React.useEffect(() => { load(); }, [load]);

  // 應付紀錄掛在**單**上（不是掛在 execution 上：重算過的單會有好幾筆）。
  React.useEffect(() => {
    if (!orgId || !billId) { setPayouts([]); return; }
    let alive = true;
    energyHttp.get(`${base}/bills/${billId}/payouts`)
      .then(({ data }) => { if (alive) setPayouts(Array.isArray(data) ? data : []); })
      .catch(() => { if (alive) setPayouts([]); });
    return () => { alive = false; };
  }, [orgId, billId, base]);

  /**
   * 附件與「本關要求」清單一起重抓（S3/S4）——補件辨識中的時候要每 3 秒重拉這兩個，
   * 直到沒有檔案在辨識；不重拉 audit／lineage／task，那幾個不會因為辨識而變。
   */
  const refreshAttachmentsAndActions = React.useCallback((eid: number) => {
    energyHttp.get(`${energyBase(orgId)}/executions/${eid}/attachments`)
      .then(({ data }) => setAttachments(Array.isArray(data) ? data : [])).catch(() => setAttachments([]));
    // 動作按鈕由後端決定（前端不判斷 kind）。
    // 回的是**可執行性過濾後**的結果：`{ availableActions, actionBlocked, requirements }`。
    // 不再是「這一關有哪些動作」——那等於對使用者說謊（`FRONTEND.md §2.8`）。
    energyHttp.get(`${base}/executions/${eid}/actions`)
      .then(({ data }) => {
        setActions(Array.isArray(data?.availableActions) ? data.availableActions : []);
        setBlocked(data?.actionBlocked ?? null);
        setReviewInfo(data);
        setRequirements(Array.isArray(data?.requirements) ? data.requirements : []);
        // 認領狀態：沒有它的話這一頁畫得出按鈕、按下去卻 403（見後端那一段）。
        setClaimState({
          claimable: !!data?.claimable,
          claimedByMe: !!data?.claimedByMe,
        });
      })
      .catch(() => { setActions([]); setBlocked(null); setClaimState(null); setRequirements([]); });
  }, [orgId, base]);

  // 分頁籤與動作列的資料 —— 都掛在 execution 上，沒有 execution 就沒有這些。
  React.useEffect(() => {
    if (!orgId || !execution) {
      setAttachments([]); setAudit([]); setAuditDenied(false); setLineage([]); setActions([]); setBlocked(null); setRequirements([]); return;
    }
    const eid = execution.id;
    refreshAttachmentsAndActions(eid);
    setAuditDenied(false);
    energyHttp.get(`${base}/audit-events`, { params: { targetType: 'energyWorkflowExecution', targetId: String(eid) } })
      .then(({ data }) => setAudit(Array.isArray(data) ? data : []))
      // 卡 G3：403 是「沒權限看」，跟真的查到 0 筆不是同一件事——分開記，
      //    其他錯誤（網路、500……）照舊當成空陣列，不誤判成「沒權限」。
      .catch((e) => {
        setAudit([]);
        setAuditDenied(e?.response?.status === 403);
      });
    energyHttp.get(`${base}/executions/${eid}/lineage`)
      .then(({ data }) => setLineage(Array.isArray(data) ? data : (data?.nodes ?? []))).catch(() => setLineage([]));
    // 目前這一關的 task —— 動作要打在 task 上。
    energyHttp.get(`${base}/executions/${eid}`)
      .then(({ data }) => {
        const open = (data?.tasks ?? []).find((t: any) => ['ready', 'reserved', 'inProgress'].includes(t.state));
        setOpenTaskId(open ? open.id : null);
      })
      .catch(() => setOpenTaskId(null));
  }, [orgId, execution, base, refreshAttachmentsAndActions]);

  /** 有附件在辨識中就每 3 秒重抓附件與要求，直到沒有（S3/S4：使用者怎麼看畫面自動變化）。 */
  const hasRecognizing = attachments.some((a) => a.classifyState === 'recognizing');
  React.useEffect(() => {
    if (!execution || !hasRecognizing) return undefined;
    const eid = execution.id;
    const timer = setInterval(() => refreshAttachmentsAndActions(eid), 3000);
    return () => clearInterval(timer);
  }, [execution, hasRecognizing, refreshAttachmentsAndActions]);

  /** 補齊之後，上一次「通過」留下的被擋提示不該繼續賴著——都 ✓ 了就自己收掉。 */
  React.useEffect(() => {
    if (requirements.length > 0 && requirements.every((r: any) => r.met)) setRequirementsBlocked(null);
  }, [requirements]);

  /**
   * 增補 B-2：**改金額 → 下方流程圖的分支即時重算**。
   *
   * 「改成 12 萬會多一關高層加簽」要在**按送審之前**看到 ——
   * 不是送出去才發現。校對的人有權知道他改的數字會改變什麼。
   * 條件由**後端**用引擎自己的選邊函式算（前端不比門檻：
   * 比錯了會給出一個看起來很肯定的錯誤答案）。
   */
  React.useEffect(() => {
    const raw = draft.totalAmount ?? '';
    const amount = Number(raw);
    if (!orgId || !billId || raw === '' || !Number.isFinite(amount)) { setBranch(null); return; }
    let alive = true;
    // 打字時會一直觸發 → **debounce**，不要每個按鍵都打一次 API。
    const timer = setTimeout(() => {
      energyHttp.get(`${base}/bills/${billId}/branch-preview`, { params: { totalAmount: amount } })
        .then(({ data }) => { if (alive) setBranch(data); })
        .catch(() => { if (alive) setBranch(null); });
    }, 400);
    return () => { alive = false; clearTimeout(timer); };
  }, [draft.totalAmount, orgId, billId, base]);

  /**
   * 這次修改**改變了審批路線**嗎（`FRONTEND.md §2.86`）。
   * 兩個方向都算 —— 只看「多一關」等於漏掉危險的那個方向。
   */
  const routeChanged = !!branch?.available
    && (((branch.nodes ?? []).some((n: any) => n.added)) || ((branch.removed ?? []).length > 0));

  /**
   * 欄位在原檔上的位置 —— **真的座標**（`RECOGNITION.md §9-5`）。
   *
   * 在此之前這裡是 `mockFieldBoxLocator`：一組寫死的假框。
   * 假框跟「畫得出來但按不動的按鈕」是同一種謊 ——
   * 它讓人以為系統知道欄位在哪。辨識服務只在能**唯一定位**到那個 token 時
   * 才給座標，所以沒有 box 就不畫，而那是正確行為不是缺陷。
   */
  /**
   * **並排哪幾個欄位由版型決定**（`RECOGNITION.md §7.1`）：
   * 高壓用電單看「繳費期限」、躉購單看「台電開單日」。
   * 草稿與存檔則掃**聯集** —— 見 `ALL_BILL_REVIEW_FIELDS` 的說明。
   */
  const reviewFields = React.useMemo(
    () => billReviewFieldsFor(bill?.templateId),
    [bill?.templateId],
  );

  /** 「這份辨識可不可信」—— 與收件台同一個元件、同一份摘要邏輯。 */
  const recognition = React.useMemo(
    () => recognitionSummary(bill?.ocrRaw),
    [bill?.ocrRaw],
  );

  const boxes: SourceFieldBox[] = React.useMemo(
    // 版型由辨識結果自己帶（`sourceFieldBoxes` 從 record 讀），這裡不再傳一次。
    () => sourceFieldBoxes(bill?.ocrRaw, reviewFields),
    [bill?.ocrRaw, reviewFields],
  );

  const dirty = React.useMemo(() => {
    if (!bill) return false;
    if (ALL_BILL_REVIEW_FIELDS.some((f) => String(bill[f] ?? '') !== String(draft[f] ?? ''))) return true;
    const detailFields = bill.detailFields ?? {};
    return BILL_DETAIL_FIELD_KEYS.some((f) => String(detailFields[f] ?? '') !== String(detailDraft[f] ?? ''));
  }, [bill, draft, detailDraft]);

  /**
   * **金額與度數必須送 `number`**（`correctBillSchema` 用 `z.number()`）。
   * 輸入框拿到的是字串 —— 直接送 `'98123.00'` 會 **400**，
   * 而且畫面上只會看到「值沒存進去」，不會有人聯想到型別。
   * 日期則相反：只取前 10 碼（`YYYY-MM-DD`），不要把時間也送過去。
   */
  const NUMERIC_FIELDS: ReviewField[] = ['totalAmount', 'generationKwh'];
  /**
   * 只有**日期**要截前 10 碼。
   *
   * 原本是「不是數字就截 10 碼」—— 那在只有日期與金額的年代是對的，
   * 但電號一進來就爆：`00-60-1600-79-5` 有 15 碼，會被無聲地存成 `00-60-1600`，
   * 然後配不到案場。截字串這種事**一定要指名道姓**，不能用「其餘」當規則。
   */
  const DATE_FIELDS: ReviewField[] = ['billingPeriodStart', 'billingPeriodEnd', 'issuedAt', 'dueDate'];
  const coerce = (f: ReviewField, v: string) => {
    if (v === '') return null;
    if (NUMERIC_FIELDS.includes(f)) {
      const n = Number(v);
      return Number.isFinite(n) ? n : null;
    }
    if (DATE_FIELDS.includes(f)) return String(v).slice(0, 10);
    return String(v).trim();
  };

  /** 明細 19 欄的型別表驅動 coerce —— 跟上面 7 欄同一個規則，不逐欄手寫。 */
  const coerceDetail = (f: string, v: string) => {
    if (v === '') return null;
    const kind = BILL_DETAIL_FIELDS.find((x) => x.key === f)?.kind;
    if (kind === 'num') { const n = Number(v); return Number.isFinite(n) ? n : null; }
    if (kind === 'date') return String(v).slice(0, 10);
    return String(v).trim();
  };

  const correctionBody = () => {
    const body: any = {};
    ALL_BILL_REVIEW_FIELDS.forEach((f) => {
      if (String(bill[f] ?? '') !== String(draft[f] ?? '')) body[f] = coerce(f, draft[f] ?? '');
    });
    const detailFields = bill.detailFields ?? {};
    const detail: any = {};
    BILL_DETAIL_FIELD_KEYS.forEach((f) => {
      if (String(detailFields[f] ?? '') !== String(detailDraft[f] ?? '')) detail[f] = coerceDetail(f, detailDraft[f] ?? '');
    });
    if (Object.keys(detail).length) body.detail = detail;
    return body;
  };
  const save = async () => {
    if (!bill) return;
    const body=correctionBody();
    if (!Object.keys(body).length) return;
    try {
      await energyHttp.patch(`${base}/bills/${bill.id}`, body);
      notify('energy.review.saved', { type: 'success' });
      load();
    } catch (e: any) { notify(apiErrorCode(e) || 'save failed', { type: 'error' }); }
  };

  /** S1：合約後補之後，重新比對一次（不用改電號、改期間這種繞路的方式）。 */
  const rematch = async () => {
    if (!bill) return;
    try {
      await energyHttp.post(`${base}/bills/${bill.id}/rematch`);
      notify('energy.review.rematched', { type: 'success' });
      load();
    } catch (e: any) { notify(apiErrorCode(e) || 'rematch failed', { type: 'error' }); }
  };

  const markReviewed = async () => {
    if (!bill) return;
    try {
      await energyHttp.patch(`${base}/bills/${bill.id}`, { ...correctionBody(), markReviewed: true });
      notify('energy.review.marked', { type: 'success' });
      load();
    } catch (e: any) { notify(apiErrorCode(e) || 'mark failed', { type: 'error' }); }
  };

  /**
   * 做一個動作。
   *
   * `then` 決定**做完之後往哪去**，而那是頁面模式與佇列模式**唯一**的差別：
   * 頁面模式重載自己；佇列模式把更新後的那一列交回容器，
   * 再依使用者按的是哪一顆決定「接下一筆」還是「關掉」。
   *
   * 後端回的 `row` 是**工作台那一列的同一份 DTO**（`LIFECYCLE.md §8.3`）——
   * 容器拿它就地替換，**不呼叫 load()**：重抓會讓那一列換區又重排，
   * 使用者剛按的那一列就跳到最下面去了。
   */
  const [openApprovedPreview,setOpenApprovedPreview]=React.useState(false);
  const reviewGroup = openTaskId && reviewInfo?.taskId===openTaskId ? reviewInfo.reviewGroup : null;
  const runAction = async (
    action: TaskAction, withReason?: string, then?: 'next' | 'close',
  ) => {
    if (!openTaskId) return;
    const grouped=action.actionKey==='pass' && reviewGroup;
    if(grouped && !grouped.complete){notify('原單電號、公司或未稅合計未對齊，請先核對明細。',{type:'warning'});return;}
    setRequirementsBlocked(null);
    try {
      const { data } = await energyHttp.post(`${base}/tasks/${openTaskId}/actions`, {
        actionKey: action.actionKey, ...(grouped ? {reviewGroup:grouped}:{}), ...(withReason ? { reason: withReason } : {}),
      });
      setPendingAction(null); setReason('');
      if(action.kind==='advance' && billId){
        const app=await energyHttp.get(`${base}/bills/${billId}/easyflow-application`);
        if(app.data.approvalState==='approved'){if(data?.row)queue?.onRowChanged?.(data.row);setOpenApprovedPreview(true);load();return;}
      }
      if (queue) {
        if (data?.row) queue.onRowChanged?.(data.row);
        /**
         * **「接下一筆」的那一顆不在這裡發 notify。**
         *
         * RA 的通知是**佇列式的**：一次只顯示一個，後來的排隊。
         * 這裡先發「已送出」、容器接著發「這一區處理完了」的話，
         * 第二句會被第一句擋住 —— 使用者要等前一句自己消失才看得到，
         * 而那時他已經在看列表了，那句話的意義也就沒了。
         *
         * 所以交給容器發**一次**：還有下一筆就說「已送出」，
         * 到底了就說「這一區處理完了」。
         */
        if (then === 'next') { queue.onNext(); return; }
        notify('平台操作已完成；未送出 EasyFlow。', { type: 'success' });
        if (then === 'close') queue.onClose();
        else load();
        return;
      }
      notify('平台操作已完成；未送出 EasyFlow。', { type: 'success' });
      load();
    } catch (e: any) {
      const payload = apiErrorPayload(e);
      // 送出前的最後一道（S2）：422 step_requirements_unmet，被擋提示逐項列出缺項，不送出。
      if (payload?.code === 'step_requirements_unmet') {
        setRequirementsBlocked({
          missingAttachments: Array.isArray(payload.details?.missingAttachments) ? payload.details.missingAttachments : [],
          missingFields: Array.isArray(payload.details?.missingFields) ? payload.details.missingFields : [],
        });
        return;
      }
      const groupErrors:Record<string,string>={review_group_changed:'原單資料已變動或期間不一致，請重新整理後核對。',group_review_not_ready:'同張原單仍有電號未送審，請回來源送件核對。',group_ef_exists:'已有 EF 任務，請查閱進度，勿重送。',not_task_owner:'同單有其他人已認領，請先協調放回。',not_a_candidate:'你沒有其中一筆的審核權限。',not_allowed_to_press:'其中一筆無權審核或已由其他人認領。'};
      if(grouped && groupErrors[apiErrorCode(e) || '']){notify(groupErrors[apiErrorCode(e) || ''],{type:'warning'});return;}
      notify(apiErrorCode(e) || 'action failed', { type: 'error' });
    }
  };

  /**
   * 〔認領並開始處理〕—— **只在抽屜裡**（`LIFECYCLE.md §8.5`）。
   *
   * 順序是刻意反過來的：**先看再認領**。
   * 留在列上當一個獨立開關的話，就會回到「認領了卻不知道去哪看」。
   */
  const claimAndStart = async () => {
    if (!openTaskId) return;
    try {
      const { data } = await energyHttp.post(`${base}/tasks/${openTaskId}/claim`);
      notify('energy.myTasks.claimed_msg', { type: 'success' });
      if (data?.row) queue?.onRowChanged?.(data.row);
      load();
    } catch (e: any) { notify(apiErrorCode(e) || 'claim failed', { type: 'error' }); }
  };

  /**
   * **指認案場**（`LIFECYCLE.md §7.4`）—— 從獨立的「例外件」頁搬過來。
   *
   * 邏輯**原封不動重用**（`UnmatchedBillsPage` 的三步：搜尋 → 選 → POST match）；
   * 搬家不是重寫。重寫一份的話兩邊會慢慢長歪，
   * 而這件事在**送件詳情頁**還有第三份入口（那是【4】做的 dialog）。
   *
   * 搜尋走 `GET .../bills/{billId}/match-candidates?q=`（S4：帶 `hasContract`，
   * 這段業務日期沒有生效合約的案場照樣列出、前端灰掉標字，不是 P5 用的 `station-list`）。
   */
  const [matchOpen, setMatchOpen] = React.useState(false);
  const [stationQuery, setStationQuery] = React.useState('');
  const [stationOptions, setStationOptions] = React.useState<StationOption[]>([]);
  const [pickedStation, setPickedStation] = React.useState('');
  const [matchError, setMatchError] = React.useState<string | null>(null);

  const searchStations = React.useCallback(async (q: string) => {
    if (!orgId || !billId) return;
    try {
      const { data } = await energyHttp.get(`${base}/bills/${billId}/match-candidates`, {
        params: q ? { q } : {},
      });
      setStationOptions(Array.isArray(data?.items) ? data.items : []);
    } catch { setStationOptions([]); }
  }, [orgId, billId, base]);

  const openMatch = async () => {
    setMatchError(null); setPickedStation(''); setMatchOpen(true);
    // 預帶原樣電號當搜尋字 —— 多數情況只是主檔的電號多了空白或前綴。
    const initial = bill?.customerNumberRaw ?? '';
    setStationQuery(initial);
    await searchStations(initial);
  };

  const submitMatch = async () => {
    if (!pickedStation) { setMatchError(translate('energy.unmatched.pickStation')); return; }
    setMatchError(null);
    try {
      await energyHttp.post(`${base}/bills/${billId}/match`, { stationId: Number(pickedStation) });
      notify('energy.unmatched.matched', { type: 'success' });
      setMatchOpen(false); setPickedStation(''); setStationOptions([]);
      load();
    } catch (e: any) {
      setMatchError(apiErrorCode(e) || 'match failed');
    }
  };

  /**
   * **附件的一生**（`LIFECYCLE.md §6.7`）。
   *
   * | role | 什麼時候產生 | 顯示在哪 |
   * |---|---|---|
   * | `source`（舊資料 `billScan`） | 送件時上傳的**原始掃描檔** | **左欄** |
   * | `submitted` | 送件時一併附上的佐證 | 附件頁籤 |
   * | `added` | **流程中**才補上的（補件） | 附件頁籤 |
   *
   * 左欄五個模式都要有，**沒有例外**：主管核准的動作本質上就是
   * 拿螢幕上的數字對紙上的數字 —— 看不到紙就沒辦法核。
   */
  const SOURCE_ROLES = ['source', 'billScan'];
  const isSource = (a: any) => (a?.links ?? []).some((l: any) => SOURCE_ROLES.includes(String(l.role)));

  /**
   * 左欄要顯示的那一份，**三個來源依序找**：
   *
   * 1. `bill.sourceAttachmentId`（正規欄位）
   * 2. execution 的附件裡 `role='source'` 那份 —— 舊資料沒補上第 1 點時的後路
   * 3. `bill.ingest.attachmentId` —— **`intake` 模式沒有 execution**，
   *    那時第 2 點根本查不到（端點是 execution-scoped）
   *
   * 少了第 3 點，還沒送審的單在校對台上永遠看不到原檔 ——
   * 而那正是最需要對照的時刻。
   */
  const sourceAttachmentId: number | null = bill?.sourceAttachmentId
    ?? (attachments.find(isSource)?.id ?? null)
    ?? (bill?.ingest?.attachmentId ?? null);

  /** 附件頁籤只列**不是左欄那一份**的（左欄已經顯示了，列兩次只是雜訊）。 */
  const extraAttachments = attachments.filter((a) => Number(a.id) !== Number(sourceAttachmentId));

  const [uploading, setUploading] = React.useState(false);
  const sourceInputRef = React.useRef<HTMLInputElement | null>(null);
  const addedInputRef = React.useRef<HTMLInputElement | null>(null);

  /**
   * 上傳一份附件到這筆 execution 上。
   *
   * `role` 決定它是「原檔」還是「補件」——
   * 補件**不推進流程、不解除任何鎖**，它只是多一份檔案（§6.7.3）。
   */
  const uploadAttachment = async (file: File, role: 'source' | 'added') => {
    if (!execution) { notify('energy.review.needsExecutionToUpload', { type: 'warning' }); return; }
    setUploading(true);
    try {
      // energy-ops-next：直傳 Storage（大檔不經 API 請求本體，見 auth/directUpload.ts）。
      await uploadViaStorage(`${base}/executions/${execution.id}/attachments`, file, {
        target: 'execution', executionId: execution.id, organizationId: orgId,
      }, { role });
      notify('energy.review.attachmentAdded', { type: 'success' });
      load();
    } catch (e: any) {
      notify(apiErrorCode(e) || 'upload failed', { type: 'error' });
    } finally {
      setUploading(false);
      if (sourceInputRef.current) sourceInputRef.current.value = '';
      if (addedInputRef.current) addedInputRef.current.value = '';
    }
  };

  /** 人選類別（判不出或要改類別都走這裡，S4）；選完即存、重抓附件與要求。 */
  const setAttachmentCategory = async (attachmentId: number, category: string) => {
    try {
      await energyHttp.patch(`${base}/attachments/${attachmentId}/category`, { category });
      if (execution) refreshAttachmentsAndActions(execution.id);
    } catch (e: any) { notify(apiErrorCode(e) || 'save failed', { type: 'error' }); }
  };

  /**
   * **`modeReason` 那一句** —— `readonly` 一定要印出來
   * （`LIFECYCLE.md §6.4`）：一個什麼都不能按、又不解釋為什麼的頁面，
   * 使用者只會以為它壞了。
   *
   * 寫成 helper 是因為它要出現在**兩個位置**：
   * 欄位那一區（「為什麼不能改」）與動作列（「為什麼沒有按鈕」）。
   * 抄兩份的話，日後只會有一邊被更新。
   */
  /** `modeReason` 的那一句（純文字；給精簡一行的版面與 tooltip 用）。 */
  const modeText = () => (bill?.modeReason ? translate(`energy.modeReason.${bill.modeReason.code}`, {
    _: translate('energy.modeReason.generic'),
    nodeName: bill.modeReason.nodeName ?? '—',
    assigneeHint: bill.modeReason.assigneeHint ?? translate('energy.actionBlocked.someoneElse'),
    at: bill.modeReason.at ?? '—',
  }) : translate('energy.review.noOpenTask'));

  const modeSentence = () => {
    if (!bill?.modeReason) {
      return (
        <Typography variant="body2" color="text.secondary" data-testid="review-actions-reason">
          {translate('energy.review.noOpenTask')}
        </Typography>
      );
    }
    return (
      <Alert
        severity="info"
        icon={false}
        data-testid="review-actions-reason"
        data-mode={bill?.mode ?? ''}
        data-code={bill?.modeReason?.code ?? ''}
        sx={{
          color: jvTokens.caption,
          border: '1px solid',
          borderColor: jvTokens.border,
          backgroundColor: 'transparent',
        }}
      >
        {translate(`energy.modeReason.${bill.modeReason.code}`, {
          _: translate('energy.modeReason.generic'),
          nodeName: bill.modeReason.nodeName ?? '—',
          assigneeHint: bill.modeReason.assigneeHint ?? translate('energy.actionBlocked.someoneElse'),
          at: bill.modeReason.at ?? '—',
        })}
      </Alert>
    );
  };

  /**
   * **從詳情頁直接送審**（`intake` 模式的出口）。
   *
   * 三種重複各有**自己的一句話**（`LIFECYCLE.md §7.2`）——
   * 共用一句會讓「還可能被退回」與「已經結案」長得一樣，
   * 而那兩件事該做的處置完全不同。
   */
  const [submitting, setSubmitting] = React.useState(false);
  const [dup, setDup] = React.useState<{ code: string; details: any } | null>(null);
  const submitBill = async () => {
    setSubmitting(true);
    try {
      if(bill?.canEditSubject) await energyHttp.patch(`${base}/bills/${billId}`, { ...correctionBody(), markReviewed: true });
      await energyHttp.post(`${base}/bills/${billId}/submit`);
      notify('energy.bills.submitted', { type: 'success' });
      load();
    } catch (e: any) {
      const payload = apiErrorPayload(e);
      if (payload && ['bill_already_submitted', 'already_in_review', 'duplicate_document'].includes(payload.code)) {
        setDup({ code: payload.code, details: payload.details ?? {} });
        return;
      }
      notify(apiErrorCode(e) || 'submit failed', { type: 'error' });
    } finally { setSubmitting(false); }
  };

  /** 捨棄手上這一份 —— 三種重複的共同出口之一。 */
  const discardThis = async () => {
    try {
      const item = bill?.ingest;
      if (!item?.itemId) { notify('energy.ingest.dup.noIngestItem', { type: 'warning' }); return; }
      await energyHttp.post(`${base}/ingest-items/${item.itemId}/discard`, { reason: 'duplicate' });
      notify('energy.ingest.discarded', { type: 'success' });
      setDup(null);
      load();
    } catch (e: any) { notify(apiErrorCode(e) || 'discard failed', { type: 'error' }); }
  };

  /** EasyFlow／租金預覽的對話框常駐掛著，頂部列與「⋯」選單只負責開。 */
  const efRef = React.useRef<PreviewTriggerHandle | null>(null);
  const rentRef = React.useRef<PreviewTriggerHandle | null>(null);
  const [menuAnchor, setMenuAnchor] = React.useState<HTMLElement | null>(null);
  /** 右欄分頁（受控：警示條的「看路線」要能切過去）。 */
  const [pane, setPane] = React.useState('fields');

  /** 頂部列的左右兩個控制項：返回、關閉（抽屜）。載入中／找不到也要有，不然抽屜關不掉。 */
  const backButton = onBack ? (
    <IconButton size="small" data-testid="detail-back" onClick={onBack} aria-label="返回"><ArrowBackIcon fontSize="small" /></IconButton>
  ) : null;
  const closeButton = chrome?.onClose ? (
    // Esc 由 MUI 的 Drawer 處理；這顆是滑鼠的出口。
    <IconButton size="small" data-testid="drawer-close" onClick={chrome.onClose} aria-label="關閉"><CloseIcon fontSize="small" /></IconButton>
  ) : null;
  const progressChip = chrome?.progress ? (
    <Typography
      component="span"
      variant="caption"
      data-testid="drawer-progress"
      sx={{
        flex: '0 0 auto', px: 0.75, py: 0.25, borderRadius: 1, fontWeight: 700,
        background: jvTokens.hoverBg, color: jvTokens.primary, whiteSpace: 'nowrap',
      }}
    >
      {chrome.progress}
    </Typography>
  ) : null;

  if (!bill) {
    return (
      <EnergyPageFrame orgId={orgId} denied={denied} loading={loading} fullBleed>
        <WorkbenchBar left={<>{backButton}{progressChip}</>} right={closeButton} />
        {!loading && <Box p={2}><Alert severity="info">{translate('energy.review.notFound')}</Alert></Box>}
      </EnergyPageFrame>
    );
  }

  /**
   * 佇列模式的動作列（`LIFECYCLE.md §8.5`）。
   *
   * 跟頁面模式的差別**只有文案與去向**，動作本身走同一個 `runAction`。
   *
   * | 狀態 | 畫什麼 |
   * |---|---|
   * | 未認領 | 主要鈕〔認領並開始處理〕—— **先看再認領** |
   * | 已認領（我） | 〔核准並處理下一筆〕主要 ／〔核准並關閉〕／〔退回〕 |
   * | 別人認領中／不輪到我 | 不畫按鈕，印那一句原因（`ActionBar` 自己會處理） |
   *
   * 「並處理下一筆」是**主要按鈕**：目標是把佇列清空，不是回到列表。
   */
  /**
   * 流程分頁裡的〔認領並開始處理〕—— 跟頂部列那一顆（`review-claim`／`queue-claim`）打同一個 `claimAndStart`。
   *
   * 頂部列那顆是主要入口（全頁只有一份 testid）；這裡再放一顆是因為**動作列本身不能是空的**：
   * 未認領時 `review-actions` 裡沒有任何按鈕，看起來就是死路一條
   * （crawler `modes` ③-c 也用 `[data-testid="review-actions"] button` 判斷「有出口可按」）。
   * 用另一個 testid，避免同一個探針在頁面上出現兩次。
   */
  const claimInline = (testId: string) => (
    <>
      <Button variant="outlined" size="small" data-testid={testId} onClick={claimAndStart} sx={{ whiteSpace: 'nowrap' }}>
        {translate('energy.myWork.claimAndStart')}
      </Button>
      <Typography variant="caption" color="text.secondary" data-testid="review-claim-hint">
        先看原檔與欄位，再認領；頂部列也有同一顆。
      </Typography>
    </>
  );

  const queueActionBar = () => {
    if (!queue) return null;
    // 還沒認領 —— 先讓他看，看完再認領。
    // 〔認領並開始處理〕在**頂部列**（`queue-claim`，全頁只有一顆）—— 這裡只說下一步。
    if (queue.claimable && !queue.claimedByMe) {
      return (
        <Stack direction="row" gap={1} flexWrap="wrap" alignItems="center" data-testid="queue-actions">
          {claimInline('queue-claim-inline')}
        </Stack>
      );
    }
    // 不是我的（別人認領中／不輪到我）—— 交給 ActionBar 印原因，不畫假按鈕。
    if (!actions.length) {
      return <ActionBar actions={actions} blocked={blocked} onAction={() => {}} />;
    }
    const sorted = [...actions].sort((a, b) => a.sortOrder - b.sortOrder);
    return (
      <Stack direction="row" gap={1} flexWrap="wrap" data-testid="queue-actions">
        {sorted.map((a) => {
          const label = reviewGroup && a.actionKey==='pass' ? '整張審核通過' : translate(a.labelKey, { _: a.actionKey });
          const fire = (then?: 'next' | 'close') => {
            if (a.requiresReason) {
              setReason(''); setPendingThen(then); setPendingAction(a); return;
            }
            runAction(a, undefined, then);
          };
          // 推進類的動作才有「並處理下一筆」——
          // 退回／中斷之後接著看下一筆是說得通的，但它們不是「清掉一件」的主線，
          // 所以只給一顆，按完關掉回到列表。
          if (a.kind === 'advance') {
            return (
              <React.Fragment key={a.actionKey}>
                <Button
                  variant="contained"
                  size="small"
                  data-testid="queue-act-next"
                  data-action={a.actionKey}
                  onClick={() => fire('next')}
                >
                  {translate('energy.myWork.actAndNext', { label })}
                </Button>
                <Button
                  variant="outlined"
                  size="small"
                  data-testid="queue-act-close"
                  data-action={a.actionKey}
                  onClick={() => fire('close')}
                >
                  {translate('energy.myWork.actAndClose', { label })}
                </Button>
              </React.Fragment>
            );
          }
          /**
           * **副作用不關抽屜。**
           *
           * 「標記已付款」「登記已開立發票」是**登記一件外部發生的事**，
           * 它不推進流程 —— 登記完還要按「完成」，這條線才真的結束
           * （流程定義就是這樣寫的：`markPaid` 是 `sideEffect`，`submit` 才是 `advance`）。
           * 原本這裡一律 `close`，於是使用者按完「標記已付款」抽屜就關了，
           * 得回清單重新找那一列、重新點開，才能按「完成」——
           * 而畫面上沒有任何地方提示他還有一半沒做完。
           *
           * 退回／中斷不一樣：那兩種**確實**把這一筆從我手上拿走了，關掉是對的。
           */
          const keepOpen = a.kind === 'sideEffect';
          return (
            <Button
              key={a.actionKey}
              variant="outlined"
              size="small"
              data-testid="queue-act-other"
              data-action={a.actionKey}
              onClick={() => fire(keepOpen ? undefined : 'close')}
            >
              {label}
            </Button>
          );
        })}
      </Stack>
    );
  };

  /** 推進／退回動作的共用入口（頂部捷徑與流程分頁的 ActionBar 打同一個）。 */
  const fireAction = (a: TaskAction, then?: 'next' | 'close') => {
    if (a.requiresReason) { setReason(''); setPendingThen(then); setPendingAction(a); return; }
    runAction(a, undefined, then);
  };

  /**
   * **頂部列的主流程動作**（全頁只有一份）。
   *
   * | 狀態 | 畫什麼 |
   * |---|---|
   * | 未送審（`intake`） | 〔核對無誤，進入審核〕`review-submit` |
   * | 待認領 | 〔認領並開始處理〕`review-claim`（佇列模式 `queue-claim`） |
   * | 審核中、輪到我 | 第一個推進動作的捷徑 `header-primary-action`（完整 ActionBar 在「流程與簽核」） |
   *
   * 不輪到我／已結束時不畫 —— 不畫按不動的按鈕（原因在流程分頁）。
   */
  const primaryAction = () => {
    const sx = { whiteSpace: 'nowrap', flex: '0 0 auto', height: 28 } as const;
    if (!execution) {
      if (bill?.mode !== 'intake') return null;
      return (
        <Tooltip title={!bill?.stationId ? translate('energy.review.needsMatch') : ''}>
          <span style={{ display: 'inline-flex' }}>
            <Button variant="contained" size="small" disabled={!bill?.stationId || submitting} data-testid="review-submit" onClick={submitBill} sx={sx}>
              核對無誤，進入審核
            </Button>
          </span>
        </Tooltip>
      );
    }
    if (execution.status === 'completed' || !openTaskId) return null;
    if (queue ? (queue.claimable && !queue.claimedByMe) : (claimState?.claimable && !claimState.claimedByMe)) {
      return (
        <Button variant="contained" size="small" data-testid={queue ? 'queue-claim' : 'review-claim'} onClick={claimAndStart} sx={sx}>
          {translate('energy.myWork.claimAndStart')}
        </Button>
      );
    }
    const adv = [...actions].sort((a, b) => a.sortOrder - b.sortOrder).find((a) => a.kind === 'advance');
    if (!adv) return null;
    const label = reviewGroup && adv.actionKey==='pass' ? '整張審核通過' : translate(adv.labelKey, { _: adv.actionKey });
    return (
      <Button
        variant="contained"
        size="small"
        data-testid="header-primary-action"
        data-action={adv.actionKey}
        onClick={() => fireAction(adv, queue ? 'next' : undefined)}
        sx={sx}
      >
        {queue ? translate('energy.myWork.actAndNext', { label }) : label}
      </Button>
    );
  };

  const stationName = bill?.station?.name || bill?.customerNumberRaw || `#${billId}`;
  const customerNo = bill?.station?.customerNumber || bill?.customerNumberRaw || null;
  const batchText = bill?.ingest?.batchId != null ? translate('energy.review.fromBatch', {
    file: bill.ingest.originalFilename ?? '',
    who: bill.ingest.submittedByName ?? '—',
    when: String(bill.ingest.submittedAt ?? '').slice(0, 10),
  }) : '';
  const openBatch = () => bill?.ingest && navigate(ingestBatchRoute(bill.ingest.batchId, bill.ingest.itemId));
  const sourceHref = sourceAttachmentId ? attachmentDownloadUrl(sourceAttachmentId, orgId) : null;

  /** 案場名 —— **只印一次**。有案場時它本身就是麵包屑（單 → 案場，`IA.md §5`）。 */
  const titleNode = bill?.station ? (
    <Box
      component="button"
      type="button"
      data-testid="review-open-station"
      data-workbench-title="1"
      title={`${stationName}（開啟案場）`}
      onClick={() => navigate(stationRoute(bill.station!.id))}
      sx={{
        all: 'unset', cursor: 'pointer', fontWeight: 700, fontSize: 16, color: jvTokens.text,
        minWidth: 80, flex: '0 1 auto', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
        '&:hover': { color: jvTokens.primary, textDecoration: 'underline' },
        '&:focus-visible': { outline: `2px solid ${jvTokens.primary}` },
      }}
    >
      {stationName}
    </Box>
  ) : (
    <Box component="span" data-workbench-title="1" title={stationName} sx={{ fontWeight: 700, fontSize: 16, minWidth: 80, flex: '0 1 auto', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
      {stationName}
    </Box>
  );

  /** 電號／合約號 —— 精簡一行，有才顯示。 */
  const metaNode = (customerNo || bill?.contractId != null) ? (
    <Typography
      component="span"
      variant="caption"
      data-testid="review-meta"
      title={[customerNo && `${translate('energy.bills.customerNumber')} ${customerNo}`, bill?.contractId != null && `${translate('energy.bills.contractNo')} ${bill?.contractNo || `#${bill?.contractId}`}`].filter(Boolean).join('・')}
      sx={{ color: jvTokens.caption, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0, flex: '0 1 auto', fontVariantNumeric: 'tabular-nums' }}
    >
      {customerNo && <>{translate('energy.bills.customerNumber')} {customerNo}</>}
      {customerNo && bill?.contractId != null && '・'}
      {/* S1：有案場有合約時，詳情要看得到比對到哪一份合約。 */}
      {bill?.contractId != null && <>{translate('energy.bills.contractNo')} <span data-testid="bill-contract-no">{bill?.contractNo || `#${bill.contractId}`}</span></>}
    </Typography>
  ) : null;

  /** 「這張單怎麼來的」—— 回**那一批**送件（`LIFECYCLE.md §7.6`）。完整檔名在 tooltip。 */
  const batchButton = bill?.ingest?.batchId != null ? (
    <Tooltip title={batchText}>
      <Button size="small" startIcon={<InboxIcon fontSize="small" />} data-testid="bill-open-batch" onClick={openBatch} sx={{ whiteSpace: 'nowrap', flex: '0 0 auto', minWidth: 0, px: 1 }}>
        來源送件
      </Button>
    </Tooltip>
  ) : null;

  const refreshButton = (
    <Tooltip title={translate('ra.action.refresh')}>
      <span><IconButton size="small" onClick={load} disabled={loading} aria-label="重新整理"><RefreshIcon fontSize="small" /></IconButton></span>
    </Tooltip>
  );

  const widthToggle = chrome?.onToggleWidth ? (
    <Tooltip title={chrome.width === 'side' ? '大畫面（全螢幕）' : '縮回側邊寬（56%）'}>
      <IconButton size="small" data-testid="drawer-width-toggle" data-width={chrome.width} onClick={chrome.onToggleWidth} aria-label="切換抽屜寬度">
        {chrome.width === 'side' ? <OpenInFullIcon fontSize="small" /> : <CloseFullscreenIcon fontSize="small" />}
      </IconButton>
    </Tooltip>
  ) : null;

  /** 「⋯」更多：窄的時候把次要按鈕收進來（手機與 56% 側邊抽屜）。 */
  const moreMenu = (phone: boolean) => (
    <>
      <IconButton size="small" data-testid="review-more" aria-label="更多" onClick={(e) => setMenuAnchor(e.currentTarget)}><MoreHorizIcon fontSize="small" /></IconButton>
      <Menu anchorEl={menuAnchor} open={!!menuAnchor} onClose={() => setMenuAnchor(null)}>
        <MenuItem data-testid="easyflow-prepare" onClick={() => { setMenuAnchor(null); efRef.current?.open(); }}>預覽 EasyFlow 申請表</MenuItem>
        <MenuItem data-testid="rent-preview-open" onClick={() => { setMenuAnchor(null); rentRef.current?.open(); }}>預覽地主租金付款</MenuItem>
        {phone && sourceHref && (
          <MenuItem component="a" href={sourceHref} target="_blank" rel="noreferrer" data-testid="review-open-source" onClick={() => setMenuAnchor(null)}>
            {translate('energy.review.openSource')}（新分頁）
          </MenuItem>
        )}
        {bill?.ingest?.batchId != null && (
          <MenuItem data-testid="bill-open-batch" onClick={() => { setMenuAnchor(null); openBatch(); }} sx={{ whiteSpace: 'normal', maxWidth: 320 }}>
            {batchText}
          </MenuItem>
        )}
        <MenuItem onClick={() => { setMenuAnchor(null); load(); }}>{translate('ra.action.refresh')}</MenuItem>
      </Menu>
    </>
  );

  const header = ({ phone, compact, dense: denseBar }: WorkbenchLayout) => {
    if (phone) {
      // 手機：兩列。第 1 列 返回＋案場名（單行截斷）＋狀態＋⋯＋關閉；第 2 列 副標＋主動作。
      return (
        <Box data-testid="review-header" sx={{ flex: '0 0 auto', borderBottom: `1px solid ${jvTokens.border}` }}>
          <WorkbenchBar
            bordered={false}
            left={<>{backButton}{titleNode}<Box sx={{ flex: '0 0 auto' }}><StatusChip i18nKey="energy.reviewStatus" value={bill?.reviewStatus} /></Box></>}
            right={<>{moreMenu(true)}{closeButton}</>}
          />
          <WorkbenchBar
            dense
            bordered={false}
            left={<>{progressChip}{metaNode}</>}
            right={primaryAction()}
          />
        </Box>
      );
    }
    return (
      <Box data-testid="review-header" sx={{ flex: '0 0 auto' }}>
        <WorkbenchBar
          dense={denseBar}
          left={(
            <>
              {backButton}
              {progressChip}
              {titleNode}
              <Box sx={{ flex: '0 0 auto' }}><StatusChip i18nKey="energy.reviewStatus" value={bill?.reviewStatus} /></Box>
              {metaNode}
              {!compact && batchButton}
            </>
          )}
          right={(
            <>
              {!compact && (
                <>
                  <Button size="small" variant="outlined" data-testid="easyflow-prepare" onClick={() => efRef.current?.open()} sx={{ whiteSpace: 'nowrap', height: 28 }}>EasyFlow 申請表</Button>
                  <Button size="small" variant="outlined" data-testid="rent-preview-open" onClick={() => rentRef.current?.open()} sx={{ whiteSpace: 'nowrap', height: 28 }}>租金付款預覽</Button>
                  {refreshButton}
                </>
              )}
              {compact && moreMenu(false)}
              {widthToggle}
              {primaryAction()}
              {closeButton}
            </>
          )}
        />
      </Box>
    );
  };

  /**
   * **警示條** —— 只在觸發時出現，一條一行；正常單據佔 0px。
   * 句子完整放 `title`（滑過看全文），動作鈕在右邊。
   */
  const removedRoute = (branch?.removed ?? []).length > 0;
  const reqLabel = (r: any) => r.type === 'attachment'
    ? (r.category === 'taipowerNotice' && execution?.workflowKey === 'retailer-bill-data-review'
        ? '天能電費單原檔' : translate(`energy.attachmentCategory.${r.category}`, { _: r.category }))
    : translate(r.labelKey, { _: r.path });
  const missing = requirements.filter(r => !r.met);
  const nextReview = async () => {
    if (queue) { queue.onNext(); return; }
    if (!bill?.ingest) return;
    try {
      const { data } = await energyHttp.get(`${base}/ingest-batches/${bill.ingest.batchId}`);
      const next = data.items.find((i: any) => i.subjectType === 'energyBill' && i.subjectId &&
        Number(i.subjectId) !== Number(billId) && i.executionId && i.status === 'submitted' && i.approvalState === 'pending');
      if (next) { setOpenApprovedPreview(false); navigate(billRoute(next.subjectId)); return; }
      notify('同批沒有其他待審電費單，返回來源送件。', {type:'info'});
      openBatch();
    } catch { notify('讀取同批待審清單失敗，請由來源送件查看。', {type:'warning'}); }
  };
  const alerts = (
    <>
      {reviewGroup && execution?.status!=='completed' && <Alert severity={reviewGroup.complete?'info':'warning'} data-testid="meter-group-review">
        <strong>天能同一張電費單 · {reviewGroup.members.length} 個電號 · 未稅合計 {Number(reviewGroup.netTotal).toLocaleString('zh-TW')} 元</strong>
        {reviewGroup.members.map((m:any)=><div key={m.billId}>{m.stationName}　{m.meter}　{m.net==null?'金額待核對':Number(m.net).toLocaleString('zh-TW')+' 元'}　{m.approvalState==='approved'?'已通過':'待審核'}</div>)}
        {reviewGroup.complete?'整張審核會一併核准待審電號，保留已通過紀錄。資料齊全後合併開票，EF 可自動送出。':'請核對電號、公司及未稅合計，尚不能整張通過。'}
      </Alert>}
      {execution?.status !== 'completed' && missing.length > 0 && (
        <WorkbenchAlert testId="review-required-warning"
          text={`暫時無法審核通過，請核對${missing.map(reqLabel).join('、')}${missing.some(r=>r.type==='attachment') ? '。若左側已有原檔，請先確認流程附件關聯，勿重複上傳。' : '。'}`}
          action={<Button size="small" onClick={()=>setPane('flow')}>查看缺項</Button>} />
      )}
      {execution?.status === 'completed' && (queue || bill?.ingest) && (
        <Box display="flex" alignItems="center" justifyContent="flex-end" gap={1}>
          <Typography variant="body2">平台流程已完成，EF 進度請見申請表</Typography>
          <Button size="small" variant="contained" onClick={nextReview}>{queue ? '下一筆' : '同批下一筆待審'}</Button>
        </Box>
      )}
      {/* `FRONTEND.md §2.85`：**未綁定流程的案場收不了單** —— 在人做完工之前就要說。
          S2：找不到生效合約跟「尚未綁定流程」是兩種提示，不要混在一起。 */}
      {bill?.binding?.bound === false && bill.binding.reason === 'no_contract' && (
        <WorkbenchAlert
          testId="no-contract-warning"
          text={translate('energy.review.noContractWarn', {
            station: bill.binding.stationName ?? bill.binding.customerNumber ?? '',
            from: bill.binding.billingPeriodStart ?? '—',
            to: bill.binding.billingPeriodEnd ?? '—',
          })}
          action={bill?.canEditSubject ? (
            <Button size="small" data-testid="bill-rematch" sx={{ color: jvTokens.warn, whiteSpace: 'nowrap', height: 26 }} onClick={rematch}>
              {translate('energy.review.rematch')}
            </Button>
          ) : undefined}
        />
      )}
      {bill?.binding?.bound === false && bill.binding.reason === 'no_binding' && (
        <WorkbenchAlert
          testId="no-binding-warning"
          text={translate('energy.review.noBindingWarn', { station: bill.binding.stationName ?? bill.binding.customerNumber ?? '' })}
        />
      )}
      {/* **這張單沒有經過重複檢查**（`LIFECYCLE.md §6.3.5`）：核准的人要知道系統沒幫他擋過。 */}
      {!bill?.businessKey && (
        <WorkbenchAlert testId="review-no-business-key" text={translate('energy.review.noBusinessKey')} />
      )}
      {/* 沒指認案場 ＝ 例外件。指認的動作**就在這裡**（§7.4）—— 只說問題不給出口，使用者只能關掉頁面。 */}
      {!bill?.stationId && (
        <WorkbenchAlert
          testId="review-needs-match"
          text={bill?.stationNameMatch?.status === 'ambiguous'
            ? `原單未提供電號，名稱對應到 ${bill.stationNameMatch.candidates.length} 個案場，請選擇；不會自動猜測。`
            : bill?.stationNameMatch?.status === 'unmatched'
              ? '原單未提供電號，名稱未找到唯一對應案場。已保留辨識資料，請指定案場。'
              : translate('energy.review.needsMatch')}
          action={bill?.canEditSubject ? (
            <Button size="small" startIcon={<LinkIcon />} data-testid="review-match-station" sx={{ color: jvTokens.warn, whiteSpace: 'nowrap', height: 26 }} onClick={openMatch}>
              {translate('energy.unmatched.match')}
            </Button>
          ) : undefined}
        />
      )}
      {/* `FRONTEND.md §2.86`：**改金額改變了審批路線** —— 多一關燒橘、少一關金色。
          少一關比多一關更需要看見（規避大額控管最省事的辦法）；不擋、不跳確認框。 */}
      {routeChanged && (
        <WorkbenchAlert
          testId="review-route-changed"
          tone={removedRoute ? 'gold' : 'warn'}
          data={{ direction: removedRoute ? 'removed' : 'added' }}
          text={`${translate('energy.review.fieldRouteChanged')}：${[
            ...(branch?.nodes ?? []).filter((n: any) => n.added).map((n: any) => translate('energy.review.branchAdded', { name: n.name })),
            ...(branch?.removed ?? []).map((n: any) => translate('energy.review.branchRemoved', { name: n.name })),
          ].join('、')}${removedRoute ? ` —— ${translate('energy.review.branchRemovedHint')}` : ''}`}
          action={<Button size="small" sx={{ whiteSpace: 'nowrap', height: 26, color: 'inherit' }} onClick={() => setPane('flow')}>看路線</Button>}
        />
      )}
    </>
  );

  /** 沒有原檔時的出口 —— 只說「沒有」不給補的方法，使用者唯一能做的就是關掉頁面。 */
  const noSourceSlot = (
    <Stack gap={1} alignItems="center" data-testid="review-no-source">
      <Typography variant="body2" color="text.secondary">{translate('energy.review.noSource')}</Typography>
      {/* `canAddAttachment` 比 `canEditSubject` **寬**：`act` 不能改欄位，但補得了件。 */}
      {bill?.canAddAttachment && execution && (
        <>
          <input
            ref={sourceInputRef}
            type="file"
            hidden
            data-testid="review-source-input"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) uploadAttachment(f, 'source');
            }}
          />
          <Button size="small" variant="contained" disabled={uploading} data-testid="review-upload-source" onClick={() => sourceInputRef.current?.click()}>
            {translate('energy.review.uploadSource')}
          </Button>
        </>
      )}
    </Stack>
  );

  /**
   * 左欄：**真的那份檔案**＋欄位高亮（`RECOGNITION.md §7/§9-5`）。五個模式都有，沒有例外
   * （`LIFECYCLE.md §6.7.2`）—— 主管核准的動作本質上就是拿螢幕上的數字對紙上的數字。
   */
  const sourcePane = ({ phone, dense: denseBar }: WorkbenchLayout) => (
    <SourcePreviewFrame
      fill
      toolbarHeight={workbenchToolbarHeight(denseBar)}
      label={translate('energy.review.sourceLayout')}
      attachmentId={sourceAttachmentId}
      boxes={boxes}
      focusField={focusField}
      // 框旁邊標**欄位名**：不標的話使用者看到一個框，但不知道那是哪一格的。
      boxLabel={(f) => translate(billFieldLabelKey(f, bill?.templateId), { _: f })}
      emptyExtra={noSourceSlot}
      toolbarExtra={phone ? null : (
        <>
          <ReviewSplitToggle value={split} onChange={setSplit} />
          {sourceHref && (
            <Box component="span" data-testid="review-source" data-attachment={sourceAttachmentId} sx={{ display: 'inline-flex', flex: '0 0 auto' }}>
              <Tooltip title={`${translate('energy.review.openSource')}（新分頁）`}>
                <IconButton size="small" href={sourceHref} target="_blank" rel="noreferrer" data-testid="review-open-source" aria-label={translate('energy.review.openSource')} sx={{ width: 28, height: 28 }}>
                  <OpenInNewIcon fontSize="small" />
                </IconButton>
              </Tooltip>
            </Box>
          )}
        </>
      )}
    />
  );

  /** `review-mode-reason`：`readonly` **一定要印出原因**（`LIFECYCLE.md §6.4`），精簡成一行。 */
  const modeReasonLine = !bill?.canEditSubject && bill?.modeReason ? (
    <Box
      data-testid="review-mode-reason"
      data-mode={bill?.mode ?? ''}
      data-code={bill?.modeReason?.code ?? ''}
      sx={{ minWidth: 0, flex: 1, overflow: 'hidden' }}
    >
      <Typography
        variant="caption"
        data-testid="review-actions-reason"
        data-mode={bill?.mode ?? ''}
        data-code={bill?.modeReason?.code ?? ''}
        title={modeText()}
        sx={{ display: 'block', color: jvTokens.caption, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
      >
        {modeText()}
      </Typography>
    </Box>
  ) : null;

  const saveButton = (phone: boolean) => (
    <Button
      size="small"
      variant="contained"
      startIcon={phone ? undefined : <SaveIcon />}
      disabled={!dirty || !bill?.canEditSubject}
      onClick={save}
      data-testid="review-save"
      sx={{ whiteSpace: 'nowrap', height: phone ? 40 : 32, ...(phone ? { flex: 1 } : { flex: '0 0 auto' }) }}
    >
      {translate('energy.review.save')}
    </Button>
  );
  const markButton = (phone: boolean) => (
    <Button
      size="small"
      variant="outlined"
      disabled={(!bill?.canEditSubject && !(bill?.mode === 'readonly' && bill?.modeReason?.code === 'finished')) || !bill?.stationId || bill?.reviewStatus === 'reviewed'}
      onClick={markReviewed}
      data-testid="review-mark"
      sx={{ whiteSpace: 'nowrap', height: phone ? 40 : 32, ...(phone ? { flex: 1 } : { flex: '0 0 auto' }) }}
    >
      {translate('energy.review.markReviewed')}
    </Button>
  );

  /**
   * (a) 校對欄位 —— 首屏直接看到全部核心欄位。
   * 先講「這份辨識可不可信」，再講單別／組別，再講「值對不對」。
   */
  const fieldsBody = (phone: boolean) => (
    <Box sx={{ containerType: 'inline-size' }}>
      {phone && modeReasonLine && <Box mb={1}>{modeReasonLine}</Box>}
      <RecognitionNote summary={recognition} compact />
      {/* **單別是這張單最重要的一個辨識結果** —— 它決定要開哪些流程，必須在送審前改得動。 */}
      <Box sx={{
        display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 1, mb: 1,
        '@container (min-width: 520px)': { gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1.4fr)', alignItems: 'start' },
      }}
      >
        <BillReviewGroupField compact base={base} billId={billId} value={bill?.reviewGroup ?? null}
          editable={!!bill?.canEditSubject && (bill?.executions ?? []).length === 0} onSaved={load} />
        <BillDocTypeField
          compact
          orgId={orgId}
          billId={bill?.id ?? null}
          docType={bill?.docType ?? null}
          recognizedDocType={bill?.recognizedDocType ?? null}
          binding={bill?.binding ?? null}
          // 單別的可改與否**比其他欄位嚴**：流程一開就鎖（後端算的）。
          editable={bill?.docTypeEditable !== false && !!bill?.canEditSubject}
          started={(bill?.executions ?? []).length > 0}
          onSaved={load}
        />
      </Box>
      <Stack direction="row" alignItems="center" gap={0.5} sx={{ mb: 0.5, minWidth: 0 }}>
        <Typography variant="subtitle2" sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{translate('energy.review.compare')}</Typography>
        <Tooltip title={translate('energy.review.compareHint')}>
          <InfoOutlinedIcon sx={{ fontSize: 16, color: jvTokens.muted }} data-testid="review-compare-hint" />
        </Tooltip>
      </Stack>
      {/* 「辨識值 vs 最終值」是**全站唯一一份**（`FieldDiffGrid`）—— 送件的就地校對 render 同一個元件。 */}
      <FieldDiffGrid
        key={billId}
        fields={reviewFields}
        templateId={bill?.templateId}
        // 哪些欄位在紙上找得到位置 —— 色點實心／空心靠它。
        boxedFields={boxes.map((b) => b.field)}
        ocrExtracted={bill?.ocrExtracted}
        ocrRaw={bill?.ocrRaw}
        changedFields={bill?.changedFields}
        draft={draft}
        onChange={(f, v) => setDraft({ ...draft, [f]: v })}
        editable={!!bill?.canEditSubject}
        rowTestId="review-field"
        inputTestId={(f) => `final-${f}`}
        ocrTestId="ocr-value"
        notExtractedLabel={translate('energy.review.notExtracted')}
        // 增補 B-1：點這一列 → 左欄原檔把對應位置框起來、捲到中央。
        focusedField={focusField as any}
        onFocusField={(f) => setFocusField(f)}
        extraMark={(f) => (
          // `FRONTEND.md §2.86`：在**欄位那一列**也標出來 —— 正在改數字的人才看得到。
          f === 'totalAmount' && routeChanged ? (
            <Chip
              size="small"
              data-testid="field-route-changed"
              data-direction={removedRoute ? 'removed' : 'added'}
              label={translate('energy.review.fieldRouteChanged')}
              sx={{
                mb: 0.5,
                display: 'flex',
                background: removedRoute ? jvTokens.gold : jvTokens.warn,
                color: removedRoute ? '#000' : '#fff',
                fontWeight: 700,
                height: 20,
              }}
            />
          ) : null
        )}
      />
      {/* 卡 B S3：電費單明細（DB-088～DB-107 加契約編號／區處），同一套「辨識值 vs 最終值」規則。 */}
      <Box component="details" sx={{ mt: 1.5 }} data-testid="review-detail-section">
        <Box component="summary" sx={{ cursor: 'pointer', py: 0.75, fontWeight: 600, fontSize: 14 }}>
          {translate('energy.bills.detailTitle')}（{BILL_DETAIL_FIELD_KEYS.length}）
        </Box>
        <FieldDiffGrid
          key={billId}
          fields={BILL_DETAIL_FIELD_KEYS}
          ocrExtracted={bill?.ocrExtracted}
          ocrRaw={bill?.ocrRaw}
          changedFields={bill?.detailChangedFields}
          draft={detailDraft as any}
          onChange={(f, v) => setDetailDraft({ ...detailDraft, [f]: v })}
          editable={!!bill?.canEditSubject}
          rowTestId="review-detail-field"
          inputTestId={(f) => `final-detail-${f}`}
          ocrTestId="ocr-detail-value"
          notExtractedLabel={translate('energy.review.notExtracted')}
        />
      </Box>
    </Box>
  );

  const fieldsFooter = (phone: boolean) => (phone ? (
    // 手機：底部單排兩顆主鍵，flex:1、不換行。
    <Stack direction="row" gap={1} data-testid="review-footer">
      {saveButton(true)}
      {markButton(true)}
    </Stack>
  ) : (
    <Stack direction="row" gap={1} alignItems="center" data-testid="review-footer" sx={{ minWidth: 0 }}>
      {saveButton(false)}
      {markButton(false)}
      {modeReasonLine}
    </Stack>
  ));

  /** (b) 流程與簽核 —— 路線預覽、流程圖、本關要求、缺項、動作列，一樣不少。 */
  const flowBody = (
    <Box>
          {branch?.available && (
            <Box
              data-testid="branch-preview"
              data-added={(branch.nodes ?? []).filter((n: any) => n.added).map((n: any) => n.nodeKey).join(',')}
              sx={{
                mb: 1.5, p: 1, borderRadius: 1,
                border: `1px solid ${jvTokens.hairline}`, background: jvTokens.hoverBg,
              }}
            >
              <Typography variant="caption" color="text.secondary" display="block" mb={0.5}>
                {translate('energy.review.branchPreview', {
                  name: branch.definitionName, version: branch.version,
                })}
              </Typography>
              <Stack direction="row" gap={0.5} flexWrap="wrap" alignItems="center">
                {(branch.nodes ?? []).map((n: any, i: number) => (
                  <React.Fragment key={n.nodeKey}>
                    {i > 0 && <Typography variant="caption" color="text.secondary">›</Typography>}
                    <Chip
                      size="small"
                      variant={n.added ? 'filled' : 'outlined'}
                      data-testid="branch-node"
                      data-node={n.nodeKey}
                      data-added={n.added ? '1' : '0'}
                      label={n.added ? translate('energy.review.branchAdded', { name: n.name }) : n.name}
                      sx={n.added
                        // 多出來的關卡用**燒橘**（不是紅：多一關不是錯誤）。
                        ? { background: jvTokens.warn, color: '#fff', fontWeight: 700 }
                        : { color: jvTokens.caption, borderColor: jvTokens.border }}
                    />
                  </React.Fragment>
                ))}
              </Stack>

              {/* **少一關比多一關更需要看見**（`FRONTEND.md §2.86`）。
                  把 138,195 改成 99,999，高層加簽那關就消失了 ——
                  在此之前畫面上**什麼都沒發生**，而那正是規避大額控管最省事的辦法。
                  不擋、不跳確認框：OCR 可能就是抓錯，人有權改。
                  要的是他**看得見自己做了什麼**，而且稽核留得住（`AUDIT.md §7.5`）。 */}
              {(branch.removed ?? []).length > 0 && (
                <Stack
                  direction="row"
                  gap={0.75}
                  alignItems="center"
                  flexWrap="wrap"
                  mt={1}
                  data-testid="branch-removed"
                  data-removed={(branch.removed ?? []).map((n: any) => n.nodeKey).join(',')}
                >
                  {(branch.removed ?? []).map((n: any) => (
                    <Chip
                      key={n.nodeKey}
                      size="small"
                      data-testid="branch-removed-node"
                      data-node={n.nodeKey}
                      label={translate('energy.review.branchRemoved', { name: n.name })}
                      // **金色** —— 與「多一關」的燒橘刻意不同色：
                      // 兩個方向長一樣的話，最危險的那個就被稀釋掉了。
                      sx={{
                        background: jvTokens.gold,
                        color: '#000',
                        fontWeight: 700,
                      }}
                    />
                  ))}
                  <Typography variant="caption" sx={{ color: jvTokens.gold, fontWeight: 600 }}>
                    {translate('energy.review.branchRemovedHint')}
                  </Typography>
                </Stack>
              )}
            </Box>
          )}
      {execution ? (
        <>
          <Box component="details" open sx={{ mt: 1 }}>
            <Box component="summary" sx={{ cursor: 'pointer', fontWeight: 600, fontSize: 14, py: 0.5 }}>{translate('energy.review.flow')}：流程圖與目前關卡</Box>
            {/* 分頁剛切過來時才量得到寬度 —— 隱藏時就初始化的圖會縮在角落，所以看得見時重掛一次。 */}
            <WhenVisible>{(shown) => <FlowGraph key={shown ? 'shown' : 'hidden'} organizationId={orgId} executionId={execution.id} height={260} />}</WhenVisible>
          </Box>
              {requirements.length > 0 && (
            <Box mt={2} data-testid="step-requirements">
              <Typography variant="caption" sx={{ fontWeight: 700, display: 'block', mb: 0.5 }}>
                {translate('energy.stepRequirements.title')}
              </Typography>
              <Stack direction="row" gap={0.75} flexWrap="wrap">
                {requirements.map((r: any, i: number) => {
                  const label = reqLabel(r);
                  return (
                    <Chip
                      key={`req-${r.type}-${r.type === 'attachment' ? r.category : r.path}-${i}`}
                      size="small"
                      data-testid="req-item"
                      data-met={r.met ? '1' : '0'}
                      label={`${r.met ? '✓' : '✗'} ${label}`}
                      variant="outlined"
                      sx={r.met
                        ? { color: jvTokens.caption, borderColor: jvTokens.border }
                        : { color: jvTokens.warn, borderColor: jvTokens.warn, fontWeight: 700 }}
                    />
                  );
                })}
              </Stack>
            </Box>
          )}
          {/* 被擋提示（S2）：按動作被 422 step_requirements_unmet 擋下時，逐項列出缺項。 */}
          {requirementsBlocked && (
            <Alert
              severity="warning"
              data-testid="step-requirements-blocked"
              sx={{ mt: 1.5, border: `1px solid ${jvTokens.warn}`, backgroundColor: 'transparent', color: jvTokens.warn }}
            >
              {translate('energy.stepRequirements.blocked')}
              {'：'}
              {[
                ...requirementsBlocked.missingAttachments.map((category) => reqLabel({type:'attachment', category})),
                ...requirementsBlocked.missingFields.map((p) => {
                  const match = requirements.find((r: any) => r.type === 'field' && r.path === p);
                  return match ? translate(match.labelKey, { _: p }) : p;
                }),
              ].join('、')}
            </Alert>
          )}
          {/* 動作按鈕在**圖外** —— 流程圖不是操作介面（`FRONTEND.md §3`）。
              不畫按不動的按鈕：不能做時 `ActionBar` 改印那一句原因（C7 增補 A）。 */}
          <Box mt={2} data-testid="review-actions" data-count={openTaskId ? actions.length : 0}>
            {execution.status === 'completed' ? (
              <Alert severity="success" data-testid="review-completed">辨識資料已審核通過。資料齊全時已自動建立 EF 填表任務；可開啟上方 EasyFlow 表單查看進度與缺項，尚未送出 EasyFlow。</Alert>
            ) : openTaskId ? (
              queue ? queueActionBar() : (
                // 還沒認領：〔認領並開始處理〕在頂部列（`review-claim`），這裡不畫按了會 403 的動作。
                claimState?.claimable && !claimState.claimedByMe ? (
                  <Stack direction="row" gap={1} flexWrap="wrap" alignItems="center">
                    {claimInline('review-claim-inline')}
                  </Stack>
                ) : (
                  <ActionBar actions={actions} blocked={blocked} onAction={(a) => fireAction(a)} />
                )
              )
            ) : (
              // 沒有開著的關卡（走完了、或計算節點正在跑）—— 答案在 `modeReason`。
              modeSentence()
            )}
          </Box>
        </>
      ) : (
        // 還沒送審：`intake` 的出口〔核對無誤，進入審核〕在頂部列；其他人看到 `notSubmitted` 那一句。
        <Stack gap={1} data-testid="review-no-execution" mt={1}>
          {bill?.modeReason && modeSentence()}
          {bill?.mode === 'intake' && (
            <Typography variant="body2" color="text.secondary">
              {bill?.stationId ? '校對完成後，按上方「核對無誤，進入審核」送出；送出後這裡會顯示流程圖與簽核動作。' : translate('energy.review.needsMatch')}
            </Typography>
          )}
        </Stack>
      )}
    </Box>
  );

  /** (c) 附件 ｜ 稽核歷程 ｜ 血緣 ｜ 應付紀錄 —— 原本 4 個子頁籤整段搬過來。 */
  const extrasBody = (
    // 寬表格在窄欄（手機、30% 右欄）裡自己橫捲，不撐破整頁。
    <Box data-testid="review-extras" sx={{ overflowX: 'auto', '& .MuiTable-root': { minWidth: 420 } }}>
          <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" sx={{ minHeight: 36, '& .MuiTab-root': { minHeight: 36, py: 0, px: 1.25, minWidth: 0, fontSize: 13 } }}>
            {/* 計數要用**列出來的那一份**（`extraAttachments`）——
                頁籤寫 2 而點開只有 1 筆，使用者會以為有一份載不出來。 */}
            <Tab label={`${translate('energy.review.tabAttachments')}（${extraAttachments.length}）`} />
            {/* 卡 G3：沒權限時頁籤寫「稽核（—）」，不是「稽核（0）」——後者看起來像「查過了，沒有」。 */}
            <Tab label={`${translate('energy.review.tabAudit')}（${auditDenied ? '—' : audit.length}）`} />
            <Tab label={`${translate('energy.review.tabLineage')}（${lineage.length}）`} />
            {/* US-6：財務要看得到「它是怎麼算的」。 */}
            <Tab label={`${translate('energy.review.tabPayouts')}（${payouts.length}）`} />
          </Tabs>

          {tab === 0 && (
            <>
              {/* 補件（`LIFECYCLE.md §6.7.3`）——
                  `canAddAttachment` 為 true 才畫。它比 `canEditSubject` **寬**：
                  主管說「缺一張證明」時，`act` 模式的人要有地方上傳。
                  補件不推進流程、不解除任何鎖。 */}
              <Stack direction="row" justifyContent="flex-end" mt={1}>
                {bill?.canAddAttachment && execution && (
                  <>
                    <input
                      ref={addedInputRef}
                      type="file"
                      hidden
                      data-testid="review-added-input"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) uploadAttachment(f, 'added');
                      }}
                    />
                    <Button
                      size="small"
                      variant="outlined"
                      disabled={uploading}
                      data-testid="review-add-attachment"
                      onClick={() => addedInputRef.current?.click()}
                    >
                      {translate('energy.review.addAttachment')}
                    </Button>
                  </>
                )}
              </Stack>
              <Table size="small" sx={{ mt: 1 }}>
                <TableHead>
                  <TableRow>
                    <TableCell>{translate('energy.review.filename')}</TableCell>
                    <TableCell>{translate('energy.review.attachmentRole')}</TableCell>
                    <TableCell>{translate('energy.attachmentClassify.columnTitle')}</TableCell>
                    <TableCell>{translate('energy.review.size')}</TableCell>
                    <TableCell align="right" />
                  </TableRow>
                </TableHead>
                <TableBody>
                  {extraAttachments.length ? extraAttachments.map((a) => {
                    // 一份檔案可能有多個 link（同一份掛在不同關卡）——
                    // 取第一個當它的用途；沒有 link 就是 `submitted`（DB 的預設）。
                    const role = String((a.links ?? [])[0]?.role ?? 'submitted');
                    return (
                      <TableRow key={a.id} data-testid="review-attachment" data-role={role}>
                        <TableCell>{a.originalFilename}</TableCell>
                        <TableCell>
                          <Chip
                            size="small"
                            variant="outlined"
                            label={translate(`energy.attachmentRole.${role}`, { _: role })}
                            sx={role === 'added'
                              ? { color: jvTokens.gold, borderColor: jvTokens.gold }
                              : { color: jvTokens.caption, borderColor: jvTokens.border }}
                          />
                        </TableCell>
                        <TableCell data-testid="att-classify" data-state={a.classifyState ?? ''}>
                          {a.classifyState === 'recognizing' && (
                            <Typography variant="caption" color="text.secondary">
                              {translate('energy.attachmentClassify.recognizing')}
                            </Typography>
                          )}
                          {a.classifyState === 'auto' && (
                            <Typography variant="caption">
                              {translate('energy.attachmentClassify.auto', {
                                category: translate(`energy.attachmentCategory.${a.category}`, { _: a.category }),
                              })}
                            </Typography>
                          )}
                          {(a.classifyState === 'needsCategory' || a.classifyState === 'manual') && (
                            <Select
                              size="small"
                              value={a.category ?? ''}
                              displayEmpty
                              data-testid="att-category-select"
                              onChange={(e) => setAttachmentCategory(a.id, String(e.target.value))}
                              sx={{ minWidth: 160, background: '#fff' }}
                            >
                              <MenuItem value="" disabled data-testid="att-category-placeholder">
                                {translate('energy.attachmentClassify.pickCategory')}
                              </MenuItem>
                              {ATTACHMENT_CATEGORIES.map((c) => (
                                <MenuItem key={c} value={c} data-testid="att-category-option" data-category={c}>
                                  {translate(`energy.attachmentCategory.${c}`)}
                                </MenuItem>
                              ))}
                            </Select>
                          )}
                          {role === 'source' && !a.classifyState && (
                            <Typography variant="caption">
                              {translate(`energy.attachmentCategory.${a.category ?? 'taipowerNotice'}`)}
                            </Typography>
                          )}
                        </TableCell>
                        <TableCell>{Math.ceil(Number(a.size) / 1024)} KB</TableCell>
                        <TableCell align="right">
                          <IconButton
                            size="small"
                            href={attachmentDownloadUrl(a.id, orgId)}
                            target="_blank"
                            rel="noreferrer"
                          >
                            <DownloadIcon fontSize="small" />
                          </IconButton>
                        </TableCell>
                      </TableRow>
                    );
                  }) : <EmptyRow colSpan={5} />}
                </TableBody>
              </Table>
            </>
          )}

          {tab === 1 && (
            <Table size="small" sx={{ mt: 1 }} data-testid="review-audit">
              <TableHead>
                <TableRow>
                  <TableCell>{translate('energy.review.when')}</TableCell>
                  <TableCell>{translate('energy.review.what')}</TableCell>
                  <TableCell>{translate('energy.review.who')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {audit.length ? audit.map((ev) => (
                  <TableRow key={ev.id}>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>
                      <Typography variant="caption">
                        {String(ev.occurredAt ?? '').slice(0, 19).replace('T', ' ')}
                      </Typography>
                    </TableCell>
                    <TableCell>
                      {/* 一律翻成中文，不印 raw type。翻不到就顯示 `—`。 */}
                      <Typography variant="body2">
                        {ev.summaryKey ? translate(ev.summaryKey, { _: '—' }) : '—'}
                      </Typography>
                    </TableCell>
                    <TableCell>
                      <Typography variant="body2">{ev.actorLabel || `#${ev.actorUserId ?? '—'}`}</Typography>
                      {/* 代理身分要看得出來（`AUDIT.md §4.2`）。 */}
                      {ev.onBehalfOfUserId ? (
                        <Typography variant="caption" sx={{ color: jvTokens.primary }}>
                          {translate('energy.review.onBehalfOf', { userId: ev.onBehalfOfUserId })}
                        </Typography>
                      ) : null}
                    </TableCell>
                  </TableRow>
                )) : auditDenied ? (
                  // 卡 G3（HF11 B 文案）：沒權限不能顯示成「沒有資料。」——
                  //    那會讓使用者以為真的查過、就是空的。真的沒資料時照舊是 EmptyRow。
                  <TableRow>
                    <TableCell colSpan={3}>
                      <Typography variant="body2" color="text.secondary">
                        {translate('energy.review.auditForbidden')}
                      </Typography>
                    </TableCell>
                  </TableRow>
                ) : <EmptyRow colSpan={3} />}
              </TableBody>
            </Table>
          )}

          {tab === 2 && (
            <Box mt={1}>
              {/* 血緣是**另一張圖**，節點是「一整個 execution」而不是「關卡」
                  （`WORKFLOW.md §4.9.6`）——不要跟上面的流程圖混在一起。 */}
              <Typography variant="caption" color="text.secondary" display="block" mb={1}>
                {translate('energy.review.lineageHint')}
              </Typography>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>{translate('energy.review.lineageRelation')}</TableCell>
                    <TableCell>{translate('energy.review.lineageExecution')}</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {lineage.length ? lineage.map((l: any, i: number) => (
                    <TableRow key={l.id ?? i}>
                      <TableCell>{l.relation ?? l.kind ?? '—'}</TableCell>
                      <TableCell>#{l.executionId ?? l.upstreamExecutionId ?? l.id}</TableCell>
                    </TableRow>
                  )) : <EmptyRow colSpan={2} />}
                </TableBody>
              </Table>
            </Box>
          )}

          {/* 應付紀錄（US-6、`FRONTEND.md §10 P3`）——
              **算式 ＋ 策略版本 ＋ 參數快照**三樣缺一不可：
              只給一個金額，等於要財務相信一個黑盒子。
              被取代的版本也列出來並標狀態 —— 「這個數字改過」正是稽核要看的。 */}
          {tab === 3 && (
            <Table size="small" sx={{ mt: 1 }} data-testid="payout-table">
              <TableHead>
                <TableRow>
                  <TableCell>{translate('energy.review.payoutStrategy')}</TableCell>
                  <TableCell>{translate('energy.review.payoutFormula')}</TableCell>
                  <TableCell align="right">{translate('energy.bills.amount')}</TableCell>
                  <TableCell>{translate('energy.review.payoutStatus')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {payouts.length ? payouts.map((r: any) => (
                  <TableRow key={r.id} data-testid="payout-row" data-status={r.status}>
                    <TableCell>
                      {/* 不印 strategyId —— 印「名稱 v版本」。 */}
                      <Typography variant="body2">
                        {r.strategyName ?? r.strategyType}
                        {r.strategyVersion != null ? ` v${r.strategyVersion}` : ''}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {String(r.businessDate ?? '').slice(0, 10)}
                      </Typography>
                    </TableCell>
                    <TableCell>
                      {/* 參數快照 ＋ 輸入快照 ＝ 算式。是**當時**的快照，
                          不是現在去讀策略（策略改版後回頭看才不會對不上）。 */}
                      <Typography
                        variant="caption"
                        data-testid="payout-formula"
                        sx={{ fontFamily: 'monospace', color: jvTokens.caption }}
                      >
                        {JSON.stringify(r.paramsSnapshot ?? {})}
                        {' ← '}
                        {JSON.stringify(r.inputSnapshot ?? {})}
                      </Typography>
                    </TableCell>
                    <TableCell align="right">
                      <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                        {r.amount} {r.currency ?? ''}
                      </Typography>
                    </TableCell>
                    <TableCell>
                      <Chip
                        size="small"
                        variant="outlined"
                        label={translate(`energy.payoutStatus.${r.status}`, { _: r.status })}
                        sx={r.status === 'active'
                          ? { color: jvTokens.primary, borderColor: jvTokens.primary }
                          : { color: jvTokens.muted, borderColor: jvTokens.border }}
                      />
                    </TableCell>
                  </TableRow>
                )) : <EmptyRow colSpan={4} />}
              </TableBody>
            </Table>
          )}
    </Box>
  );

  const flowAttention = routeChanged || !!requirementsBlocked || requirements.some((r: any) => !r.met);
  const dot = (color: string, title: string) => (
    <Box component="span" title={title} sx={{ width: 8, height: 8, borderRadius: '50%', background: color, display: 'inline-block', flex: '0 0 auto' }} />
  );

  const panes = ({ phone }: WorkbenchLayout): WorkbenchPane[] => [
    { key: 'fields', label: '校對欄位', body: fieldsBody(phone), footer: fieldsFooter(phone) },
    {
      key: 'flow',
      label: '流程與簽核',
      badge: flowAttention
        ? dot(removedRoute ? jvTokens.gold : jvTokens.warn, routeChanged ? translate('energy.review.fieldRouteChanged') : translate('energy.stepRequirements.title'))
        : execution ? dot(execution.status === 'completed' ? jvTokens.ok : jvTokens.primary, String(execution.status)) : undefined,
      body: flowBody,
    },
    {
      key: 'extras',
      label: '附件・稽核・應付',
      badge: <Typography component="span" variant="caption" sx={{ color: jvTokens.muted }}>{`（${extraAttachments.length}）`}</Typography>,
      body: extrasBody,
    },
  ];

  return (
    <EnergyPageFrame orgId={orgId} denied={denied} loading={loading} fullBleed>
      <ReviewWorkbench
        rootTestId="review-workbench"
        leftTestId="review-left-column"
        split={split}
        header={header}
        alerts={alerts}
        source={sourcePane}
        panes={panes}
        pane={pane}
        onPaneChange={setPane}
        dense={dense}
        phoneGroups={[
          { key: 'fields', label: '校對欄位', panes: ['fields'] },
          { key: 'other', label: '流程與其他', panes: ['flow', 'extras'] },
        ]}
      />
      {/* EasyFlow／租金預覽：對話框常駐，頂部列與「⋯」選單透過 ref 開。 */}
      <EasyFlowApplication key={`${orgId}-${billId}`} base={base} billId={billId} autoOpen={openApprovedPreview} stationId={bill.stationId} hideTrigger triggerRef={efRef} />
      <RentPaymentPreview key={`rent-${orgId}-${billId}`} base={base} billId={billId} hideTrigger triggerRef={rentRef} />
      {/* 這一頁綁在哪一條流程上 —— 看不見，但驗收指名得到（`TASKS.md #76`）。 */}
      <span
        hidden
        data-testid="bill-detail-execution"
        data-execution-id={execution?.id ?? ''}
        data-workflow-key={execution?.workflowKey ?? ''}
      />

      {/* 三種重複，三句話，同一組出口（`LIFECYCLE.md §7.2`）。
          只說「被擋了」而不給出口，使用者唯一能做的就是關掉視窗然後困惑。 */}
      <Dialog open={!!dup} onClose={() => setDup(null)} fullWidth maxWidth="sm">
        <DialogTitle data-testid="review-dup-title">
          {dup ? translate(`energy.ingest.dup.${dup.code}Title`, { _: '' }) : ''}
        </DialogTitle>
        <DialogContent>
          <Typography variant="body2" data-testid="review-dup-body" data-code={dup?.code}>
            {(() => {
              if (!dup) return '';
              const d = dup.details ?? {};
              if (dup.code === 'bill_already_submitted') {
                return translate('energy.ingest.dup.alreadySubmitted', {
                  documentNo: d.documentNo ?? (d.subjectId != null ? `#${d.subjectId}` : '—'),
                });
              }
              if (dup.code === 'already_in_review') {
                return translate('energy.ingest.dup.inReview', {
                  who: d.submittedByName ?? '—',
                  when: String(d.submittedAt ?? '').slice(0, 10),
                  node: d.currentNodeName ?? '—',
                });
              }
              return translate('energy.ingest.dup.approved', {
                documentNo: d.documentNo ?? (d.subjectId != null ? `#${d.subjectId}` : '—'),
                who: d.submittedByName ?? '—',
                when: String(d.submittedAt ?? '').slice(0, 10),
              });
            })()}
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDup(null)}>{translate('ra.action.close')}</Button>
          <Button
            data-testid="review-dup-goto"
            disabled={!dup?.details?.executionId && !dup?.details?.subjectId}
            onClick={() => {
              const d = dup?.details ?? {};
              setDup(null);
              if (d.executionId) { navigate(executionRoute(d.executionId)); return; }
              if (d.subjectId) navigate(billRoute(d.subjectId));
            }}
          >
            {translate('energy.ingest.dup.seeThatOne')}
          </Button>
          <Button
            variant="contained"
            sx={{ backgroundColor: jvTokens.warn }}
            data-testid="review-dup-discard"
            onClick={discardThis}
          >
            {translate('energy.ingest.dup.discardThis')}
          </Button>
        </DialogActions>
      </Dialog>

      {/* 指認案場（§7.4：從獨立的「例外件」頁搬過來的） */}
      <Dialog open={matchOpen} onClose={() => setMatchOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle>{translate('energy.unmatched.matchTitle')}</DialogTitle>
        <DialogContent>
          <Box display="flex" flexDirection="column" gap={2} mt={1}>
            <Typography variant="body2" color="text.secondary">
              {translate('energy.unmatched.rawIs', { value: bill?.customerNumberRaw || '—' })}
            </Typography>
            <TextField
              size="small"
              label={translate('energy.unmatched.searchStation')}
              value={stationQuery}
              onChange={(e) => { setStationQuery(e.target.value); searchStations(e.target.value); }}
              inputProps={{ 'data-testid': 'station-search' }}
            />
            <TextField
              select
              label={translate('energy.unmatched.station')}
              value={pickedStation}
              onChange={(e) => setPickedStation(e.target.value)}
              helperText={stationOptions.length ? undefined : translate('energy.unmatched.noStationFound')}
              inputProps={{ 'data-testid': 'station-picker' }}
            >
              {stationOptions.map((st) => (
                <MenuItem
                  key={st.id}
                  value={String(st.id)}
                  disabled={st.hasContract === false}
                  data-testid="station-candidate-option"
                  data-has-contract={st.hasContract === false ? 'false' : 'true'}
                >
                  {`${st.name}（${st.customerNumber ?? translate('energy.stations.noMeter')}）`}
                  {st.hasContract === false ? `　${translate('energy.unmatched.stationHasNoContract')}` : ''}
                </MenuItem>
              ))}
            </TextField>
            {matchError && <Alert severity="error">{matchError}</Alert>}
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setMatchOpen(false)}>{translate('ra.action.cancel')}</Button>
          <Button
            variant="contained"
            disabled={!pickedStation}
            data-testid="station-match-confirm"
            onClick={submitMatch}
          >
            {translate('energy.unmatched.match')}
          </Button>
        </DialogActions>
      </Dialog>

      {/* 需要理由的動作 */}
      <Dialog open={!!pendingAction} onClose={() => setPendingAction(null)} fullWidth maxWidth="xs">
        <DialogTitle>
          {pendingAction ? translate(pendingAction.labelKey, { _: pendingAction.actionKey }) : ''}
        </DialogTitle>
        <DialogContent>
          <Box display="flex" flexDirection="column" gap={2} mt={1}>
            <Typography variant="caption" color="text.secondary">
              {translate('energy.myTasks.reasonRequired')}
            </Typography>
            <TextField
              autoFocus multiline minRows={3}
              label={translate('energy.myTasks.reason')}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setPendingAction(null)}>{translate('ra.action.cancel')}</Button>
          <Button
            variant="contained"
            disabled={!reason.trim()}
            onClick={() => pendingAction && runAction(pendingAction, reason.trim(), pendingThen)}
          >
            {translate('ra.action.confirm')}
          </Button>
        </DialogActions>
      </Dialog>
    </EnergyPageFrame>
  );
};

export default BillDetailBody;
