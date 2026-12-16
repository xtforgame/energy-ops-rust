import * as React from 'react';
import { Box, Button, Paper, Stack, Tab, Tabs, ThemeProvider, Typography, createTheme, useTheme } from '@mui/material';
import { jvTokens } from '../../../themes/jvTheme';

/**
 * 卡 20261216-0630（全站 UI 重構第 1 批）：共用現代 UI 基底元件。
 *
 * 原則：一頁一個 PageHeader；內容一律放在 SectionCard（白卡＋細框＋微陰影）；狀態用膠囊，
 * 一定帶文字（顏色只是輔助）；按鈕永遠單行（主題已全域 nowrap），窄螢幕時整排操作換到下一行，
 * 不擠壓、不讓單顆按鈕變兩行。
 */

/* ───────────────────────── OutlinedFields ───────────────────────── */

/**
 * 全站表單沿用 `themes.tsx` 的 standard（底線）輸入框——MPW70 校對工作台的欄位列高度靠它，不全站改。
 * 本卡改版的區域（Wizard、清單與建檔頁的篩選列）包一層，局部改成圓角 8px 外框輸入框。
 */
const outlinedOverrides = (outer: any) => ({
  components: {
    MuiTextField: { defaultProps: { ...outer.components?.MuiTextField?.defaultProps, variant: 'outlined', size: 'small', margin: 'none' } },
    MuiSelect: { defaultProps: { ...outer.components?.MuiSelect?.defaultProps, variant: 'outlined', size: 'small' } },
    MuiFormControl: { defaultProps: { ...outer.components?.MuiFormControl?.defaultProps, variant: 'outlined', size: 'small', margin: 'none' } },
  },
});
/** 以外層主題為底（`createTheme(outer, 覆寫)`），只換表單預設；沒有外層 Provider 時用 MUI 預設主題。 */
export const OutlinedFields: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const outer = useTheme();
  const theme = React.useMemo(() => createTheme(outer as any, outlinedOverrides(outer)), [outer]);
  return <ThemeProvider theme={theme}>{children}</ThemeProvider>;
};

/* ───────────────────────── PageHeader ───────────────────────── */

export const PageHeader: React.FC<{
  title: React.ReactNode;
  /** 標題下一行的說明或指標膠囊 */
  subtitle?: React.ReactNode;
  /** 右側操作列（窄螢幕時自動換到標題下面一整排，按鈕本身不換行） */
  actions?: React.ReactNode;
  /** 標題左側（例如返回鈕） */
  leading?: React.ReactNode;
  testId?: string;
}> = ({ title, subtitle, actions, leading, testId = 'page-header' }) => (
  <Box
    data-testid={testId}
    sx={{
      display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between',
      // jv 的 AppBar 實高 68px、react-admin 只讓出 48px：頁首多讓 20px，不貼著頂列。
      columnGap: 2, rowGap: 1.25, mt: '20px', mb: 2.5, minWidth: 0,
    }}
  >
    <Stack direction="row" alignItems="center" gap={1} sx={{ minWidth: 0, flex: '1 1 240px' }}>
      {leading}
      <Box sx={{ minWidth: 0 }}>
        <Typography
          variant="h5" component="h1" data-testid={`${testId}-title`}
          sx={{ fontSize: { xs: 20, md: 22 }, lineHeight: 1.3, overflowWrap: 'anywhere' }}
        >
          {title}
        </Typography>
        {subtitle && (
          <Box sx={{ mt: 0.5, color: 'text.secondary', typography: 'body2', minWidth: 0 }} data-testid={`${testId}-subtitle`}>
            {subtitle}
          </Box>
        )}
      </Box>
    </Stack>
    {actions && (
      <Stack
        direction="row" gap={1} alignItems="center" data-testid={`${testId}-actions`}
        sx={{ flexWrap: 'wrap', justifyContent: 'flex-end', rowGap: 1, minWidth: 0, maxWidth: '100%' }}
      >
        {actions}
      </Stack>
    )}
  </Box>
);

/* ───────────────────────── SectionCard ───────────────────────── */

export const SectionCard: React.FC<{
  title?: React.ReactNode;
  /** 標題旁的小字或膠囊 */
  meta?: React.ReactNode;
  /** 右側局部動作 */
  actions?: React.ReactNode;
  children?: React.ReactNode;
  testId?: string;
  /** 內文不留內距（例如表格貼齊卡片邊） */
  flush?: boolean;
  sx?: any;
  /** 第 2 批：額外掛在外框上的屬性（例如 `data-section`），讓既有選擇器照舊找得到 */
  rootProps?: Record<string, string | number | undefined>;
}> = ({ title, meta, actions, children, testId, flush, sx, rootProps }) => (
  <Paper
    elevation={1}
    {...rootProps}
    data-testid={testId}
    sx={{ borderRadius: `${jvTokens.radiusCard}px`, overflow: 'hidden', minWidth: 0, ...sx }}
  >
    {(title || actions) && (
      <Box
        sx={{
          display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between',
          columnGap: 1.5, rowGap: 1, px: 2.5, py: 1.5, borderBottom: `1px solid ${jvTokens.cardBorder}`, minHeight: 52,
        }}
      >
        <Stack direction="row" alignItems="center" gap={1} sx={{ minWidth: 0, flexWrap: 'wrap' }}>
          {title && <Typography component="h2" sx={{ fontSize: 15, fontWeight: 700, color: jvTokens.text }}>{title}</Typography>}
          {meta}
        </Stack>
        {actions && <Stack direction="row" gap={1} alignItems="center" sx={{ flexWrap: 'wrap', rowGap: 1 }}>{actions}</Stack>}
      </Box>
    )}
    <Box sx={{ p: flush ? 0 : 2.5, minWidth: 0 }}>{children}</Box>
  </Paper>
);

/* ───────────────────────── ReadinessPill ───────────────────────── */

export type PillTone = 'ok' | 'wait' | 'todo' | 'others' | 'muted' | 'primary';

const TONE: Record<PillTone, { fg: string; bg: string; dot: string }> = {
  ok: { fg: jvTokens.ok, bg: jvTokens.okBg, dot: jvTokens.ok },
  wait: { fg: '#8A6A1F', bg: jvTokens.goldBg, dot: jvTokens.gold },
  todo: { fg: jvTokens.warn, bg: jvTokens.warnBg, dot: jvTokens.warn },
  others: { fg: jvTokens.primary, bg: jvTokens.hoverBg, dot: jvTokens.primary },
  muted: { fg: jvTokens.caption, bg: '#F1F2F5', dot: jvTokens.faint },
  primary: { fg: '#ffffff', bg: jvTokens.primary, dot: '#ffffff' },
};

/** 後端狀態鍵 → 膠囊色調（文字一律由呼叫端給，顏色只是輔助）。 */
export const LANE_TONE: Record<string, PillTone> = {
  ready: 'ok', waitBill: 'wait', todo: 'todo', waitOthers: 'others', notApplicable: 'muted', off: 'muted',
};

/** 電費線／租金線狀態膠囊：圓點＋文字，單行不換行。 */
export const ReadinessPill: React.FC<{
  tone: PillTone; label: React.ReactNode; prefix?: React.ReactNode; testId?: string; state?: string; title?: string;
}> = ({ tone, label, prefix, testId, state, title }) => {
  const c = TONE[tone];
  return (
    <Box
      component="span" data-testid={testId} data-state={state} data-tone={tone} title={title}
      sx={{
        display: 'inline-flex', alignItems: 'center', gap: 0.75, height: 24, px: 1.25, borderRadius: 999,
        bgcolor: c.bg, color: c.fg, fontSize: 12.5, fontWeight: 600, whiteSpace: 'nowrap', lineHeight: 1, maxWidth: '100%',
        flexShrink: 0,
      }}
    >
      <Box component="span" sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: c.dot, flexShrink: 0 }} />
      {prefix && <Box component="span" sx={{ opacity: 0.8, fontWeight: 500 }}>{prefix}</Box>}
      <Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{label}</Box>
    </Box>
  );
};

/* ───────────────────────── StepProgressChip ───────────────────────── */

/** 建檔進度標章：「建檔 3/5」＋五格小進度。全完成轉綠。 */
export const StepProgressChip: React.FC<{ done: number; total?: number; testId?: string; compact?: boolean }> = ({ done, total = 5, testId = 'step-progress', compact }) => {
  const complete = done >= total;
  const color = complete ? jvTokens.ok : jvTokens.primary;
  return (
    <Box
      component="span" data-testid={testId} data-done={done} data-total={total}
      title={`建檔進度 ${done}/${total}`}
      sx={{
        display: 'inline-flex', alignItems: 'center', gap: 0.75, height: 24, px: 1, borderRadius: 999,
        border: `1px solid ${complete ? jvTokens.okBorder : jvTokens.track}`, bgcolor: complete ? jvTokens.okBg : '#fff',
        color, fontSize: 12, fontWeight: 700, whiteSpace: 'nowrap', flexShrink: 0, fontVariantNumeric: 'tabular-nums',
      }}
    >
      {!compact && <span>建檔</span>}
      <span>{done}/{total}</span>
      <Box component="span" sx={{ display: 'inline-flex', gap: '2px' }} aria-hidden>
        {Array.from({ length: total }, (_, i) => (
          <Box key={i} component="span" sx={{ width: 8, height: 4, borderRadius: 2, bgcolor: i < done ? color : jvTokens.track }} />
        ))}
      </Box>
    </Box>
  );
};

/* ───────────────────────── EmptyState ───────────────────────── */

export const EmptyState: React.FC<{
  title: React.ReactNode; hint?: React.ReactNode; action?: { label: string; onClick: () => void; testId?: string }; testId?: string; icon?: React.ReactNode;
}> = ({ title, hint, action, testId = 'empty-state', icon }) => (
  <Stack alignItems="center" justifyContent="center" gap={1} data-testid={testId} sx={{ py: 4, px: 2, textAlign: 'center', color: 'text.secondary' }}>
    {icon}
    <Typography sx={{ fontWeight: 600, color: jvTokens.textSecondary }}>{title}</Typography>
    {hint && <Typography variant="body2" sx={{ maxWidth: 520 }}>{hint}</Typography>}
    {action && <Button variant="outlined" size="small" onClick={action.onClick} data-testid={action.testId} sx={{ mt: 0.5 }}>{action.label}</Button>}
  </Stack>
);

/* ───────────────────────── CardTable ───────────────────────── */

/**
 * 卡 20261216-0757（第 2 批）：表格外框。md 以上是白卡裡的簡潔表格（窄時卡內橫捲，不撐破頁面）；
 * 窄於 md（含 390 手機）用**純 CSS** 把每一列轉成一張卡片：表頭隱藏、每格一行、左側自動印欄名（`labels`）。
 * 不改表格 DOM —— 列上的 `data-testid`、點擊、排序全部照舊。
 * - `labels[i]` 給空字串：那一格不印欄名、整行顯示（通常是第一格＝標題列，會加粗）。
 * - `colSpan` 的格（空狀態列）不印欄名。
 */
export const CardTable: React.FC<{
  labels: string[];
  children: React.ReactNode;
  testId?: string;
  /** 桌機表格最小寬（超過卡片寬時卡內橫捲） */
  minWidth?: number;
  /** 包在白卡裡（預設 true）；已在 SectionCard（flush）裡的給 false */
  card?: boolean;
}> = ({ labels, children, testId, minWidth, card = true }) => {
  const labelRules = React.useMemo(() => {
    const r: Record<string, any> = {};
    labels.forEach((l, i) => {
      r[`& tbody td:nth-of-type(${i + 1})::before`] = l ? { content: JSON.stringify(l) } : { content: 'none' };
      if (!l) r[`& tbody td:nth-of-type(${i + 1})`] = { fontWeight: 600, display: 'block' };
    });
    return r;
  }, [labels]);
  return (
    <Box
      data-testid={testId} data-card-table="1" data-card-labels={labels.join('|')}
      sx={(t: any) => ({
        minWidth: 0, maxWidth: '100%',
        ...(card ? { bgcolor: '#fff', border: `1px solid ${jvTokens.cardBorder}`, borderRadius: `${jvTokens.radiusCard}px`, boxShadow: jvTokens.cardShadow } : {}),
        [t.breakpoints.up('md')]: {
          // 表格比卡片寬時只在卡內橫捲：contain 讓表格的最小寬不往外撐大頁面（零水平溢位）。
          overflowX: 'auto', overflowY: 'hidden', contain: 'inline-size',
          '& table': { minWidth: minWidth ?? 'auto' },
          '& tbody tr:last-of-type td': { borderBottom: 0 },
        },
        [t.breakpoints.down('md')]: {
          // 包在白卡裡（card）時外框讓給每列卡片；放在 flush 分區卡裡（!card）時留內距，卡片列不貼著分區卡邊。
          ...(card ? { bgcolor: 'transparent', border: 0, boxShadow: 'none' } : { px: 1.5, pt: 1.5, pb: 0.5 }),
          '& table, & tbody': { display: 'block', width: '100%', minWidth: 0 },
          '& thead': { display: 'none' },
          '& tbody tr': {
            display: 'block', bgcolor: '#fff', border: `1px solid ${jvTokens.cardBorder}`, borderRadius: '10px',
            px: 1.5, py: 1, mb: 1, height: 'auto', minWidth: 0,
          },
          '& tbody td': {
            // align="right" 的格在 MUI 是 row-reverse：卡片列一律欄名在左、值在右側接著排。
            display: 'flex', flexDirection: 'row !important', justifyContent: 'flex-start !important', alignItems: 'flex-start', gap: 1.5, border: 0, px: 0, py: 0.5, minWidth: 0,
            whiteSpace: 'normal !important', overflowWrap: 'anywhere', textAlign: 'left !important', maxWidth: 'none !important',
            width: 'auto !important', height: 'auto',
            '& > *': { minWidth: 0 },
          },
          '& tbody td::before': {
            flex: '0 0 84px', color: jvTokens.caption, fontSize: 12, lineHeight: '20px', fontWeight: 500, whiteSpace: 'nowrap',
          },
          '& tbody td:empty': { display: 'none' },
          ...labelRules,
          // 整列只有一格跨欄（空狀態、可展開的明細列）：不畫成卡片框，收合時不留空白卡。
          '& tbody tr:has(> td[colspan]:only-child)': { border: 0, bgcolor: 'transparent', px: 0, py: 0, mb: 0 },
          '& tbody td[colspan]': { display: 'block', textAlign: 'center !important', fontWeight: 400 },
          '& tbody td[colspan]::before': { content: 'none' },
        },
      })}
    >
      {children}
    </Box>
  );
};

/* ───────────────────────── StatCard ───────────────────────── */

/** 統計小卡：標題＋大數字（等寬）＋一行說明。 */
export const StatCard: React.FC<{
  label: React.ReactNode; value: React.ReactNode; hint?: React.ReactNode; testId?: string; tone?: PillTone; onClick?: () => void;
  /** 額外掛在外框上的屬性（例如 `data-kpi`） */
  rootProps?: Record<string, string | number | undefined>;
  valueTestId?: string;
}> = ({ label, value, hint, testId, tone, onClick, rootProps, valueTestId }) => (
  <Paper
    // 可點的統計卡是「卡片」不是按鈕（照原 KPI Card 的語意，不掛 role="button"）；點了直達清單。
    elevation={1} {...rootProps} data-testid={testId} onClick={onClick}
    sx={{
      borderRadius: `${jvTokens.radiusCard}px`, px: 2, py: 1.5, minWidth: 0, height: '100%',
      cursor: onClick ? 'pointer' : 'default', '&:hover': onClick ? { borderColor: jvTokens.primary } : undefined,
    }}
  >
    <Typography sx={{ fontSize: 12.5, color: jvTokens.caption, fontWeight: 600, overflowWrap: 'anywhere' }}>{label}</Typography>
    <Typography
      data-testid={valueTestId ?? (testId ? `${testId}-value` : undefined)}
      sx={{ fontSize: 24, fontWeight: 700, lineHeight: 1.3, mt: 0.25, fontVariantNumeric: 'tabular-nums', overflowWrap: 'anywhere',
        color: tone && tone !== 'muted' && tone !== 'primary' ? TONE[tone].fg : jvTokens.text }}
    >
      {value}
    </Typography>
    {hint && <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: 0.25, overflowWrap: 'anywhere' }}>{hint}</Typography>}
  </Paper>
);

/** 統計小卡格線：桌機自動排（每張 ≥ 200px），手機兩欄。 */
export const StatGrid: React.FC<{ children: React.ReactNode; testId?: string; min?: number }> = ({ children, testId, min = 200 }) => (
  <Box data-testid={testId} sx={{ display: 'grid', gap: 1.5, mb: 2, minWidth: 0,
    gridTemplateColumns: { xs: 'repeat(2, minmax(0, 1fr))', md: `repeat(auto-fill, minmax(${min}px, 1fr))` } }}>
    {children}
  </Box>
);

/* ───────────────────────── DetailHero ───────────────────────── */

/** 詳情頁英雄卡：返回鈕＋名稱＋狀態膠囊＋一行摘要＋右上動作（窄螢幕動作整排換到下一行，按鈕本身不換行）。 */
export const DetailHero: React.FC<{
  title: React.ReactNode; leading?: React.ReactNode; pills?: React.ReactNode; summary?: React.ReactNode;
  actions?: React.ReactNode; children?: React.ReactNode; testId?: string; titleTestId?: string;
}> = ({ title, leading, pills, summary, actions, children, testId = 'detail-hero', titleTestId }) => (
  <Paper elevation={1} data-testid={testId} sx={{ borderRadius: `${jvTokens.radiusCard}px`, px: { xs: 2, md: 2.5 }, py: 2, mt: '20px', mb: 2, minWidth: 0 }}>
    <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: 2, rowGap: 1.25, minWidth: 0 }}>
      <Stack direction="row" alignItems="flex-start" gap={1} sx={{ minWidth: 0, flex: '1 1 260px' }}>
        {leading && <Box sx={{ flexShrink: 0, mt: '-2px' }}>{leading}</Box>}
        <Box sx={{ minWidth: 0 }}>
          <Stack direction="row" alignItems="center" gap={1} sx={{ flexWrap: 'wrap', rowGap: 0.5, minWidth: 0 }}>
            <Typography variant="h5" component="h1" data-testid={titleTestId} sx={{ fontSize: { xs: 19, md: 22 }, lineHeight: 1.3, overflowWrap: 'anywhere' }}>{title}</Typography>
            {pills}
          </Stack>
          {summary && <Box sx={{ mt: 0.5, color: 'text.secondary', typography: 'body2', overflowWrap: 'anywhere' }} data-testid={`${testId}-summary`}>{summary}</Box>}
        </Box>
      </Stack>
      {actions && <Stack direction="row" gap={1} alignItems="center" sx={{ flexWrap: 'wrap', rowGap: 1, justifyContent: 'flex-end' }} data-testid={`${testId}-actions`}>{actions}</Stack>}
    </Box>
    {children && <Box sx={{ mt: 1.5, minWidth: 0 }}>{children}</Box>}
  </Paper>
);

/* ───────────────────────── DetailTabs ───────────────────────── */

/** 詳情頁籤列（白卡、可橫捲、不換行）。搭配 `DetailTabPanel`：CSS 切換、內容全部保持掛載，零資訊遺漏。 */
export function DetailTabs<K extends string>({ tabs, value, onChange, prefix }: {
  tabs: Array<{ key: K; label: React.ReactNode }>; value: K; onChange: (k: K) => void; prefix: string;
}) {
  return (
    <Paper elevation={1} sx={{ borderRadius: `${jvTokens.radiusCard}px`, mb: 2, overflow: 'hidden', minWidth: 0 }}>
      {/* 窄螢幕頁籤放不下時出現左右箭頭（看得出還有頁籤，不是被截斷） */}
      <Tabs value={value} onChange={(_, v) => onChange(v)} variant="scrollable" scrollButtons="auto" allowScrollButtonsMobile data-testid={`${prefix}-tabs`}
        sx={{ minHeight: 44, px: { xs: 0, md: 1 }, '& .MuiTab-root': { minHeight: 44, whiteSpace: 'nowrap' }, '& .MuiTabs-scrollButtons': { width: 28 }, '& .MuiTabs-scrollButtons.Mui-disabled': { opacity: 0.3 } }}>
        {tabs.map((t) => (
          <Tab key={t.key} value={t.key} label={t.label} id={`${prefix}-tab-${t.key}`} aria-controls={`${prefix}-panel-${t.key}`} data-testid={`${prefix}-tab-${t.key}`} />
        ))}
      </Tabs>
    </Paper>
  );
}

export const DetailTabPanel: React.FC<{ tabKey: string; current: string; prefix: string; children: React.ReactNode }> = ({ tabKey, current, prefix, children }) => (
  <Box role="tabpanel" id={`${prefix}-panel-${tabKey}`} aria-labelledby={`${prefix}-tab-${tabKey}`} data-testid={`${prefix}-panel-${tabKey}`}
    hidden={tabKey !== current} sx={{ display: tabKey === current ? 'block' : 'none', minWidth: 0 }}>
    {children}
  </Box>
);

/* ───────────────────────── StatusPill ───────────────────────── */

const OK_STATES = /^(done|approved|completed|complete|archived|paid|submitted|active|ready|ok|duplicate|read|confirmed|passed|operating|success|succeeded|signed)$/i;
const WAIT_STATES = /^(pending|waiting|queued|running|pendingReview|pendingMatch|pendingContract|claimed|in_progress|inprogress|processing|copying|retry|draft|extracted|recognizing|submitting|awaiting_manual_submit|construction|scheduled|upcoming|unknown)$/i;
const TODO_STATES = /^(failed|rejected|needs_attention|error|aborted|abort_pending|overdue|abnormal|needs_metadata|archived_conflict|submission_unknown|unmatched|expired|returned|unpaid)$/i;
const MUTED_STATES = /^(cancelled|canceled|closed|superseded|discarded|inactive|disabled|terminated|split|supporting|notApplicable|off)$/i;

/** 後端狀態鍵 → 膠囊色調（猜不到就 muted）；文字一律由呼叫端給。 */
export const toneOf = (state?: string | null): PillTone => {
  const s = String(state ?? '');
  if (OK_STATES.test(s)) return 'ok';
  if (TODO_STATES.test(s)) return 'todo';
  if (WAIT_STATES.test(s)) return 'wait';
  if (MUTED_STATES.test(s)) return 'muted';
  return 'muted';
};

/** 任意狀態標章：圓點＋文字，色調依狀態鍵（`toneOf`）或指定。 */
export const StatusPill: React.FC<{ state?: string | null; label: React.ReactNode; tone?: PillTone; testId?: string; title?: string }> = ({ state, label, tone, testId, title }) => (
  <ReadinessPill tone={tone ?? toneOf(state)} label={label} state={state ?? undefined} testId={testId} title={title} />
);

/** 代號標章（R-A、E-B、RP-1…）：等寬小方膠囊，滑過看名稱。 */
export const CodeChip: React.FC<{ code: string; name?: string; hint?: string; testId?: string }> = ({ code, name, hint, testId }) => (
  <Box component="span" data-testid={testId} data-code={code} title={hint ? `${code} ${hint}` : name ? `${code} ${name}` : code}
    sx={{ display: 'inline-flex', alignItems: 'center', height: 22, px: 0.75, borderRadius: '6px', border: `1px solid ${jvTokens.track}`,
      bgcolor: jvTokens.hoverBg, color: jvTokens.primaryDark, fontSize: 12, fontWeight: 700, whiteSpace: 'nowrap', flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}>
    {code}{name ? <Box component="span" sx={{ fontWeight: 500, ml: 0.5, color: jvTokens.textSecondary }}>{name}</Box> : null}
  </Box>
);

/* ───────────────────────── FilterPills ───────────────────────── */

/** 單行篩選膠囊：桌機一排，窄螢幕橫向捲動（不換行、不擠壓）。 */
export function FilterPills<K extends string>({ value, options, onChange, testId, rootProps }: {
  value: K;
  /** 第 2 批：`attrs` 掛在該顆膠囊上（例如 `data-count`）；`warn` 有待處理時字色轉燒橘 */
  options: Array<{ key: K; label: React.ReactNode; count?: number; testId?: string; attrs?: Record<string, string | number>; warn?: boolean }>;
  onChange: (k: K) => void; testId?: string;
  /** 第 2 批：掛在群組外框上的屬性（例如 `data-active`） */
  rootProps?: Record<string, string | number | undefined>;
}) {
  return (
    <Box
      role="group" {...rootProps} data-testid={testId}
      sx={{ display: 'flex', gap: 0.75, overflowX: 'auto', minWidth: 0, maxWidth: '100%', pb: 0.25, scrollbarWidth: 'thin' }}
    >
      {options.map((o) => {
        const on = o.key === value;
        return (
          <Box
            key={o.key} component="button" type="button" onClick={() => onChange(o.key)} {...o.attrs} data-testid={o.testId} aria-pressed={on}
            sx={{
              all: 'unset', boxSizing: 'border-box', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 0.5,
              height: 30, px: 1.5, borderRadius: 999, whiteSpace: 'nowrap', flexShrink: 0, fontSize: 13, fontWeight: on ? 700 : 500,
              color: on ? '#fff' : o.warn ? jvTokens.warn : jvTokens.textSecondary, bgcolor: on ? jvTokens.primary : '#fff',
              border: `1px solid ${on ? jvTokens.primary : jvTokens.cardBorder}`,
              '&:hover': { borderColor: jvTokens.primary },
              '&:focus-visible': { outline: `2px solid ${jvTokens.primaryLight}`, outlineOffset: 1 },
            }}
          >
            {o.label}
            {o.count !== undefined && (
              <Box component="span" sx={{ fontVariantNumeric: 'tabular-nums', opacity: on ? 0.85 : 0.65 }}>{o.count}</Box>
            )}
          </Box>
        );
      })}
    </Box>
  );
}
