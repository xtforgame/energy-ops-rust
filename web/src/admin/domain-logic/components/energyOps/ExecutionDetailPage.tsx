import * as React from 'react';
import {
  Box, Typography, Table, TableHead, TableBody, TableRow, TableCell,
  Stack, Chip, IconButton, Button, Alert,
} from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import RefreshIcon from '@mui/icons-material/Refresh';
import { energyHttp, energyBase } from '@/api/energy';
import { useNotify, useTranslate } from 'react-admin';
import { useParams, useNavigate } from 'react-router-dom';
import { useSelection } from '@/platform/selection/store';
import { apiErrorCode } from '../../../dataProvider/apiError';
import {
  EnergyPageFrame, EmptyRow, Money, WaitingDays, jvTokens,
} from './shared';
import FlowGraph, { type ExecutionGraph } from './FlowGraph';
import { subjectRoute, stationRoute } from './routes';
import { CardTable, DetailHero, SectionCard, StatusPill } from './uiKit';

/**
 * **P12 詳情：一筆流程單自己的家**（`FRONTEND.md §1.4`）。
 *
 * ### 這一頁是補上一個**缺件**，而那個缺件造成了一次真正的混用
 *
 * 前一版的 P12 **只有清單、沒有詳情**。於是「點一列要去哪」沒有答案，
 * 我就讓後端替每一列算一個 `subject.route`，整列點下去跳到**電費單校對台**。
 * 那有兩個錯，而且第二個很嚴重：
 *
 * 1. 後端**不該知道前端路由**（改個路由名要回頭改後端）。
 * 2. 它讓 P12 的每一列變成**電費單的捷徑** ——
 * 而保證金那類（沒有 bill）當時被導去**地主頁**，跟那筆流程根本沒關係。
 * 那不是「連結」，那是**把 P12 併進 P2**（`§1.4.5` 明文禁止：
 * 資源之間**用連結相通，不是合併**）。
 *
 * 使用者的原話：「**搞清楚每個資源不准任何混用**。」
 *
 * ### 這一頁回答什麼
 *
 * 「**這一筆流程單**現在在哪一關、等多久、走過哪些關卡、輪到誰。」
 *
 * 它是**引擎層**的頁：不印電號／發電度數（那是電費單的欄位，在 P2）。
 * 對象只以**一個具名連結**呈現 —— 「它的對象」，不是整頁變成單據頁。
 */

interface TaskRow {
  id: number; seq: number; nodeKey: string; nodeName: string | null;
  nodeType: string; state: string; outcome: string | null; reason: string | null;
  assigneeName: string | null; createdAt: string | null; completedAt: string | null;
}
interface ExecutionDetail {
  id: number;
  /** 對外單號（純顯示，路由走 id）。 */
  displayId: string;
  status: string;
  currentNodeKey: string | null;
  subjectType: string;
  subjectId: string;
  businessDate: string | null;
  workflowKey: string | null;
  workflowName: string | null;
  definitionId: number | null;
  version: number | null;
  nodeName: string | null;
  waitingDays: number | null;
  startedAt: string | null;
  startedByName: string | null;
  subject: {
    kind: string;
    billId?: number | null;
    installmentId?: number | null;
    contractNo?: string | null;
    seq?: number | null;
    stationId?: number | null;
    stationName?: string | null;
    landownerId?: number | null;
    landownerName?: string | null;
    amount?: string | null;
    periodStart?: string | null;
    periodEnd?: string | null;
    dueDate?: string | null;
  } | null;
  tasks: TaskRow[];
}

const ExecutionDetailPage: React.FC = () => {
  const { id } = useParams();
  const notify = useNotify();
  const translate = useTranslate();
  const navigate = useNavigate();
  const orgId = useSelection()?.organizationId;

  const [loading, setLoading] = React.useState(false);
  const [denied, setDenied] = React.useState(false);
  const [data, setData] = React.useState<ExecutionDetail | null>(null);
  const [graph, setGraph] = React.useState<ExecutionGraph | null>(null);

  const base = energyBase(orgId);

  const load = React.useCallback(async () => {
    if (!orgId || !id) { setData(null); return; }
    setLoading(true); setDenied(false);
    try {
      const { data: d } = await energyHttp.get(`${base}/executions/${id}`);
      setData(d);
    } catch (e: any) {
      if (e?.response?.status === 403) setDenied(true);
      else notify(apiErrorCode(e) || e?.message || 'load failed', { type: 'error' });
    } finally { setLoading(false); }
    try {
      const { data: g } = await energyHttp.get(`${base}/executions/${id}/graph`);
      setGraph(g);
    } catch { setGraph(null); }
  }, [orgId, id, base, notify]);

  React.useEffect(() => { load(); }, [load]);

  /**
   * 「它的對象」—— `§1.4.5` 那條連結（**前端自己決定去哪**，
   * 不是後端塞一個 route 字串過來）。
   * 多型：電費單 → P3 校對台；保證金**沒有校對台** → 去地主頁的合約區。
   */
  const subjectLink = (): { label: string; to: string } | null => {
    const s = data?.subject;
    const to = subjectRoute(s);
    if (!s || !to) return null;
    return {
      label: s.billId != null ? '查看原始單據、申請表單與審核操作' : translate('energy.executions.openContract'),
      to,
    };
  };
  const link = subjectLink();

  const field = (labelKey: string, value: React.ReactNode) => (
    <Box sx={{ minWidth: 0 }}>
      <Typography variant="caption" color="text.secondary" display="block">
        {translate(labelKey)}
      </Typography>
      <Typography variant="body2" component="div" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{value}</Typography>
    </Box>
  );

  // 卡 20261216-0757（第 2 批）：英雄卡（單號＋流程名＋狀態＋五個關鍵欄）→「下一步」分區卡 → 流程圖 → 關卡紀錄（手機卡片列）。
  return (
    <EnergyPageFrame orgId={orgId} denied={denied} loading={loading}>
      <DetailHero
        testId="exec-detail-hero"
        leading={<IconButton onClick={() => navigate('/energyExecutionConsole')} aria-label="返回流程單"><ArrowBackIcon /></IconButton>}
        titleTestId="exec-detail-title"
        title={<>
          {/* 單號放在最前面 —— 使用者要對外講的就是這個。 */}
          <Typography
            component="span" variant="h5"
            data-testid="exec-detail-display-id"
            sx={{ fontVariantNumeric: 'tabular-nums', mr: 1, fontSize: 'inherit' }}
          >
            {data?.displayId || ''}
          </Typography>
          {data?.workflowName || translate('energy.executions.title')}
          {data?.version != null && (
            <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 0.5 }}>
              {`v${data.version}`}
            </Typography>
          )}
        </>}
        pills={data?.status && data.status !== 'abortPending'
          ? <StatusPill state={data.status} label={({ running: '進行中', completed: '已完成', aborted: '已中斷', cancelled: '已取消' } as Record<string, string>)[data.status] ?? data.status} testId="exec-detail-status" />
          : undefined}
        actions={<IconButton onClick={load} disabled={loading} aria-label="重新整理"><RefreshIcon /></IconButton>}
      >
        <Box
          data-testid="exec-detail-head"
          sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: 'repeat(2, minmax(0, 1fr))', md: 'repeat(5, minmax(0, 1fr))' }, pt: 1.5, borderTop: `1px solid ${jvTokens.cardBorder}` }}
        >
          {field('energy.executions.node', (
            <Stack direction="row" gap={0.5} alignItems="center" flexWrap="wrap">
              {/* 印名稱不印 key。 */}
              <span>{data?.nodeName || data?.currentNodeKey || '—'}</span>
              {data?.status === 'abortPending' && (
                <Chip
                  size="small" variant="outlined"
                  data-testid="exec-detail-abort-pending"
                  label={translate('energy.executions.abortPending')}
                  sx={{ color: jvTokens.warn, borderColor: jvTokens.warn }}
                />
              )}
            </Stack>
          ))}
          {field('energy.executions.waitingDays', <WaitingDays days={data?.waitingDays} />)}
          {field(data?.subject?.billId != null ? '流程參考金額（非應付款額）' : 'energy.executions.amount', <Money value={data?.subject?.amount} />)}
          {field('energy.executions.startedBy', (
            <>
              {data?.startedByName || '—'}
              <Typography variant="caption" color="text.secondary" sx={{ ml: 0.5 }}>
                {data?.startedAt ? String(data.startedAt).slice(0, 10) : ''}
              </Typography>
            </>
          ))}
          {field('energy.executions.businessDate', data?.businessDate
            ? String(data.businessDate).slice(0, 10) : '—')}
        </Box>
      </DetailHero>

      <SectionCard title="下一步" testId="exec-detail-next" sx={{ mb: 2 }}>
        {data?.subject?.billId != null && <Alert severity="info" sx={{ mb: 1.5 }}>
          這裡顯示流程進度。請開啟下方單據，核對原檔、電費申請表單及租金預覽，再依畫面提示認領或審核。可操作的項目依你的權限及目前關卡顯示；平台審核不代表已送出 EasyFlow。
        </Alert>}
        {/* 兩條具名連結 —— `§1.4.5`：資源之間**用連結相通，不是合併**。 */}
        <Stack direction="row" gap={1} flexWrap="wrap" sx={{ rowGap: 1 }}>
          {link && (
            <Button
              size="medium" variant="contained"
              data-testid="exec-open-subject"
              onClick={() => navigate(link.to)}
            >
              {link.label}
            </Button>
          )}
          {/* 「它跑的是哪一版流程」→ P9 定義頁。 */}
          <Button
            variant="outlined"
            data-testid="exec-open-definition"
            onClick={() => navigate('/energyWorkflowConsole')}
          >
            {translate('energy.executions.openDefinition')}
          </Button>
          {data?.subject?.stationId != null && (
            <Button
              variant="outlined"
              data-testid="exec-open-station"
              onClick={() => navigate(stationRoute(data.subject!.stationId!))}
            >
              {translate('energy.executions.openStation')}
            </Button>
          )}
        </Stack>
      </SectionCard>

      {/* 流程圖：這一筆現在走到哪（唯讀，動作在別的地方）。 */}
      {graph && (
        <SectionCard sx={{ mb: 2 }} flush testId="exec-detail-graph">
          <Box component="details">
            <Box component="summary" sx={{ px: 2.5, py: 1.5, cursor: 'pointer', fontWeight: 700, fontSize: 15 }}>查看流程圖</Box>
            <Box sx={{ px: 2.5, pb: 2 }}>
              <Typography variant="subtitle2" color="text.secondary" gutterBottom>
                {translate('energy.executions.graph')}
              </Typography>
              <FlowGraph graph={graph} height={340} />
            </Box>
          </Box>
        </SectionCard>
      )}

      {/* 關卡歷程 —— 「走過哪些關、誰處理的、為什麼退回」。 */}
      <SectionCard title={translate('energy.executions.timeline')} flush testId="exec-detail-timeline">
          <CardTable card={false} minWidth={760} labels={['#', translate('energy.executions.node'), translate('energy.executions.taskState'), translate('energy.executions.assignee'), translate('energy.executions.outcome'), translate('energy.myTasks.reason'), translate('energy.executions.completedAt')]}>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>#</TableCell>
                  <TableCell>{translate('energy.executions.node')}</TableCell>
                  <TableCell>{translate('energy.executions.taskState')}</TableCell>
                  <TableCell>{translate('energy.executions.assignee')}</TableCell>
                  <TableCell>{translate('energy.executions.outcome')}</TableCell>
                  <TableCell>{translate('energy.myTasks.reason')}</TableCell>
                  <TableCell>{translate('energy.executions.completedAt')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {(data?.tasks ?? []).length ? (data?.tasks ?? []).map((t) => (
                  <TableRow key={t.id} data-testid="exec-task-row" data-state={t.state}>
                    <TableCell>{t.seq}</TableCell>
                    <TableCell>{t.nodeName || t.nodeKey}</TableCell>
                    <TableCell>
                      <StatusPill state={t.state} label={translate(`energy.executions.state.${t.state}`, { _: t.state })} />
                    </TableCell>
                    <TableCell>{t.assigneeName || '—'}</TableCell>
                    <TableCell>{t.outcome ? translate(`energy.executions.outcomeValue.${t.outcome}`, { _: t.outcome }) : '—'}</TableCell>
                    {/* 退回理由要看得見 —— 那是最常被問的一格。 */}
                    <TableCell>{t.reason || '—'}</TableCell>
                    <TableCell>{t.completedAt ? new Date(t.completedAt).toLocaleString('zh-TW', { hour12: false }) : '—'}</TableCell>
                  </TableRow>
                )) : <EmptyRow colSpan={7} loading={loading} />}
              </TableBody>
            </Table>
          </CardTable>
      </SectionCard>
    </EnergyPageFrame>
  );
};

export default ExecutionDetailPage;
