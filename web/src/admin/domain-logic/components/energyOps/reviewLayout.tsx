import * as React from 'react';
import {
  Box, Stack, ToggleButton, ToggleButtonGroup, Tooltip, Typography,
} from '@mui/material';
import { jvTokens } from './shared';

/**
 * **校對工作台：進來就佔滿全視窗，左原檔、右欄位，兩欄各自捲動。**
 *
 * 校對台（`BillDetailBody`：整頁與「我的工作」抽屜）與收件批次的就地校對
 * （`IngestBatchDetailPage` 的全視窗工作台）共用這一份骨架 —— 兩處做的是同一件事：
 * 左邊看紙、右邊改值。
 *
 * ### 為什麼重做（2026-12-16，使用者退回 MPW68 版）
 *
 * 上一版在原檔上方疊了 6 層（抽屜 header、流程大卡、EasyFlow／租金大鈕、
 * 印兩次案場名的標題列、獨立比例列、原檔卡內的標題），1080p 下 PDF 要到 y≈510 才開始，
 * 外層還有一條整頁捲軸 —— 使用者得先往下滑、再放大。手機 390 更直接炸版。
 *
 * 這一版的規則：
 * - 外層**鎖高**（吃父層 100%），只有左右兩欄自己捲；頂部只有**一條**精簡列
 *   （≤ 52px），警示條只在觸發時出現。
 * - 版面依**容器寬度**決定（不是視窗寬度 —— 同一塊內容會放在整頁、全螢幕抽屜、
 *   56% 側邊抽屜三種寬度裡）：≥ 768 雙欄，< 768 手機分段。
 * - 右欄分頁與手機分段一律 **CSS 切換**（`display: none`），內容**保持掛載** ——
 *   既有 crawler 的 `data-testid` 探針、未存的草稿、已載入的原檔都不因切頁而消失。
 */
export type ReviewSplit = 'std' | 'wide';

export const REVIEW_SPLIT_KEY = 'eo.review.split';
/** 原檔欄的寬度百分比：標準 60/40、原檔加寬 70/30。 */
export const REVIEW_SPLITS: Record<ReviewSplit, { label: string; leftPct: number }> = {
  std: { label: '60/40', leftPct: 60 },
  wide: { label: '70/30', leftPct: 70 },
};
/** 容器寬度小於這個值 ＝ 手機分段（單欄＋分段切換）。 */
export const WORKBENCH_PHONE_MAX = 768;
/** 容器寬度小於這個值 ＝ 頂部列把次要按鈕收進「⋯」選單（56% 側邊抽屜、筆電窄視窗）。 */
export const WORKBENCH_COMPACT_MAX = 1180;
/** 右欄至少留多寬（窄的時候先犧牲原檔，不把欄位表擠爛）。 */
export const WORKBENCH_RIGHT_MIN = 340;

const readStored = <T extends string>(key: string, allowed: readonly T[], fallback: T, alias?: Record<string, T>): T => {
  try {
    const raw = window.localStorage.getItem(key);
    const v = raw && alias?.[raw] ? alias[raw] : raw;
    return v && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
  } catch { return fallback; }
};

/** 記在 localStorage 的二選一（壞值、讀不到都退回預設；`alias` 讓舊值對到新值）。 */
export function useStoredChoice<T extends string>(
  key: string, allowed: readonly T[], fallback: T, alias?: Record<string, T>,
): [T, (v: T) => void] {
  const [value, setValue] = React.useState<T>(() => readStored(key, allowed, fallback, alias));
  const set = React.useCallback((v: T) => {
    setValue(v);
    try { window.localStorage.setItem(key, v); } catch { /* 無痕模式寫不進去就只在這一頁有效 */ }
  }, [key]);
  return [value, set];
}

export const useReviewSplit = () => useStoredChoice<ReviewSplit>(REVIEW_SPLIT_KEY, ['std', 'wide'], 'std');

/**
 * 量一個元素的寬度（ResizeObserver）。回 `[ref, width]`；還沒量到時 width 是 0。
 * 呼叫端用 `width || window.innerWidth` 當退路 —— jsdom 量不到寬度，要當桌機。
 */
export function useElementWidth<T extends HTMLElement>(): [(el: T | null) => void, number] {
  const [width, setWidth] = React.useState(0);
  const roRef = React.useRef<ResizeObserver | null>(null);
  const ref = React.useCallback((el: T | null) => {
    roRef.current?.disconnect();
    roRef.current = null;
    if (!el) return;
    setWidth(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    roRef.current = ro;
  }, []);
  React.useEffect(() => () => roRef.current?.disconnect(), []);
  return [ref, width];
}

const fallbackWidth = () => (typeof window !== 'undefined' ? window.innerWidth : 1024);

/** 比例切換（放在文件工具列裡；testid 與上一版相同）。 */
export const ReviewSplitToggle: React.FC<{ value: ReviewSplit; onChange: (v: ReviewSplit) => void }> = ({ value, onChange }) => (
  <Tooltip title="原檔／欄位比例">
    <Box component="span" data-testid="review-split-bar" sx={{ display: 'inline-flex', alignItems: 'center' }}>
      <ToggleButtonGroup
        size="small"
        exclusive
        value={value}
        onChange={(_, v: ReviewSplit | null) => { if (v) onChange(v); }}
        data-testid="review-split-toggle"
        aria-label="原檔／欄位比例"
        sx={{ gap: 0.25, '& .MuiToggleButtonGroup-grouped': { ml: '0 !important', borderRadius: '6px !important', border: `1px solid ${jvTokens.border} !important` } }}
      >
        {(Object.keys(REVIEW_SPLITS) as ReviewSplit[]).map((k) => (
          <ToggleButton
            key={k}
            value={k}
            data-testid={`review-split-${k}`}
            sx={{ py: 0, px: 0.75, height: 28, fontSize: 12, lineHeight: 1, whiteSpace: 'nowrap' }}
          >
            {REVIEW_SPLITS[k].label}
          </ToggleButton>
        ))}
      </ToggleButtonGroup>
    </Box>
  </Tooltip>
);

/** 工作台的版面資訊（交給頂部列的 render 函式）。 */
export interface WorkbenchLayout {
  /** 手機分段（容器 < 768）。 */
  phone: boolean;
  /** 次要按鈕要收進「⋯」選單（容器 < 1180，含手機）。 */
  compact: boolean;
  width: number;
  /**
   * 精實列高（整頁路由：上面還有一條 AppBar）—— 頂部列 36、文件工具列與右欄分頁 32；
   * 抽屜與送件全視窗是 44／36。
   */
  dense: boolean;
}

export interface WorkbenchPane {
  key: string;
  label: React.ReactNode;
  /** 分頁標籤旁的小標記（筆數、狀態色點）。 */
  badge?: React.ReactNode;
  body: React.ReactNode;
  /** 固定在這一頁底部的操作列（不跟著內容捲走）。 */
  footer?: React.ReactNode;
}

export interface ReviewWorkbenchProps {
  /** 唯一頂部列；收到版面資訊自己決定要畫幾顆鈕。 */
  header: (layout: WorkbenchLayout) => React.ReactNode;
  /** 只在觸發時才有內容的警示條（正常單據傳 null，佔 0px）。 */
  alerts?: React.ReactNode;
  /** 左欄：原檔舞台（要能吃滿高度）。可以是函式：手機與桌機的工具列插槽不同。 */
  source: React.ReactNode | ((layout: WorkbenchLayout) => React.ReactNode);
  /** 右欄的分頁（第一頁是預設）。可以是函式：手機的底列與桌機不同。 */
  panes: WorkbenchPane[] | ((layout: WorkbenchLayout) => WorkbenchPane[]);
  /** 手機分段：原檔預覽之外，右欄分頁怎麼分組（不給＝一頁一段）。 */
  phoneGroups?: Array<{ key: string; label: string; panes: string[] }>;
  sourceLabel?: string;
  split: ReviewSplit;
  /** 底部固定在整個工作台最下面（手機模式用；桌機由各分頁自己的 footer 負責）。 */
  rootTestId?: string;
  splitTestId?: string;
  leftTestId?: string;
  /** 掛在雙欄容器上的額外 data-*（例如 `data-item`）。 */
  splitData?: Record<string, string | number>;
  /** 受控的右欄分頁（不給就自己記）。 */
  pane?: string;
  onPaneChange?: (key: string) => void;
  /** 精實列高（見 `WorkbenchLayout.dense`）。 */
  dense?: boolean;
}

/** 文件工具列與右欄分頁列的高度（兩條對齊成同一條線）。 */
export const workbenchToolbarHeight = (dense: boolean) => (dense ? 32 : 36);

export const ReviewWorkbench: React.FC<ReviewWorkbenchProps> = ({
  header, alerts, source: sourceProp, panes: panesProp, phoneGroups, sourceLabel = '原檔預覽', split,
  rootTestId = 'review-workbench', splitTestId = 'review-split', leftTestId, splitData,
  pane: paneProp, onPaneChange, dense = false,
}) => {
  const [rootRef, measured] = useElementWidth<HTMLDivElement>();
  const width = measured || fallbackWidth();
  const phone = width < WORKBENCH_PHONE_MAX;
  const compact = width < WORKBENCH_COMPACT_MAX;
  const layout: WorkbenchLayout = { phone, compact, width, dense: dense && !phone };
  const barH = workbenchToolbarHeight(layout.dense);
  const source = typeof sourceProp === 'function' ? sourceProp(layout) : sourceProp;
  const panes = typeof panesProp === 'function' ? panesProp(layout) : panesProp;

  const [paneState, setPaneState] = React.useState(panes[0]?.key ?? '');
  const pane = paneProp ?? paneState;
  const setPane = (k: string) => { setPaneState(k); onPaneChange?.(k); };

  const groups = phoneGroups ?? panes.map((p) => ({ key: p.key, label: String(p.label), panes: [p.key] }));
  /** 手機分段：'source' 或某一組的 key。 */
  const [phoneTab, setPhoneTab] = React.useState<string>('source');
  const phoneGroup = groups.find((g) => g.key === phoneTab);

  const paneVisible = (k: string) => (phone ? !!phoneGroup?.panes.includes(k) : pane === k);
  const leftPct = REVIEW_SPLITS[split].leftPct;

  return (
    <Box
      ref={rootRef}
      data-testid={rootTestId}
      data-layout={phone ? 'phone' : 'desk'}
      sx={{
        height: '100%', minHeight: 0, width: '100%', display: 'flex', flexDirection: 'column',
        overflow: 'hidden', background: '#fff',
      }}
    >
      {header(layout)}
      {alerts}
      {phone && (
        <Box sx={{ px: 1, py: 0.75, borderBottom: `1px solid ${jvTokens.border}`, flex: '0 0 auto' }}>
          <ToggleButtonGroup
            exclusive
            fullWidth
            size="small"
            value={phoneTab}
            onChange={(_, v: string | null) => { if (v) setPhoneTab(v); }}
            data-testid="review-phone-tabs"
            // 分段之間留縫、不用 MUI 群組的 -1px 疊邊（量測要零重疊）。
            sx={{ gap: 0.75, '& .MuiToggleButtonGroup-grouped': { ml: '0 !important', border: `1px solid ${jvTokens.border} !important`, borderRadius: '8px !important' }, '& .Mui-selected': { borderColor: `${jvTokens.primary} !important`, color: `${jvTokens.primary} !important`, background: '#F1EEF8 !important', fontWeight: 700 } }}
          >
            {[{ key: 'source', label: sourceLabel }, ...groups].map((g) => (
              <ToggleButton
                key={g.key}
                value={g.key}
                data-testid={`review-phone-tab-${g.key}`}
                sx={{ height: 34, py: 0, fontSize: 13, whiteSpace: 'nowrap', lineHeight: 1 }}
              >
                {g.label}
              </ToggleButton>
            ))}
          </ToggleButtonGroup>
        </Box>
      )}
      <Box
        data-testid={splitTestId}
        data-split={split}
        {...Object.fromEntries(Object.entries(splitData ?? {}).map(([k, v]) => [`data-${k}`, String(v)]))}
        sx={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'row', minWidth: 0 }}
      >
        <Box
          data-testid={leftTestId}
          data-pane="source"
          sx={{
            display: phone && phoneTab !== 'source' ? 'none' : 'flex',
            flexDirection: 'column',
            minWidth: 0,
            minHeight: 0,
            width: phone ? '100%' : `min(${leftPct}%, calc(100% - ${WORKBENCH_RIGHT_MIN}px))`,
            flex: phone ? 1 : '0 0 auto',
          }}
        >
          {source}
        </Box>
        <Box
          data-testid="review-right-column"
          sx={{
            display: phone && phoneTab === 'source' ? 'none' : 'flex',
            flexDirection: 'column',
            flex: 1,
            minWidth: 0,
            minHeight: 0,
            borderLeft: phone ? 'none' : `1px solid ${jvTokens.border}`,
          }}
        >
          {!phone && panes.length > 1 && (
            /*
              右欄分頁用**按鈕組**（`aria-pressed`），刻意不用 MUI `<Tabs>`（`role="tab"`）：
              頁面裡的 `[role=tab]` 留給「附件｜稽核歷程｜血緣｜應付紀錄」那組子頁籤 ——
              既有 crawler（roles／modes／tenant-console）用 `[role=tab]` 找子頁籤，
              外層也占 `role="tab"` 的話，「第一個含『應付』／第 0 個頁籤」就會對到外層這一排。
            */
            <ToggleButtonGroup
              exclusive
              fullWidth
              value={pane}
              onChange={(_, v: string | null) => { if (v) setPane(v); }}
              data-testid="review-pane-tabs"
              aria-label="右欄分頁"
              sx={{
                height: barH, flex: '0 0 auto', borderBottom: `1px solid ${jvTokens.border}`, borderRadius: 0,
                '& .MuiToggleButtonGroup-grouped': {
                  border: 'none !important', borderRadius: '0 !important', ml: '0 !important',
                  height: barH, py: 0, fontSize: 13, whiteSpace: 'nowrap', textTransform: 'none',
                  color: jvTokens.caption, borderBottom: '2px solid transparent !important',
                },
                '& .MuiToggleButtonGroup-grouped.Mui-selected': {
                  color: jvTokens.primary, fontWeight: 700, background: 'transparent',
                  borderBottom: `2px solid ${jvTokens.primary} !important`,
                },
              }}
            >
              {panes.map((p) => (
                <ToggleButton key={p.key} value={p.key} data-testid={`review-pane-tab-${p.key}`}>
                  <Stack direction="row" alignItems="center" gap={0.5} component="span">
                    <span>{p.label}</span>
                    {p.badge}
                  </Stack>
                </ToggleButton>
              ))}
            </ToggleButtonGroup>
          )}
          {/* 桌機：每一頁自己捲、底列固定；手機：整欄一起捲、底列 sticky 貼底。 */}
          <Box sx={{
            flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column',
            ...(phone ? { overflowY: 'auto', overflowX: 'hidden' } : {}),
          }}
          >
            {panes.map((p) => (
              <Box
                key={p.key}
                data-testid={`review-pane-${p.key}`}
                data-active={paneVisible(p.key) ? '1' : '0'}
                sx={{
                  display: paneVisible(p.key) ? 'flex' : 'none',
                  flexDirection: 'column',
                  // 手機：整欄一起捲；有底列的那一頁在內容短時也把底列推到最底（`1 0 auto`），長的時候底列 sticky 貼底。
                  // 沒有底列的頁（流程與其他）照內容高度排，不分攤空白。
                  ...(phone ? { flex: p.footer ? '1 0 auto' : '0 0 auto' } : { flex: 1, minHeight: 0 }),
                }}
              >
                <Box sx={{
                  px: phone ? 1.5 : 2, py: 1.5, minWidth: 0,
                  ...(phone ? { flex: p.footer ? '1 0 auto' : '0 0 auto' } : { flex: 1, minHeight: 0, overflowY: 'auto', overflowX: 'hidden' }),
                }}
                >
                  {p.body}
                </Box>
                {p.footer && (
                  <Box
                    data-testid={`review-pane-footer-${p.key}`}
                    sx={{
                      flex: '0 0 auto',
                      borderTop: `1px solid ${jvTokens.border}`,
                      background: '#fff',
                      px: phone ? 1 : 2,
                      py: 1,
                      ...(phone ? { position: 'sticky', bottom: 0, zIndex: 2, boxShadow: '0 -2px 8px rgba(0,0,0,0.06)' } : {}),
                    }}
                  >
                    {p.footer}
                  </Box>
                )}
              </Box>
            ))}
          </Box>
        </Box>
      </Box>
    </Box>
  );
};

/** 頂部列：左（可截斷）＋右（不換行）。高度固定、絕不換行。 */
export const WorkbenchBar: React.FC<{
  left: React.ReactNode;
  right?: React.ReactNode;
  testId?: string;
  dense?: boolean;
  bordered?: boolean;
}> = ({ left, right, testId, dense, bordered = true }) => (
  <Box
    data-testid={testId}
    sx={{
      display: 'flex', alignItems: 'center', gap: 1, flex: '0 0 auto',
      minHeight: dense ? 36 : 44, height: dense ? 36 : 44,
      px: 1, minWidth: 0, overflow: 'hidden', whiteSpace: 'nowrap',
      borderBottom: bordered ? `1px solid ${jvTokens.border}` : 'none',
      background: '#fff',
    }}
  >
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flex: 1, minWidth: 0, overflow: 'hidden' }}>
      {left}
    </Box>
    {right && (
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, flex: '0 0 auto' }}>
        {right}
      </Box>
    )}
  </Box>
);

/** 工作台標題（案場名／檔名）：單行截斷，**至少 80px**，絕不擠成單字直排。 */
export const WorkbenchTitle: React.FC<{ children: React.ReactNode; title?: string; testId?: string }> = ({ children, title, testId = 'workbench-title' }) => (
  <Typography
    component="span"
    data-testid={testId}
    title={title}
    noWrap
    sx={{
      fontWeight: 700, fontSize: 16, minWidth: 80, flex: '0 1 auto', overflow: 'hidden',
      textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: jvTokens.text ?? 'inherit',
    }}
  >
    {children}
  </Typography>
);

/**
 * 警示條：一條一行，觸發時才出現。
 * 文字截斷、完整句子放 `title`（滑過看全文）；動作鈕在右邊不換行。
 */
export const WorkbenchAlert: React.FC<{
  testId: string;
  text: string;
  tone?: 'warn' | 'gold' | 'info';
  action?: React.ReactNode;
  data?: Record<string, string>;
  children?: React.ReactNode;
}> = ({ testId, text, tone = 'warn', action, data, children }) => {
  const color = tone === 'gold' ? '#7a5b00' : tone === 'info' ? jvTokens.primary : jvTokens.warn;
  const bg = tone === 'gold' ? '#fff7dc' : tone === 'info' ? '#f3eef9' : '#fff3ec';
  return (
    <Box
      role="alert"
      data-testid={testId}
      {...Object.fromEntries(Object.entries(data ?? {}).map(([k, v]) => [`data-${k}`, v]))}
      sx={{
        display: 'flex', alignItems: 'center', gap: 1, px: 1.5, minHeight: 32, flex: '0 0 auto',
        background: bg, color, borderBottom: `1px solid ${jvTokens.border}`, fontSize: 13, minWidth: 0,
      }}
    >
      <Box
        component="span"
        title={text}
        sx={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 600 }}
      >
        {text}
      </Box>
      {children}
      {action && <Box sx={{ flex: '0 0 auto', display: 'flex', alignItems: 'center' }}>{action}</Box>}
    </Box>
  );
};

/**
 * 子元件只在自己**看得見（有寬度）**之後才算「顯示過」—— 給隱藏分頁裡要量尺寸的東西
 * （流程圖：隱藏時初始化會縮在角落）。children 收到 `shown`，可拿來當 key 重掛。
 * 內容一律掛著（探針還在），只是多一次重掛。
 */
export const WhenVisible: React.FC<{ children: (shown: boolean) => React.ReactNode }> = ({ children }) => {
  const [ref, width] = useElementWidth<HTMLDivElement>();
  const [shown, setShown] = React.useState(false);
  React.useEffect(() => { if (width > 0) setShown(true); }, [width]);
  return <Box ref={ref}>{children(shown)}</Box>;
};
