import * as React from 'react';
import { Box, Chip, Stack, Typography } from '@mui/material';
import { energyHttp } from '@/api/energy';
import { jvTokens } from './shared';

/**
 * 卡 20261209-0450：案場電費／租金兩條線（判定在後端 `GET {base}/station-readiness`，這裡只呈現）。
 * 每個狀態一定帶文字；顏色只是輔助（色盲、黑白列印也讀得出來）。
 */
export type LaneState = 'ready' | 'waitBill' | 'todo' | 'waitOthers' | 'notApplicable' | 'off';
export type Owner = 'builder' | 'collector' | 'asset' | 'rentReview' | 'system';
export type TaskKey = 'landowner' | 'contract' | 'billCode' | 'rentRule' | 'easyflow' | 'allocation';

export interface LaneNext { owner: Owner; task: TaskKey | null; taskLabel: string | null }
export interface LaneFlag { key: string; label: string; detail?: string }
export interface LaneItem { key: string; label: string }
export interface Lane {
  state: LaneState; label: string; text: string; next: LaneNext; flags: LaneFlag[]; missing: LaneItem[];
  /** 電費才有：收單／送審、付款交接、自動流程綁定（Q1）三段。 */
  collect?: { state: LaneState; label: string; text: string };
  handoff?: { state: LaneState; label: string; text: string; missing: LaneItem[]; notes?: string[] };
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
  const label: Record<LaneState, string> = { ready: '可跑', waitBill: '等單', todo: '要補', waitOthers: '等別人', notApplicable: '不適用', off: '已停用' };
  const line = (counts: Record<string, number>) => order.filter((s) => counts[s]).map((s) => `${label[s]} ${counts[s]}`).join('、') || '—';
  return (
    <Stack direction={{ xs: 'column', sm: 'row' }} columnGap={3} data-testid="lane-summary">
      <Typography variant="body2"><b>電費</b>：{line(summary.bill)}</Typography>
      <Typography variant="body2"><b>租金</b>：{line(summary.rent)}</Typography>
    </Stack>
  );
};
