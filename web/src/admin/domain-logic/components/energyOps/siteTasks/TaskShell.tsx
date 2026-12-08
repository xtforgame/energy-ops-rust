import * as React from 'react';
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, Divider, Drawer, IconButton, Stack, Typography, useMediaQuery, useTheme } from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import { FieldList, FormDisclosure, type TierRow } from '../FieldTierViews';

/**
 * 卡 20261209-0450：從列表一格打開的「單一任務」外框。桌面右側抽屜、手機全螢幕。
 * 版面固定：這一步的目的 → 已帶入（唯讀）→ 必要輸入 → 調整其他欄位（按需展開）→ 存完會怎樣。
 * 各段之間只用標題與間距分開，不各自加框；沒有內容的段落不畫。
 */
export interface TaskButton { label: string; onClick: () => void; variant?: 'contained' | 'outlined' | 'text'; disabled?: boolean; testId?: string }

export const TaskShell: React.FC<{
  open: boolean; onClose: () => void; title: string; site?: string; purpose: React.ReactNode;
  known?: TierRow[]; knownNote?: React.ReactNode; required?: React.ReactNode; more?: React.ReactNode; moreSummary?: string;
  after?: React.ReactNode; error?: string | null; buttons: TaskButton[]; testId?: string;
}> = ({ open, onClose, title, site, purpose, known, knownNote, required, more, moreSummary, after, error, buttons, testId = 'site-task' }) => {
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down('sm'));
  const body = (
    <Stack gap={2.25} data-testid={testId} sx={{ pt: 0.5 }}>
      <Typography variant="body2" color="text.secondary" data-testid="task-purpose">{purpose}</Typography>
      {!!known?.length && (
        <Box component="section" aria-label="已帶入" data-testid="task-known">
          <Typography component="h3" fontWeight={700} sx={{ fontSize: 15, mb: 0.75 }}>已帶入，不必再選</Typography>
          <FieldList rows={known} />
          {knownNote && <Typography variant="body2" sx={{ mt: 0.75 }}>{knownNote}</Typography>}
        </Box>
      )}
      {required && (
        <Box component="section" aria-label="這一步要填" data-testid="task-required">
          <Typography component="h3" fontWeight={700} sx={{ fontSize: 15, mb: 1 }}>這一步要填</Typography>
          <Stack gap={2}>{required}</Stack>
        </Box>
      )}
      {more && <FormDisclosure title="調整其他欄位" summary={moreSummary} testId="task-more">{more}</FormDisclosure>}
      {after && <Typography variant="body2" data-testid="task-after"><b>存完後：</b>{after}</Typography>}
      {error && <Alert severity="error" data-testid="task-error">{error}</Alert>}
    </Stack>
  );
  const actions = (
    <>
      {buttons.map((b) => (
        <Button key={b.label} variant={b.variant ?? 'contained'} onClick={b.onClick} disabled={b.disabled} data-testid={b.testId}>{b.label}</Button>
      ))}
      <Button onClick={onClose} data-testid="task-cancel">取消</Button>
    </>
  );
  const header = (
    <Stack direction="row" alignItems="flex-start" justifyContent="space-between" gap={1} sx={{ px: 3, pt: 2, pb: 1 }}>
      <Box>
        <Typography variant="h6" component="h2" data-testid="task-title">{title}</Typography>
        {site && <Typography variant="body2" color="text.secondary">{site}</Typography>}
      </Box>
      <IconButton aria-label="關閉" onClick={onClose}><CloseIcon /></IconButton>
    </Stack>
  );
  if (phone) {
    return (
      <Dialog open={open} onClose={onClose} fullScreen data-testid={`${testId}-dialog`}>
        {header}
        <DialogContent>{body}</DialogContent>
        <DialogActions sx={{ flexWrap: 'wrap', gap: 1 }}>{actions}</DialogActions>
      </Dialog>
    );
  }
  return (
    <Drawer anchor="right" open={open} onClose={onClose} PaperProps={{ sx: { width: 600, maxWidth: '100vw' } }} data-testid={`${testId}-drawer`}>
      {header}
      <Box sx={{ px: 3, pb: 2, overflowY: 'auto', flex: 1 }}>{body}</Box>
      <Divider />
      <Stack direction="row" justifyContent="flex-end" gap={1} sx={{ px: 3, py: 1.5, flexWrap: 'wrap' }}>{actions}</Stack>
    </Drawer>
  );
};

/** 已帶入的一列。 */
export const known = (key: string, label: string, value: string | null | undefined, wide = false): TierRow => ({
  key, label, value: value ?? null, state: value ? 'filled' : 'notProvided', wide,
});

export function apiMessage(e: any, fallback: string): string {
  const code = e?.response?.data?.code ?? e?.response?.data?.error?.code;
  if (e?.response?.status === 403) return '沒有權限：這一步要有主檔維護權限（目前是系統管理員）。';
  if (e?.response?.status === 409) return '資料已被別人更新或效期重疊，請關閉後重新開啟再試；這次沒有覆蓋既有資料。';
  return code ? `${fallback}（${code}）` : fallback;
}
