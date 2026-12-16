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
  EnergyPageFrame, EmptyRow, StatusChip, Money, Period, jvTokens,
} from './shared';
import { executionListRoute, executionRoute, stationRoute } from './routes';
import { CardTable, DetailHero, DetailTabPanel, DetailTabs, ReadinessPill, SectionCard } from './uiKit';

/**
 * P5 地主整合頁 —— **「一個地主的所有錢與時間」**（`FRONTEND.md §2 P5`、US-13/21）。
 *
 * **獨立路由 `#/energyLandowners/:id`，不是 drawer**（2026-08-27 拍板）：
 * drawer 適合「看一眼就關掉」的次要資訊；地主頁是**入口頁**，
 * 使用者會從這裡出發去很多地方 —— 它需要完整的一頁**與可分享的網址**。
 *
 * **「現在正在發生」是最重要的一區**：他的單卡在哪、卡幾天。
 * 舊版只有欄位、看不到任何流程 —— 那正是被點名的核心缺失。
 *
 * 資料來自**一支端點**（`/landowners/:id/overview`）——
 * 不打五支自己拼，那會有五種 loading 狀態。
 */
type LoTab = 'info' | 'stations' | 'contracts' | 'flow';

const LandownerDetailPage: React.FC = () => {
  const notify = useNotify();
  const translate = useTranslate();
  const navigate = useNavigate();
  const { id } = useParams();
  const orgId = useSelection()?.organizationId;

  const [loading, setLoading] = React.useState(false);
  const [denied, setDenied] = React.useState(false);
  const [data, setData] = React.useState<any>(null);
  // 卡 MPW84：行事曆合約事件帶 `?tab=contracts&contract=<id>` 直接落在合約頁籤並標示那一份；讀 hash（不依賴 Router context）。
  const hashQuery = React.useMemo(() => new URLSearchParams(window.location.hash.split('?')[1] ?? ''), []);
  const focusContract = Number(hashQuery.get('contract')) || null;
  const [tab, setTab] = React.useState<LoTab>(() => (['info', 'stations', 'contracts', 'flow'].includes(hashQuery.get('tab') ?? '') ? hashQuery.get('tab') as LoTab : 'info'));

  const base = energyBase(orgId);

  const load = React.useCallback(async () => {
    if (!orgId || !id) return;
    setLoading(true); setDenied(false);
    try {
      const { data: d } = await energyHttp.get(`${base}/landowners/${id}/overview`);
      setData(d);
    } catch (e: any) {
      if (e?.response?.status === 403) setDenied(true);
      else notify(apiErrorCode(e) || e?.message || 'load failed', { type: 'error' });
    } finally { setLoading(false); }
  }, [orgId, id, base, notify]);

  React.useEffect(() => { load(); }, [load]);

  const field = (labelKey: string, value: React.ReactNode) => (
    <Stack direction="row" gap={2} py={0.6} sx={{ borderBottom: `1px solid ${jvTokens.rowHairline}`, minWidth: 0 }}>
      <Typography variant="body2" color="text.secondary" sx={{ minWidth: 96, flexShrink: 0 }}>
        {translate(labelKey)}
      </Typography>
      <Typography variant="body2" component="div" sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>{value || '—'}</Typography>
    </Stack>
  );

  if (!data && !loading) {
    return (
      <EnergyPageFrame orgId={orgId} denied={denied} loading={loading}>
        <Alert severity="info">{translate('energy.landowners.notFound')}</Alert>
      </EnergyPageFrame>
    );
  }

  const nStations = data?.stations?.length ?? 0;
  const nContracts = data?.contracts?.length ?? 0;
  const nInFlight = data?.inFlight?.length ?? 0;
  const nStuck = (data?.inFlight ?? []).filter((f: any) => f.stuck).length;

  // 卡 20261216-0757（第 2 批）：英雄卡（名稱＋狀態＋類型＋統編／聯絡摘要＋進行中件數）＋4 頁籤（CSS 切換、保持掛載，原有每一塊都在某一頁籤內）。
  return (
    <EnergyPageFrame orgId={orgId} denied={denied} loading={loading}>
      <DetailHero
        testId="landowner-hero"
        leading={<IconButton onClick={() => navigate('/energyLandownerConsole')} aria-label="返回受款對象"><ArrowBackIcon /></IconButton>}
        title={data?.name}
        titleTestId="landowner-name"
        pills={<>
          <StatusChip i18nKey="energy.landownerStatus" value={data?.status} />
          {data?.partyType && <ReadinessPill tone="others" label={`${translate(`energy.partyType.${data.partyType}`)}${data?.code ? `（${data.code}）` : ''}`} testId="landowner-hero-partytype" />}
        </>}
        summary={[
          data?.taxId ? `統編 ${data.taxId}` : null,
          [data?.contactName, data?.contactPhone].filter(Boolean).join(' '),
          `案場 ${nStations}・合約 ${nContracts}`,
        ].filter(Boolean).join('　｜　')}
        actions={<>
          {/* 跨頁：看他的所有單。用路由不是 modal。
              **一定要帶 `landownerId`** —— 導到一張沒篩選的清單
              等於叫使用者自己再找一次，那個按鈕就是在騙人。 */}
          <Button
            variant="outlined"
            data-testid="landowner-all-bills"
            onClick={() => navigate(executionListRoute({ status: 'running', landownerId: id }))}
          >
            {translate('energy.landowners.allBills')}
          </Button>
          <IconButton onClick={load} disabled={loading} aria-label="重新整理"><RefreshIcon /></IconButton>
        </>}
      >
        {/* 「現在正在發生」是最重要的一區 —— 英雄卡直接說件數，點了切到那一頁籤。 */}
        <Stack direction="row" gap={1} flexWrap="wrap" alignItems="center">
          <Box component="button" type="button" onClick={() => setTab('flow')} data-testid="landowner-hero-inflight"
            sx={{ all: 'unset', cursor: 'pointer', display: 'inline-flex' }}>
            <ReadinessPill tone={nStuck ? 'todo' : nInFlight ? 'wait' : 'muted'} label={nInFlight ? `進行中 ${nInFlight} 筆${nStuck ? `（${nStuck} 筆卡太久）` : ''}` : '目前沒有進行中的單'} />
          </Box>
        </Stack>
      </DetailHero>

      <DetailTabs<LoTab> prefix="landowner" value={tab} onChange={setTab} tabs={[
        { key: 'info', label: '基本資料與帳戶' },
        { key: 'stations', label: `案場與分配（${nStations}）` },
        { key: 'contracts', label: `合約（${nContracts}）` },
        { key: 'flow', label: `進行中流程與電費單（${nInFlight}）` },
      ]} />

      <DetailTabPanel prefix="landowner" tabKey="info" current={tab}>
        <SectionCard title="基本資料與帳戶" testId="landowner-info">
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, columnGap: 4, rowGap: 0.5 }}>
            <Box>
              {field('energy.landowners.taxId', data?.taxId)}
              {field('energy.landowners.contact', [data?.contactName, data?.contactPhone, data?.contactEmail]
                .filter(Boolean).join('　'))}
            </Box>
            <Box>
              {field('energy.landowners.bank', [data?.bankName, data?.bankBranch, data?.bankAccountName]
                .filter(Boolean).join('　'))}
              {field('energy.landowners.bankAccount', data?.bankAccount)}
            </Box>
          </Box>
        </SectionCard>
      </DetailTabPanel>

      <DetailTabPanel prefix="landowner" tabKey="stations" current={tab}>
        <SectionCard flush title={`${translate('energy.landowners.tabStations')}（${nStations}）`} testId="landowner-stations">
          <CardTable card={false} labels={['', '狀態']}>
            <Table size="small">
              <TableBody>
                {(data?.stations ?? []).length ? data.stations.map((s: any) => (
                  <TableRow key={s.id} hover data-testid="landowner-station">
                    <TableCell>
                      {/* 跨頁：地主 → 案場詳情（P11）。 */}
                      <Button
                        size="small"
                        sx={{ p: 0, minWidth: 0, justifyContent: 'flex-start', whiteSpace: 'normal', textAlign: 'left' }}
                        data-testid="landowner-open-station"
                        onClick={() => navigate(stationRoute(s.id))}
                      >
                        {s.name}
                      </Button>
                      <Typography variant="caption" color="text.secondary" display="block">
                        {s.customerNumber}
                      </Typography>
                      {/* 「適用哪版流程／哪版策略」—— 舊版完全看不到。 */}
                      <Stack direction="row" gap={0.5} mt={0.5} flexWrap="wrap">
                        {/* chip **本身可點** → 案場的兩條效期軸（`FRONTEND.md §10 P5`：
                            「顯示適用的流程版本與策略，**且可點**」）。
                            只印文字＝使用者看到版本卻走不過去。 */}
                        {s.workflow && (
                          <Chip
                            size="small" variant="outlined" clickable data-testid="landowner-station-workflow"
                            label={`${s.workflow.name} v${s.workflow.version}`}
                            onClick={() => navigate(stationRoute(s.id))}
                            sx={{ color: jvTokens.primary, borderColor: jvTokens.primary }}
                          />
                        )}
                        {s.strategy && (
                          <Chip
                            size="small" variant="outlined" clickable data-testid="landowner-station-strategy"
                            label={s.strategy.name}
                            onClick={() => navigate(stationRoute(s.id))}
                            sx={{ color: jvTokens.caption, borderColor: jvTokens.border }}
                          />
                        )}
                        {/* `FRONTEND.md §2.85.1`：**未綁定不是「沒設定」，是「收不了單」**。
                            不可以只留白或印「—」—— 那看起來像資料還沒填，
                            但實際上這個案場送進來的單**會被退回**。 */}
                        {!s.workflow && (
                          <Chip
                            size="small" variant="outlined" clickable
                            data-testid="landowner-station-unbound"
                            label={translate('energy.stations.unboundShort')}
                            onClick={() => navigate(stationRoute(s.id))}
                            sx={{ color: jvTokens.warn, borderColor: jvTokens.warn, fontWeight: 600 }}
                          />
                        )}
                      </Stack>
                    </TableCell>
                    <TableCell align="right">
                      <StatusChip i18nKey="energy.stationStatus" value={s.status} />
                    </TableCell>
                  </TableRow>
                )) : <EmptyRow colSpan={2} />}
              </TableBody>
            </Table>
          </CardTable>
        </SectionCard>
      </DetailTabPanel>

      <DetailTabPanel prefix="landowner" tabKey="contracts" current={tab}>
        <SectionCard flush title={`${translate('energy.landowners.tabContracts')}（${nContracts}）`} testId="landowner-contracts">
          <CardTable card={false} labels={['', '階段']}>
            <Table size="small">
              <TableBody>
                {(data?.contracts ?? []).length ? data.contracts.map((c: any) => (
                  <TableRow
                    key={c.id} data-testid="landowner-contract" data-contract-id={c.id}
                    data-focused={focusContract === c.id ? 'true' : undefined}
                    sx={focusContract === c.id ? { outline: `2px solid ${jvTokens.primary}`, outlineOffset: '-2px', background: jvTokens.hoverBg } : undefined}
                  >
                    <TableCell>
                      <Typography variant="body2" sx={{ fontWeight: 600 }}>{c.contractNo}</Typography>
                      <Period from={c.validFrom} to={c.validTo} />
                    </TableCell>
                    <TableCell align="right">
                      <StatusChip i18nKey="energy.contractStage" value={c.stage} />
                      {c.stage === 'construction' && c.installmentTotal ? (
                        <Typography variant="caption" color="text.secondary" display="block">
                          {translate('energy.contracts.installmentProgress', {
                            paid: c.installmentPaid, total: c.installmentTotal,
                          })}
                        </Typography>
                      ) : null}
                    </TableCell>
                  </TableRow>
                )) : <EmptyRow colSpan={2} />}
              </TableBody>
            </Table>
          </CardTable>
        </SectionCard>
      </DetailTabPanel>

      <DetailTabPanel prefix="landowner" tabKey="flow" current={tab}>
        <SectionCard flush sx={{ mb: 2 }} testId="landowner-inflight-section"
          title={`${translate('energy.landowners.inFlight')}（${nInFlight}）`}
          meta={<Typography variant="caption" color="text.secondary">{translate('energy.landowners.inFlightHint')}</Typography>}>
          <CardTable card={false} labels={['', translate('energy.bills.amount'), translate('energy.myTasks.node'), translate('energy.myTasks.waiting')]}>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>{translate('energy.bills.station')}</TableCell>
                    <TableCell align="right">{translate('energy.bills.amount')}</TableCell>
                    <TableCell>{translate('energy.myTasks.node')}</TableCell>
                    <TableCell>{translate('energy.myTasks.waiting')}</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {(data?.inFlight ?? []).length ? data.inFlight.map((f: any) => (
                    <TableRow key={f.executionId} hover data-testid="landowner-inflight">
                      <TableCell>
                        {/* 這一區列的是 **execution**（「現在正在發生」）——
                            所以點下去去 **P12 流程單詳情**，不是它底下那張 bill。
                            前一版 `f.billId ? ... : undefined`：
                            保證金那類**點了沒反應**。 */}
                        <Button
                          size="small"
                          sx={{ p: 0, minWidth: 0, justifyContent: 'flex-start', whiteSpace: 'normal', textAlign: 'left' }}
                          data-testid="landowner-open-bill"
                          onClick={() => (f.executionId
                            ? navigate(executionRoute(f.executionId)) : undefined)}
                        >
                          {f.stationName ?? `#${f.executionId}`}
                        </Button>
                      </TableCell>
                      <TableCell align="right"><Money value={f.totalAmount} /></TableCell>
                      <TableCell>
                        {/* 印節點名不印 nodeKey。 */}
                        <Typography variant="body2">{f.nodeName ?? '—'}</Typography>
                      </TableCell>
                      <TableCell>
                        {/* 卡太久用**燒橘**（不是紅）。門檻由後端回。 */}
                        <Typography
                          variant="body2"
                          data-stuck={f.stuck ? '1' : '0'}
                          sx={{ color: f.stuck ? jvTokens.warn : 'text.secondary', fontWeight: f.stuck ? 700 : 400 }}
                        >
                          {translate('energy.common.days', {
                            smart_count: f.waitingDays ?? 0, days: f.waitingDays ?? 0,
                          })}
                        </Typography>
                      </TableCell>
                    </TableRow>
                  )) : <EmptyRow colSpan={4} />}
                </TableBody>
              </Table>
          </CardTable>
        </SectionCard>

        <Box sx={{ display: { xs: 'block', md: 'grid' }, gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 2 }}>
          <SectionCard flush sx={{ mb: 2 }} title={translate('energy.landowners.tabBills')} testId="landowner-recent-bills">
            <CardTable card={false} labels={['期間', '金額', '應付']}>
              <Table size="small">
                <TableBody>
                  {(data?.recentBills ?? []).length ? data.recentBills.map((b: any) => (
                    <TableRow key={b.id} hover>
                      <TableCell>
                        <Period from={b.billingPeriodStart} to={b.billingPeriodEnd} />
                      </TableCell>
                      <TableCell align="right"><Money value={b.totalAmount} /></TableCell>
                      <TableCell align="right">
                        {/* 沒算出來是 `—`，不顯示 0。 */}
                        <Money value={b.payoutAmount} />
                      </TableCell>
                    </TableRow>
                  )) : <EmptyRow colSpan={3} />}
                </TableBody>
              </Table>
            </CardTable>
          </SectionCard>

          <SectionCard flush sx={{ mb: 2 }} title={translate('energy.landowners.tabEvents')} testId="landowner-events">
            <CardTable card={false} labels={['日期', '', '狀態']}>
              <Table size="small">
                <TableBody>
                  {(data?.calendarEvents ?? []).length ? data.calendarEvents.map((ev: any) => (
                    <TableRow key={ev.id}>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{String(ev.eventDate).slice(0, 10)}</TableCell>
                      <TableCell>{ev.title}</TableCell>
                      <TableCell align="right">
                        <StatusChip i18nKey="energy.eventStatus" value={ev.status} />
                      </TableCell>
                    </TableRow>
                  )) : <EmptyRow colSpan={3} />}
                </TableBody>
              </Table>
            </CardTable>
          </SectionCard>
        </Box>
      </DetailTabPanel>
    </EnergyPageFrame>
  );
};

export default LandownerDetailPage;
