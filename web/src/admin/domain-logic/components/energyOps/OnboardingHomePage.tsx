import * as React from 'react';
import { Box, Button, Card, CardContent, Stack, Tab, Tabs, Typography } from '@mui/material';
import { useLocation, useNavigate } from 'react-router-dom';
import { rentRuleTaskRoute } from './rentRule/routes';
import { energyBase } from '@/api/energy';
import { useSelection } from '@/platform/selection/store';
import { EnergyPageFrame, jvTokens, useCanViewEnergy } from './shared';
import {
  LaneChip, OWNER_LABEL, myActions, useSiteReadiness, type Lane, type SiteAction, type SiteReadiness,
} from './SiteLanes';
import { billListRoute, stationRoute } from './routes';
import { SiteTaskPanel } from './siteTasks/SiteTaskPanel';

/**
 * 卡 20261209-0450：建檔首頁「建檔工作」。一次只給「我能處理」的事項（依實際權限），
 * 依「補完就能跑」排序；等別人、等單放在另外兩個頁籤，寫清楚在等誰。資料與列表同一份（station-readiness）。
 */
const RANK: Record<string, number> = { onboarding: 1, contract: 2, landowner: 2, rentRule: 3, allocation: 4, easyflow: 5, billCode: 6, pendingMatch: 7 };
const rankOf = (it: SiteReadiness, a: SiteAction) => {
  // 固定租金（R-A）建完規則就「可排期」，最先做。
  if (a.task === 'rentRule' && it.context?.contract?.rentCalcCode === 'R-A') return 0;
  return a.lane === 'onboarding' ? RANK.onboarding : RANK[a.task] ?? 9;
};
const PAGE = 40;

const OnboardingHomePage: React.FC = () => {
  const orgId = useSelection()?.organizationId;
  const base = energyBase(orgId);
  const navigate = useNavigate();
  const location = useLocation();
  // 驗收 2：讀資料要檢視權；只有主檔維護權的人在這裡看到說明，不打會 403 的 API。
  const canView = useCanViewEnergy();
  const { data, error, reload } = useSiteReadiness(base, !!orgId && canView === true);
  const [tab, setTab] = React.useState<'mine' | 'waitOthers' | 'waitBill'>('mine');
  const [shown, setShown] = React.useState(PAGE);
  const [task, setTask] = React.useState<{ item: SiteReadiness; action: SiteAction } | null>(null);
  const perms = { canManage: !!data?.canManage, canAct: !!data?.canAct };
  const items = data?.items ?? [];

  const mine = items
    .flatMap((it) => myActions(it, perms).filter((a) => a.task !== 'pendingMatch').map((a) => ({ it, a })))
    .sort((x, y) => rankOf(x.it, x.a) - rankOf(y.it, y.a) || x.it.name.localeCompare(y.it.name, 'zh-Hant'));
  const waiting = (state: Lane['state']) => items.flatMap((it) => (['bill', 'rent'] as const)
    .filter((k) => it[k].state === state).map((k) => ({ it, kind: k, lane: it[k] })));
  const others = waiting('waitOthers');
  const bills = waiting('waitBill');
  const firstBill = items.filter((it) => it.bill.state === 'waitBill').length;
  // 抬頭依「案場數」計（同一案場電費有兩件事也只算一個案場）；頁籤上是事項數。
  const count = (k: 'bill' | 'rent') => new Set(mine.filter((m) => (m.a.lane === 'onboarding' ? 'rent' : m.a.lane) === k).map((m) => m.it.stationId)).size;
  const sites = (rows: Array<{ it: SiteReadiness }>) => new Set(rows.map((r) => r.it.stationId)).size;

  const open = (it: SiteReadiness, a: SiteAction) => {
    if (a.task === 'pendingMatch') navigate(billListRoute({ tab: 'pendingMatch' }));
    // 卡 20261209-1202：設定租金走交辦任務頁（真正的頁面）；其他任務第二批再改。
    else if (a.task === 'rentRule') navigate(rentRuleTaskRoute(it.stationId, location.pathname + location.search));
    else setTask({ item: it, action: a });
  };

  if (canView === false) {
    return (
      <EnergyPageFrame orgId={orgId} denied={false} loading={false}>
        <Typography variant="h6" mb={1}>建檔工作</Typography>
        <Card data-testid="home-no-view">
          <CardContent>
            <Typography fontWeight={700} mb={1}>你的帳號有「主檔維護」權限，但還沒有「檢視能源資料」權限，所以這裡看不到案場清單與待辦。</Typography>
            <Typography variant="body2" mb={1}>建檔工作、案場、合約、受款對象這幾頁都要先能檢視資料，才能列出要補的事項。這不是資料問題，是角色設定少了一項。</Typography>
            <Typography variant="body2">請系統管理員在你的角色加上「energy:flow:view」（能源流程檢視），加好後重新整理這一頁即可。</Typography>
          </CardContent>
        </Card>
      </EnergyPageFrame>
    );
  }

  return (
    <EnergyPageFrame orgId={orgId} denied={error === 'denied'} loading={!data && !error}>
      <Typography variant="h6" mb={0.5}>建檔工作</Typography>
      {data && (
        <Typography variant="body2" mb={2} data-testid="home-counts">
          {perms.canManage
            ? <>要你補的案場：租金 <b>{count('rent')}</b> 個、電費 <b>{count('bill')}</b> 個｜等別人 {sites(others)} 個｜等單 {sites(bills)} 個</>
            : <>主檔事項要有主檔維護權限（目前是系統管理員）才能處理；這裡可以看每件在等誰。</>}
        </Typography>
      )}
      {data && !perms.canManage && perms.canAct && (
        <Card sx={{ mb: 2 }}>
          <CardContent>
            <Stack direction={{ xs: 'column', sm: 'row' }} gap={1} alignItems={{ sm: 'center' }} justifyContent="space-between">
              <Typography variant="body2">{firstBill} 個案場還沒有電號：第一張電費單到件時，在「待指認」選對案場，電號就會記上。</Typography>
              <Button variant="contained" size="small" onClick={() => navigate(billListRoute({ tab: 'pendingMatch' }))} data-testid="home-pending-match">看待指認電費單</Button>
            </Stack>
          </CardContent>
        </Card>
      )}
      <Card>
        <Tabs value={tab} onChange={(_, v) => { setTab(v); setShown(PAGE); }} variant="scrollable" sx={{ px: 1, borderBottom: 1, borderColor: 'divider' }}>
          <Tab value="mine" label={`我能處理（${mine.length} 件事）`} data-testid="home-tab-mine" />
          <Tab value="waitOthers" label={`等別人（${others.length}）`} data-testid="home-tab-others" />
          <Tab value="waitBill" label={`等單（${bills.length}）`} data-testid="home-tab-bills" />
        </Tabs>
        <CardContent>
          {tab === 'mine' && (
            mine.length === 0
              ? <Typography variant="body2" color="text.secondary" data-testid="home-mine-empty">{perms.canManage ? '目前沒有要你補的事項。' : '你目前沒有可以處理的建檔事項。'}</Typography>
              : <Box data-testid="home-mine">
                {mine.slice(0, shown).map(({ it, a }) => {
                  const lane = a.lane === 'bill' ? it.bill : it.rent;
                  return (
                    <Stack key={`${it.stationId}-${a.task}`} direction={{ xs: 'column', sm: 'row' }} gap={1} alignItems={{ sm: 'center' }}
                      sx={{ py: 1.25, borderTop: 1, borderColor: 'divider' }} data-testid="home-item" data-task={a.task}>
                      <Box sx={{ minWidth: 0, flex: 1 }}>
                        <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap">
                          <LaneChip state={a.lane === 'onboarding' ? 'todo' : lane.state} label={a.lane === 'bill' ? '電費・要補' : a.lane === 'onboarding' ? '建檔中' : '租金・要補'} />
                          <Typography component="a" href={`#${stationRoute(it.stationId)}`} fontWeight={700} sx={{ color: 'inherit' }}>{it.name}</Typography>
                          {it.projectCode && <Typography variant="caption" color="text.secondary">{it.projectCode}</Typography>}
                        </Stack>
                        <Typography variant="body2" sx={{ mt: 0.25 }}>
                          {a.lane === 'onboarding' ? it.onboarding?.text : a.lane === 'bill' ? (a.task === 'easyflow' ? it.bill.handoff?.text : it.bill.autoFlow?.text) : lane.text}
                        </Typography>
                      </Box>
                      <Button variant="contained" size="small" onClick={() => open(it, a)} data-testid={`home-action-${a.task}`} sx={{ whiteSpace: 'nowrap', alignSelf: { xs: 'flex-start', sm: 'center' } }}>{a.label}</Button>
                    </Stack>
                  );
                })}
                {mine.length > shown && <Button onClick={() => setShown((n) => n + PAGE)} data-testid="home-more">再顯示 {Math.min(PAGE, mine.length - shown)} 件</Button>}
              </Box>
          )}
          {tab !== 'mine' && (
            <Box data-testid={`home-${tab}`}>
              {(tab === 'waitOthers' ? others : bills).slice(0, shown).map(({ it, kind, lane }) => (
                <Stack key={`${it.stationId}-${kind}`} direction={{ xs: 'column', sm: 'row' }} gap={1} sx={{ py: 1.25, borderTop: 1, borderColor: 'divider' }} data-testid="home-wait-item">
                  <Box sx={{ minWidth: 0, flex: 1 }}>
                    <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap">
                      <LaneChip state={lane.state} label={`${kind === 'bill' ? '電費' : '租金'}・${lane.label}`} />
                      <Typography component="a" href={`#${stationRoute(it.stationId)}`} fontWeight={700} sx={{ color: 'inherit' }}>{it.name}</Typography>
                    </Stack>
                    <Typography variant="body2" sx={{ mt: 0.25 }}>{lane.text}</Typography>
                    {lane.flags.filter((f) => f.key === 'payeeUnverified').map((f) => <Typography key={f.key} variant="body2" sx={{ color: jvTokens.primary }}>{f.detail}</Typography>)}
                  </Box>
                  <Typography variant="body2" fontWeight={600} sx={{ whiteSpace: 'nowrap' }}>在等：{OWNER_LABEL[lane.next.owner]}</Typography>
                </Stack>
              ))}
              {(tab === 'waitOthers' ? others : bills).length > shown && <Button onClick={() => setShown((n) => n + PAGE)}>再顯示更多</Button>}
            </Box>
          )}
        </CardContent>
      </Card>
      {task && <SiteTaskPanel base={base} task={task} onClose={() => setTask(null)} onChanged={reload} />}
    </EnergyPageFrame>
  );
};

export default OnboardingHomePage;
