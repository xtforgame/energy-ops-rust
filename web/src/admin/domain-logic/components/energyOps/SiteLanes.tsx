import * as React from 'react';
import { Box, Button, Chip, Stack, Typography } from '@mui/material';
import { energyHttp } from '@/api/energy';
import { jvTokens } from './shared';

/**
 * 卡 20261209-0450：案場電費／租金兩條線（判定在後端 `GET {base}/station-readiness`，這裡只呈現）。
 * 每個狀態一定帶文字；顏色只是輔助（色盲、黑白列印也讀得出來）。
 */
export type LaneState = 'ready' | 'waitBill' | 'todo' | 'waitOthers' | 'notApplicable' | 'off';
export type Owner = 'builder' | 'collector' | 'asset' | 'rentReview' | 'system';
export type TaskKey = 'landowner' | 'contract' | 'billCode' | 'rentRule' | 'easyflow' | 'allocation' | 'pendingMatch';

export interface LaneNext { owner: Owner; task: TaskKey | null; taskLabel: string | null }
export interface LaneFlag { key: string; label: string; detail?: string }
export interface LaneItem { key: string; label: string }
export interface LaneAction { owner: Owner; task: TaskKey; label: string }
export interface Lane {
  state: LaneState; label: string; text: string; next: LaneNext; flags: LaneFlag[]; missing: LaneItem[];
  actions: LaneAction[]; hints?: string[];
  /** 電費才有：收單／送審、付款交接、自動流程綁定（Q1）三段。 */
  collect?: { state: LaneState; label: string; text: string };
  handoff?: { state: LaneState; label: string; short?: string; text: string; missing: LaneItem[]; notes?: string[] };
  autoFlow?: { text: string; missing: LaneItem[] };
}
export interface SiteReadiness {
  stationId: number; name: string; projectCode: string | null; enabled: boolean;
  bill: Lane; rent: Lane;
  onboarding: { step: number; of: number; text: string; task: TaskKey } | null;
  context?: Record<string, any>;
}
export interface ReadinessResponse {
  asOf: string; canManage: boolean; canAct: boolean;
  summary: { stations: number; bill: Record<string, number>; rent: Record<string, number> };
  items: SiteReadiness[];
}

export const LANE_COLOR: Record<LaneState, string> = {
  ready: jvTokens.ok,
  waitBill: jvTokens.gold,
  todo: jvTokens.warn,
  waitOthers: jvTokens.primary,
  notApplicable: jvTokens.muted,
  off: jvTokens.muted,
};

export const OWNER_LABEL: Record<Owner, string> = {
  builder: '建檔人員',
  collector: '收單人',
  asset: '資產管理',
  rentReview: '租金審核組',
  system: '系統排程',
};

export const LaneChip: React.FC<{ state: LaneState; label: string; testId?: string }> = ({ state, label, testId }) => (
  <Chip
    size="small"
    variant="outlined"
    label={label}
    data-testid={testId}
    data-state={state}
    sx={{ color: LANE_COLOR[state], borderColor: LANE_COLOR[state], fontWeight: 700, borderWidth: 2 }}
  />
);

export function useSiteReadiness(base: string, enabled: boolean, stationId?: number) {
  const [data, setData] = React.useState<ReadinessResponse | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const load = React.useCallback(async () => {
    if (!enabled) { setData(null); return; }
    try {
      const { data: d } = await energyHttp.get(`${base}/station-readiness`, { params: stationId ? { stationId } : {} });
      setData(d); setError(null);
    } catch (e: any) {
      setError(e?.response?.status === 403 ? 'denied' : (e?.message ?? 'load failed'));
    }
  }, [base, enabled, stationId]);
  React.useEffect(() => { void load(); }, [load]);
  return { data, error, reload: load };
}

/** 一條線的格子：狀態（文字＋顏色）＋一句說明。 */
export const LaneCell: React.FC<{ lane: Lane; testId: string }> = ({ lane, testId }) => (
  <Box data-testid={testId} data-state={lane.state} sx={{ minWidth: 0 }}>
    <LaneChip state={lane.state} label={lane.label} />
    <Typography variant="body2" sx={{ mt: 0.5 }}>{lane.text}</Typography>
  </Box>
);

export const LaneSummaryLine: React.FC<{ summary: ReadinessResponse['summary'] }> = ({ summary }) => {
  const order: LaneState[] = ['ready', 'waitBill', 'todo', 'waitOthers', 'notApplicable', 'off'];
  const label: Record<LaneState, string> = { ready: '建檔齊全', waitBill: '等待單據', todo: '待補主檔', waitOthers: '等別人', notApplicable: '不適用', off: '已停用' };
  const line = (counts: Record<string, number>) => order.filter((s) => counts[s]).map((s) => `${label[s]} ${counts[s]}`).join('、') || '—';
  return (
    <Stack direction={{ xs: 'column', sm: 'row' }} columnGap={3} data-testid="lane-summary">
      <Typography variant="body2"><b>電費</b>：{line(summary.bill)}</Typography>
      <Typography variant="body2"><b>租金</b>：{line(summary.rent)}</Typography>
    </Stack>
  );
};

/** 目前角色能做的動作：主檔維護權 → 建檔任務；流程操作權 → 收單（待指認）。沒有權限就沒有按鈕，只寫輪到誰。 */
export function canDo(action: LaneAction, perms: { canManage: boolean; canAct: boolean }) {
  return action.owner === 'builder' ? perms.canManage : action.owner === 'collector' ? perms.canAct : false;
}

export interface SiteAction extends LaneAction { lane: 'bill' | 'rent' | 'onboarding' }

/** 這個案場「我」能做的動作，依「建檔進度 → 租金 → 電費」排（租金建完規則就能跑，先做）。 */
export function myActions(item: SiteReadiness, perms: { canManage: boolean; canAct: boolean }): SiteAction[] {
  const out: SiteAction[] = [];
  const seen = new Set<string>();
  const add = (a: LaneAction, lane: SiteAction['lane']) => {
    if (!canDo(a, perms) || seen.has(a.task)) return;
    seen.add(a.task); out.push({ ...a, lane });
  };
  if (item.onboarding) add({ owner: 'builder', task: item.onboarding.task, label: item.onboarding.text.replace(/^建檔第 \d 步：/, '') }, 'onboarding');
  (item.rent.actions ?? []).forEach((a) => add(a, 'rent'));
  (item.bill.actions ?? []).forEach((a) => add(a, 'bill'));
  return out;
}

/** 「現在輪到誰」：兩條線各一句；同一人就合成一句。 */
export function turnText(item: SiteReadiness): string {
  const who = (l: Lane) => (l.state === 'ready' || l.state === 'notApplicable' || l.state === 'off' ? null : OWNER_LABEL[l.next.owner]);
  const b = who(item.bill); const r = who(item.rent);
  if (!b && !r) return '沒有人要動';
  if (b === r) return b!;
  return [b && `${b}（電費）`, r && `${r}（租金）`].filter(Boolean).join('、');
}

/** 一個案場的兩條線＋輪到誰＋我能做的動作。桌面放在表格列裡，手機成為一段。 */
export const LaneDetail: React.FC<{ lane: Lane; kind: 'bill' | 'rent'; testId: string }> = ({ lane, kind, testId }) => (
  <Box data-testid={testId} data-state={lane.state} sx={{ minWidth: 0 }}>
    <LaneChip state={lane.state} label={lane.label} />
    {kind === 'bill' && lane.collect && lane.handoff ? (
      <Box component="ul" sx={{ m: 0, mt: 0.5, pl: 2, '& li': { typography: 'body2' } }}>
        <li data-testid="lane-bill-collect"><b>收單送審</b>：{lane.collect.label}</li>
        <li data-testid="lane-bill-handoff" title={lane.handoff.text}><b>付款交接</b>：{lane.handoff.label}{lane.handoff.short ? `（${lane.handoff.short}）` : ''}</li>
        {!!lane.autoFlow?.missing.length && (
          <li data-testid="lane-bill-autoflow" style={{ color: jvTokens.caption }}>
            自動流程綁定缺{lane.autoFlow.missing.map((m) => m.label).join('、')}（現行送審不需要）
          </li>
        )}
      </Box>
    ) : (
      <Typography variant="body2" sx={{ mt: 0.5 }}>{lane.text}</Typography>
    )}
    {lane.flags.map((f) => (
      <Typography key={f.key} variant="body2" data-flag={f.key} title={f.detail} sx={{ color: f.key === 'payeeUnverified' ? jvTokens.primary : jvTokens.caption }}>
        {/* 狀態說明已經寫了旗標名稱時只補細節，不重複同一句。 */}
        {f.key === 'payeeUnverified' ? (lane.text.startsWith(f.label) ? f.detail : `${f.label}：${f.detail}`) : f.label}
      </Typography>
    ))}
  </Box>
);

export const ActionButtons: React.FC<{ actions: SiteAction[]; onAction: (a: SiteAction) => void; max?: number }> = ({ actions, onAction, max = 2 }) => (
  <Stack direction="row" gap={1} flexWrap="wrap">
    {actions.slice(0, max).map((a, i) => (
      <Button key={a.task} size="small" variant={i === 0 ? 'contained' : 'outlined'} onClick={() => onAction(a)} data-testid={`site-action-${a.task}`} sx={{ whiteSpace: 'nowrap' }}>
        {a.label}
      </Button>
    ))}
  </Stack>
);

export type SiteFilter = 'all' | 'mine' | 'todo' | 'waitOthers' | 'waitBill' | 'ready';
export const FILTER_LABEL: Record<SiteFilter, string> = { all: '全部', mine: '我能處理', todo: '待補主檔', waitOthers: '等別人', waitBill: '等待單據', ready: '建檔齊全' };
export function matchFilter(item: SiteReadiness, filter: SiteFilter, perms: { canManage: boolean; canAct: boolean }) {
  if (filter === 'all') return true;
  if (filter === 'mine') return myActions(item, perms).length > 0;
  return item.bill.state === filter || item.rent.state === filter;
}

/** 手機用的一句話（卡 20261209-0450 驗收 3）：先講結果，細節收進「展開說明」。 */
export function laneSentence(lane: Lane, kind: 'bill' | 'rent'): string {
  if (kind === 'bill') {
    if (lane.collect?.state === 'waitBill') return '等第一張電費單';
    const n = lane.handoff?.missing.length ?? 0;
    return n ? `可收單送審；交接缺 ${n} 項` : '可收單送審，交接資料齊';
  }
  if (lane.flags.some((f) => f.key === 'payeeUnverified') && lane.state === 'waitOthers') return '受款人待核實，等資產管理';
  return lane.text.replace(/。$/, '');
}

/** 手機每個案場一段：案場名 → 電費／租金各一句話 → 輪到誰與我的下一步 → 展開說明（完整缺件、受款雙方名單）。 */
export const MobileSiteRow: React.FC<{
  item: SiteReadiness; header: React.ReactNode; actions: SiteAction[]; onAction: (a: SiteAction) => void;
}> = ({ item, header, actions, onAction }) => {
  const payee = item.rent.flags.some((f) => f.key === 'payeeUnverified');
  const line = (kind: 'bill' | 'rent', lane: Lane) => (
    <Stack direction="row" gap={1} alignItems="center" data-testid={`mobile-${kind}`} data-state={lane.state} sx={{ minWidth: 0 }}>
      <Typography variant="body2" sx={{ width: 32, flexShrink: 0, color: 'text.secondary' }}>{kind === 'bill' ? '電費' : '租金'}</Typography>
      <LaneChip state={lane.state} label={lane.label} />
      <Typography variant="body2" sx={{ minWidth: 0 }}>{laneSentence(lane, kind)}</Typography>
    </Stack>
  );
  return (
    <Box>
      {header}
      <Stack gap={0.5} mt={0.75}>
        {line('bill', item.bill)}
        {line('rent', item.rent)}
        {payee && item.rent.state !== 'waitOthers' && (
          <Typography variant="body2" data-flag="payeeUnverified" sx={{ color: jvTokens.primary, pl: 5 }}>受款人待核實</Typography>
        )}
      </Stack>
      <Typography variant="body2" fontWeight={600} mt={0.75} data-testid="site-turn">輪到：{turnText(item)}</Typography>
      {actions.length > 0 && <Box mt={0.5}><ActionButtons actions={actions} onAction={onAction} /></Box>}
      <Box component="details" data-testid="mobile-details" sx={{ mt: 0.75, '& > summary': { cursor: 'pointer', color: jvTokens.primary, typography: 'body2' } }}>
        <summary>展開說明{payee ? '（含受款雙方名單）' : ''}</summary>
        <Stack gap={1} sx={{ pt: 0.75 }}>
          <Box><Typography variant="caption" color="text.secondary">電費</Typography><LaneDetail lane={item.bill} kind="bill" testId="lane-bill" /></Box>
          <Box><Typography variant="caption" color="text.secondary">租金</Typography><LaneDetail lane={item.rent} kind="rent" testId="lane-rent" /></Box>
        </Stack>
      </Box>
    </Box>
  );
};
