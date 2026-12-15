import * as React from 'react';
import { Alert, Box, Button, Dialog, DialogContent, Divider, Drawer, IconButton, Stack, Typography, useMediaQuery, useTheme } from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import CheckIcon from '@mui/icons-material/Check';
import { FieldList, FormDisclosure, type TierRow } from '../FieldTierViews';
import { jvTokens } from '../../../../themes/jvTheme';
import { STEP_COUNT, WIZARD_STEPS } from './wizardSteps';
import { OutlinedFields } from '../uiKit';

/**
 * 卡 20261209-0450：從列表一格打開的「單一任務」外框。
 * 版面固定：這一步的目的 → 已帶入（唯讀）→ 必要輸入 → 調整其他欄位（按需展開）→ 存完會怎樣。
 *
 * 卡 20261216-0630：外面包了 `WizardShell`（5 步直線 Wizard）時，TaskShell 不再自己開抽屜，
 * 而是把內容畫進 Wizard 的內文區，按鈕併進 Wizard 固定底列（左：先存檔離開／上一步；右：跳過此步／儲存並下一步）。
 * 沒有 Wizard 的地方（補電費代號）照舊是右側抽屜／手機全螢幕。
 */
export interface TaskButton {
  label: string; onClick: () => void; variant?: 'contained' | 'outlined' | 'text'; disabled?: boolean; testId?: string;
  /** 在 Wizard 底列顯示的文字（沒給就用 label） */
  wizardLabel?: string;
  /** false＝這顆不存資料（例如已完成步驟的「下一步」），「先存檔離開」不會按它 */
  saves?: boolean;
}

/* ───────────────────────── Wizard context ───────────────────────── */

export interface WizardCtx {
  step: number;
  /** 0-based 完成狀態（Stepper 打勾用） */
  done: boolean[];
  skipped: ReadonlySet<number>;
  canBack: boolean;
  onBack: () => void;
  /** 這一步可略過（第 2～5 步） */
  canSkip: boolean;
  skipLabel?: string;
  onSkip: () => void;
  /** 不存直接離開 */
  onExit: () => void;
  /** 「先存檔離開」：設旗標後觸發主按鈕；存完由控制器關閉 */
  requestSaveExit: () => void;
  /** 主按鈕在 Wizard 的預設字樣 */
  primaryLabel: string;
  /** 收尾畫面不需要「先存檔離開」 */
  hideExit?: boolean;
}
export const WizardContext = React.createContext<WizardCtx | null>(null);
export const useWizard = () => React.useContext(WizardContext);

/* ───────────────────────── Stepper ───────────────────────── */

export const WizardStepper: React.FC<{ step: number; done: boolean[]; skipped: ReadonlySet<number>; onJump?: (s: number) => void; compact?: boolean }> = ({ step, done, skipped, onJump, compact }) => {
  if (compact) {
    const cur = WIZARD_STEPS[step - 1];
    return (
      <Box data-testid="wizard-stepper" data-step={step} sx={{ px: 2, pb: 1.25 }}>
        <Stack direction="row" alignItems="baseline" gap={1} sx={{ mb: 0.75, minWidth: 0 }}>
          <Typography sx={{ fontSize: 12.5, fontWeight: 700, color: jvTokens.primary, whiteSpace: 'nowrap' }} data-testid="wizard-step-index">第 {step}／{STEP_COUNT} 步</Typography>
          <Typography sx={{ fontSize: 14, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{cur?.label}</Typography>
        </Stack>
        <Box sx={{ display: 'grid', gridTemplateColumns: `repeat(${STEP_COUNT}, 1fr)`, gap: '4px' }}>
          {WIZARD_STEPS.map((s, i) => (
            <Box key={s.key} data-testid={`wizard-step-${i + 1}`} data-state={i + 1 === step ? 'current' : done[i] ? 'done' : skipped.has(i + 1) ? 'skipped' : 'todo'}
              sx={{ height: 4, borderRadius: 2, bgcolor: i + 1 === step ? jvTokens.primary : done[i] ? jvTokens.ok : jvTokens.track }} />
          ))}
        </Box>
      </Box>
    );
  }
  return (
    <Box component="ol" data-testid="wizard-stepper" data-step={step}
      sx={{ display: 'flex', alignItems: 'center', listStyle: 'none', m: 0, px: 3, pb: 1.75, gap: 0.75, minWidth: 0 }}>
      {WIZARD_STEPS.map((s, i) => {
        const n = i + 1;
        const state = n === step ? 'current' : done[i] ? 'done' : skipped.has(n) ? 'skipped' : 'todo';
        const color = state === 'current' ? jvTokens.primary : state === 'done' ? jvTokens.ok : jvTokens.muted;
        return (
          <React.Fragment key={s.key}>
            {i > 0 && <Box aria-hidden sx={{ flex: '1 1 12px', minWidth: 8, height: 2, borderRadius: 1, bgcolor: done[i - 1] ? jvTokens.okBorder : jvTokens.track }} />}
            <Box component="li" sx={{ flex: '0 0 auto', minWidth: 0 }}>
              <Box component="button" type="button" disabled={!onJump} onClick={() => onJump?.(n)}
                data-testid={`wizard-step-${n}`} data-state={state} aria-current={state === 'current' ? 'step' : undefined}
                sx={{
                  all: 'unset', boxSizing: 'border-box', display: 'inline-flex', alignItems: 'center', gap: 0.75, height: 32, px: 1, borderRadius: 2,
                  cursor: onJump ? 'pointer' : 'default', whiteSpace: 'nowrap',
                  bgcolor: state === 'current' ? jvTokens.hoverBg : 'transparent',
                  '&:hover': onJump ? { bgcolor: jvTokens.hoverBg } : undefined,
                  '&:focus-visible': { outline: `2px solid ${jvTokens.primaryLight}` },
                }}>
                <Box component="span" sx={{
                  width: 22, height: 22, borderRadius: '50%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
                  fontSize: 12, fontWeight: 700, color: state === 'todo' || state === 'skipped' ? color : '#fff',
                  bgcolor: state === 'current' ? jvTokens.primary : state === 'done' ? jvTokens.ok : 'transparent',
                  border: state === 'todo' || state === 'skipped' ? `1.5px solid ${jvTokens.border}` : 'none',
                }}>
                  {state === 'done' ? <CheckIcon sx={{ fontSize: 15 }} /> : n}
                </Box>
                <Box component="span" sx={{ fontSize: 13, fontWeight: state === 'current' ? 700 : 500, color: state === 'current' ? jvTokens.text : jvTokens.caption }}>
                  {s.label}{state === 'skipped' ? '（略過）' : ''}
                </Box>
              </Box>
            </Box>
          </React.Fragment>
        );
      })}
    </Box>
  );
};

/* ───────────────────────── WizardShell ───────────────────────── */

/** 5 步直線 Wizard 外框：桌機置中 Dialog（820px），手機全螢幕。內文區捲動，底列由 TaskShell 畫（固定在底部）。 */
export const WizardShell: React.FC<{
  open: boolean; onClose: () => void; title: string; site?: string; step: number; done: boolean[]; skipped: ReadonlySet<number>;
  onJump?: (s: number) => void; children: React.ReactNode;
}> = ({ open, onClose, title, site, step, done, skipped, onJump, children }) => {
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down('sm'));
  const narrow = useMediaQuery('(max-width:860px)');
  return (
    <Dialog
      open={open} onClose={onClose} fullScreen={phone} maxWidth={false} data-testid="site-wizard"
      PaperProps={{
        'data-testid': 'site-wizard-paper',
        sx: phone ? { display: 'flex', flexDirection: 'column' } : {
          width: 820, maxWidth: 'calc(100vw - 32px)', height: 'min(820px, calc(100dvh - 48px))', display: 'flex', flexDirection: 'column', overflow: 'hidden',
        },
      } as any}
    >
      <Stack direction="row" alignItems="center" justifyContent="space-between" gap={1} sx={{ px: phone ? 2 : 3, pt: phone ? 1.5 : 2, pb: 1.25, minWidth: 0 }}>
        <Box sx={{ minWidth: 0 }}>
          <Typography component="h2" sx={{ fontSize: 17, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} data-testid="wizard-title">{title}</Typography>
          {site && <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} data-testid="wizard-site">{site}</Typography>}
        </Box>
        <IconButton aria-label="關閉" onClick={onClose} data-testid="task-cancel"><CloseIcon /></IconButton>
      </Stack>
      <WizardStepper step={step} done={done} skipped={skipped} onJump={onJump} compact={narrow} />
      <Divider />
      <Box sx={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}><OutlinedFields>{children}</OutlinedFields></Box>
    </Dialog>
  );
};

/** Wizard 固定底列：左「先存檔離開」「上一步」，右「跳過此步」＋本步按鈕（主按鈕在最右）。 */
const WizardFooter: React.FC<{ wiz: WizardCtx; buttons: TaskButton[]; extra?: React.ReactNode }> = ({ wiz, buttons, extra }) => {
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down('sm'));
  const primary = [...buttons].reverse().find((b) => (b.variant ?? 'contained') === 'contained');
  // 「先存檔離開」＝按本步最右邊一顆可按的儲存鈕（租金規則確認鈕還不能按時，就用「先存待確認」）。
  const canSaveExit = buttons.some((b) => b.saves !== false && !b.disabled);
  return (
    <Box data-testid="wizard-footer" sx={{
      borderTop: `1px solid ${jvTokens.cardBorder}`, bgcolor: '#fff', px: phone ? 1.5 : 3, py: 1.25,
      display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, flexWrap: 'wrap', rowGap: 1,
    }}>
      <Stack direction="row" gap={1} sx={{ flexWrap: 'wrap', rowGap: 1 }}>
        {!wiz.hideExit && (
          <Button variant="text" onClick={canSaveExit ? wiz.requestSaveExit : wiz.onExit} data-testid="wizard-save-exit">
            {canSaveExit ? '先存檔離開' : '稍後再做'}
          </Button>
        )}
        {wiz.canBack && <Button variant="outlined" onClick={wiz.onBack} data-testid="wizard-back">← 上一步</Button>}
      </Stack>
      <Stack direction="row" gap={1} sx={{ flexWrap: 'wrap', rowGap: 1, justifyContent: 'flex-end', ml: 'auto' }}>
        {extra}
        {wiz.canSkip && <Button variant="text" onClick={wiz.onSkip} data-testid="wizard-skip">{wiz.skipLabel ?? '跳過此步'}</Button>}
        {buttons.map((b) => (
          <Button key={b.label} variant={b.variant ?? 'contained'} onClick={b.onClick} disabled={b.disabled} data-testid={b.testId} data-wizard-task={b.saves === false ? undefined : '1'}>
            {b.wizardLabel ?? (b === primary ? wiz.primaryLabel : b.label)}
          </Button>
        ))}
      </Stack>
    </Box>
  );
};

/* ───────────────────────── TaskShell ───────────────────────── */

export const TaskShell: React.FC<{
  open: boolean; onClose: () => void; title: string; site?: string; purpose: React.ReactNode;
  known?: TierRow[]; knownNote?: React.ReactNode; required?: React.ReactNode; more?: React.ReactNode; moreSummary?: string; moreTitle?: string;
  after?: React.ReactNode; error?: string | null; buttons: TaskButton[]; testId?: string;
  /** Wizard 底列上、跳過鈕左邊的額外按鈕 */
  footerExtra?: React.ReactNode;
}> = ({ open, onClose, title, site, purpose, known, knownNote, required, more, moreSummary, moreTitle, after, error, buttons, testId = 'site-task', footerExtra }) => {
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down('sm'));
  const wiz = useWizard();
  const body = (
    <Stack gap={2.25} data-testid={testId} sx={{ pt: 0.5 }}>
      {wiz && <Typography component="h3" data-testid="task-title" sx={{ fontSize: 18, fontWeight: 700 }}>{title}</Typography>}
      <Typography variant="body2" color="text.secondary" data-testid="task-purpose" sx={{ mt: wiz ? -1.25 : 0 }}>{purpose}</Typography>
      {!!known?.length && (
        <Box component="section" aria-label="已帶入" data-testid="task-known"
          sx={wiz ? { bgcolor: jvTokens.canvas, border: `1px solid ${jvTokens.cardBorder}`, borderRadius: 2, px: 2, py: 1.5 } : undefined}>
          <Typography component="h3" fontWeight={700} sx={{ fontSize: wiz ? 13 : 15, mb: 0.75, color: wiz ? jvTokens.caption : undefined }}>已帶入，不必再選</Typography>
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
      {more && <FormDisclosure title={moreTitle ?? '調整其他欄位'} summary={moreSummary} testId="task-more">{more}</FormDisclosure>}
      {after && <Typography variant="body2" data-testid="task-after" sx={wiz ? { color: jvTokens.caption } : undefined}><b>存完後：</b>{after}</Typography>}
      {error && <Alert severity="error" data-testid="task-error">{error}</Alert>}
    </Stack>
  );

  if (wiz) {
    return (
      <>
        <Box data-testid="wizard-body" sx={{ flex: 1, minHeight: 0, overflowY: 'auto', px: phone ? 2 : 3, py: 2.25 }}>{body}</Box>
        <WizardFooter wiz={wiz} buttons={buttons} extra={footerExtra} />
      </>
    );
  }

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
      <Box sx={{ minWidth: 0 }}>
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
        <Stack direction="row" justifyContent="flex-end" sx={{ px: 2, py: 1.25, gap: 1, flexWrap: 'wrap', borderTop: `1px solid ${jvTokens.cardBorder}` }}>{actions}</Stack>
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

/** Wizard 內「這一步已完成」的摘要（回到已完成的步驟時看，不重建資料）。 */
export const StepDoneSummary: React.FC<{
  title: string; purpose: React.ReactNode; rows: TierRow[]; note?: React.ReactNode; action?: TaskButton; onNext: () => void; nextLabel?: string; testId: string;
}> = ({ title, purpose, rows, note, action, onNext, nextLabel, testId }) => (
  <TaskShell open onClose={() => undefined} title={title} purpose={purpose} known={rows} knownNote={note} testId={testId}
    buttons={[...(action ? [{ ...action, variant: 'outlined' as const, saves: false }] : []), { label: '下一步', onClick: onNext, testId: `${testId}-next`, wizardLabel: nextLabel ?? '下一步 →', saves: false }]} />
);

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
