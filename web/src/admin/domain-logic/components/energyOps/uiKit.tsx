import * as React from 'react';
import { Box, Button, Paper, Stack, ThemeProvider, Typography, createTheme, useTheme } from '@mui/material';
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
}> = ({ title, meta, actions, children, testId, flush, sx }) => (
  <Paper
    elevation={1}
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

/* ───────────────────────── FilterPills ───────────────────────── */

/** 單行篩選膠囊：桌機一排，窄螢幕橫向捲動（不換行、不擠壓）。 */
export function FilterPills<K extends string>({ value, options, onChange, testId }: {
  value: K; options: Array<{ key: K; label: React.ReactNode; count?: number; testId?: string }>; onChange: (k: K) => void; testId?: string;
}) {
  return (
    <Box
      role="group" data-testid={testId}
      sx={{ display: 'flex', gap: 0.75, overflowX: 'auto', minWidth: 0, maxWidth: '100%', pb: 0.25, scrollbarWidth: 'thin' }}
    >
      {options.map((o) => {
        const on = o.key === value;
        return (
          <Box
            key={o.key} component="button" type="button" onClick={() => onChange(o.key)} data-testid={o.testId} aria-pressed={on}
            sx={{
              all: 'unset', boxSizing: 'border-box', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 0.5,
              height: 30, px: 1.5, borderRadius: 999, whiteSpace: 'nowrap', flexShrink: 0, fontSize: 13, fontWeight: on ? 700 : 500,
              color: on ? '#fff' : jvTokens.textSecondary, bgcolor: on ? jvTokens.primary : '#fff',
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
