import * as React from 'react';
import { Box, Button, Card, CardContent, InputAdornment, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography, useMediaQuery, useTheme } from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import { useLocation, useNavigate } from 'react-router-dom';
import { rentRuleTaskRoute } from './rentRule/routes';
import { FilterPills, OutlinedFields, PageHeader } from './uiKit';
import { energyBase } from '@/api/energy';
import { useSelection } from '@/platform/selection/store';
import { EnergyPageFrame, useCanViewEnergy } from './shared';
import { myActions, useSiteReadiness, type Lane, type SiteAction, type SiteReadiness } from './SiteLanes';
import { SiteMobileRow, SiteTableRow } from './SiteRow';
import { billListRoute } from './routes';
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
  const [q, setQ] = React.useState('');
  // 驗收 2：讀資料要檢視權；只有主檔維護權的人在這裡看到說明，不打會 403 的 API。
  const canView = useCanViewEnergy();
  const { data, error, reload } = useSiteReadiness(base, !!orgId && canView === true);
  const [tab, setTab] = React.useState<'mine' | 'waitOthers' | 'waitBill'>('mine');
  const [shown, setShown] = React.useState(PAGE);
  const [task, setTask] = React.useState<{ item: SiteReadiness; action: SiteAction } | null>(null);
  const perms = { canManage: !!data?.canManage, canAct: !!data?.canAct };
  const kw = q.trim().toLowerCase();
  const items = (data?.items ?? []).filter((it) => !kw || it.name.toLowerCase().includes(kw) || (it.projectCode ?? '').toLowerCase().includes(kw));

  // 卡 20261209-1202：與案場列表同一種單行列（案場名稱｜電費｜租金｜下一步）。一個案場一列，
  // 「我能處理」把排序最前的那件事放在下一步（固定租金建完就可排期，最先做）。
  const theme = useTheme();
  const wide = useMediaQuery(theme.breakpoints.up('md'));
  const mineRows = items
    .map((it) => ({ it, acts: myActions(it, perms).filter((a) => a.task !== 'pendingMatch').sort((x, y) => rankOf(it, x) - rankOf(it, y)) }))
    .filter((r) => r.acts.length)
    .sort((x, y) => rankOf(x.it, x.acts[0]) - rankOf(y.it, y.acts[0]) || x.it.name.localeCompare(y.it.name, 'zh-Hant'));
  const waiting = (state: Lane['state']) => items.filter((it) => it.bill.state === state || it.rent.state === state).map((it) => ({ it, acts: [] as SiteAction[] }));
  const others = waiting('waitOthers');
  const bills = waiting('waitBill');
  const firstBill = items.filter((it) => it.bill.state === 'waitBill').length;
  const count = (k: 'bill' | 'rent') => mineRows.filter((m) => m.acts.some((a) => (a.lane === 'onboarding' ? 'rent' : a.lane) === k)).length;
  const sites = (rows: unknown[]) => rows.length;
  const rows = tab === 'mine' ? mineRows : tab === 'waitOthers' ? others : bills;

  const open = (it: SiteReadiness, a: SiteAction) => {
    if (a.task === 'pendingMatch') navigate(billListRoute({ tab: 'pendingMatch' }));
    // 卡 20261209-1202：設定租金走交辦任務頁（審查第 1 次：維持原頁面，不用較簡的表單取代）。
    else if (a.task === 'rentRule') navigate(rentRuleTaskRoute(it.stationId, location.pathname + location.search));
    // 卡 20261216-0630：其他建檔任務開 5 步 Wizard 並直達該步。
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
      <PageHeader
        testId="home-page-header"
        title="建檔工作"
        subtitle={data ? (
          <Typography variant="body2" component="span" data-testid="home-counts">
            {perms.canManage
              ? <>要你補的案場：租金 <b>{count('rent')}</b> 個、電費 <b>{count('bill')}</b> 個｜等別人 {sites(others)} 個｜等單 {sites(bills)} 個</>
              : <>主檔事項要有主檔維護權限（目前是系統管理員）才能處理；這裡可以看每件在等誰。</>}
          </Typography>
        ) : '只列你能處理的建檔事項；補完就能跑的排前面。'}
      />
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
        <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1.5, px: { xs: 1.5, md: 2.5 }, pt: 2, minWidth: 0 }}>
          <Box sx={{ minWidth: 0, flex: '1 1 300px' }}>
            <FilterPills<'mine' | 'waitOthers' | 'waitBill'>
              testId="home-tabs" value={tab} onChange={(v) => { setTab(v); setShown(PAGE); }}
              options={[
                { key: 'mine', label: '我能處理', count: mineRows.length, testId: 'home-tab-mine' },
                { key: 'waitOthers', label: '等別人', count: others.length, testId: 'home-tab-others' },
                { key: 'waitBill', label: '等單', count: bills.length, testId: 'home-tab-bills' },
              ]}
            />
          </Box>
          <OutlinedFields><TextField size="small" fullWidth={false} placeholder="搜尋案場名稱或專案編號" value={q} onChange={(e) => setQ(e.target.value)}
            sx={{ width: { xs: '100%', sm: 240 }, flexShrink: 0 }}
            inputProps={{ 'data-testid': 'home-search', 'aria-label': '搜尋案場' }}
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }} /></OutlinedFields>
        </Box>
        <CardContent sx={{ p: { xs: 1.5, md: 2.5 } }}>
          {tab === 'mine' && mineRows.length === 0 ? (
            <Typography variant="body2" color="text.secondary" data-testid="home-mine-empty">{perms.canManage ? '目前沒有要你補的事項。' : '你目前沒有可以處理的建檔事項。'}</Typography>
          ) : wide ? (
            <Table size="small" sx={{ tableLayout: 'fixed' }} data-testid={`home-${tab}`}>
              <TableHead><TableRow sx={{ height: 44 }}>
                <TableCell sx={{ width: '34%' }}>案場名稱</TableCell><TableCell sx={{ width: '24%' }}>建檔進度／電費線</TableCell><TableCell sx={{ width: '20%' }}>租金線</TableCell><TableCell>下一步</TableCell>
              </TableRow></TableHead>
              <TableBody>
                {rows.slice(0, shown).map(({ it, acts }) => <SiteTableRow key={it.stationId} item={it} actions={acts} onAction={(a) => open(it, a)} />)}
              </TableBody>
            </Table>
          ) : (
            <Box component="ul" sx={{ m: 0, p: 0 }} data-testid={`home-${tab}`}>
              {rows.slice(0, shown).map(({ it, acts }) => <SiteMobileRow key={it.stationId} item={it} actions={acts} onAction={(a) => open(it, a)} />)}
            </Box>
          )}
          {rows.length > shown && <Button onClick={() => setShown((n) => n + PAGE)} data-testid="home-more">再顯示 {Math.min(PAGE, rows.length - shown)} 個案場</Button>}
        </CardContent>
      </Card>
      {task && <SiteTaskPanel base={base} task={task} onClose={() => setTask(null)} onChanged={reload} />}
    </EnergyPageFrame>
  );
};

export default OnboardingHomePage;
