import { FormDisclosure } from './FieldTierViews';
import * as React from 'react';
import {
  Box, Card, CardContent, Typography, Table, TableHead, TableBody, TableRow, TableCell,
  Stack, Tooltip, IconButton, TextField, Button, Dialog, DialogTitle, DialogContent, DialogActions,
  MenuItem, Select, InputLabel, FormControl, FormControlLabel, Switch, useMediaQuery, useTheme, Menu, InputAdornment,
} from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import RefreshIcon from '@mui/icons-material/Refresh';
import AddIcon from '@mui/icons-material/Add';
import UploadFileIcon from '@mui/icons-material/UploadFile';
import { energyHttp, energyBase } from '@/api/energy';
import { METER_DUPLICATE, METER_HELPER, meterError } from './meterEntry';
import { useNotify, useTranslate } from 'react-admin';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useSelection } from '@/platform/selection/store';
import { apiErrorCode } from '../../../dataProvider/apiError';
import {
  EnergyPageFrame, EmptyRow, StatusChip, jvTokens,
} from './shared';
import { billListRoute, stationRoute } from './routes';
import CoreTableImportDialog from './CoreTableImportDialog';
import { SiteTaskPanel } from './siteTasks/SiteTaskPanel';
import {
  FILTER_LABEL, LaneSummaryLine, matchFilter, myActions, useSiteReadiness,
  type SiteAction, type SiteFilter, type SiteReadiness,
} from './SiteLanes';
import { SiteMobileRow, SiteTableRow } from './SiteRow';
import { rentRuleTaskRoute, rememberListScroll, restoreListScroll } from './rentRule/routes';
import { FilterPills, OutlinedFields, PageHeader } from './uiKit';

interface StationRow {
  id: number; name: string; status: string; projectCode: string | null; siteType: string | null;
  spvPayeeId: number | null; serviceDistrict: string | null; capacityKw: string | null; gridDate: string | null;
  serialNo: number | null; shortName: string | null; region: string | null; category: string | null;
  address: string | null;
  meterCount: number; enabled: boolean; landownerId: number | null; landownerName?: string | null;
  projectCodeMissing: string[];
}

const SITE_TYPES = ['fishery', 'water', 'rooftop', 'ground', 'other'];

interface FormState {
  id?: number;
  name: string; customerNumber: string; landownerId: string;
  shortName: string; region: string; category: string; siteType: string; spvPayeeId: string;
  serviceDistrict: string; capacityKw: string; gridDate: string; serialNo: string; enabled: boolean;
  address: string;
}

const emptyForm: FormState = {
  name: '', customerNumber: '', landownerId: '', shortName: '', region: '', category: '', siteType: '',
  spvPayeeId: '', serviceDistrict: '', capacityKw: '', gridDate: '', serialNo: '', enabled: true, address: '',
};

/**
 * 卡 20261118-0427-a S1：案場清單（資源 `energyStationConsole` 的 `list`）。
 * 欄位照卡上「使用者怎麼看」：專案編號、型別、SPV、區處、容量、併網日、電號數、啟用。
 */
const StationsPage: React.FC = () => {
  const notify = useNotify();
  const translate = useTranslate();
  const navigate = useNavigate();
  const orgId = useSelection()?.organizationId;
  const base = energyBase(orgId);

  const [loading, setLoading] = React.useState(false);
  const [denied, setDenied] = React.useState(false);
  const [rows, setRows] = React.useState<StationRow[]>([]);
  // 篩選與型別寫在網址（#/energyStationConsole?filter=mine&type=water）：從任務頁返回時照原樣還原。
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const setParam = (k: string, v: string) => setParams((p) => { const n = new URLSearchParams(p); if (v && v !== 'all') n.set(k, v); else n.delete(k); return n; }, { replace: true });
  const siteTypeFilter = params.get('type') ?? '';
  const setSiteTypeFilter = (v: string) => setParam('type', v);
  const [landowners, setLandowners] = React.useState<Array<{ id: number; name: string; partyType: string; code?: string | null }>>([]);
  const [open, setOpen] = React.useState(false);
  const [form, setForm] = React.useState<FormState>(emptyForm);
  const [saving, setSaving] = React.useState(false);
  const [importOpen, setImportOpen] = React.useState(false);
  const [importFile, setImportFile] = React.useState<File | null>(null);
  const [importResult, setImportResult] = React.useState<{
    dryRun: boolean; created: { stations: number; meters: number; payees: number }; updated: { stations: number };
    skipped: number; errors: Array<{ row: number; column: string; code: string; message: string }>;
  } | null>(null);
  const [importing, setImporting] = React.useState(false);
  const [coreTableImportOpen, setCoreTableImportOpen] = React.useState(false);
  const readiness = useSiteReadiness(base, !!orgId);
  const laneOf = (id: number) => readiness.data?.items.find((x) => x.stationId === id);
  const perms = { canManage: !!readiness.data?.canManage, canAct: !!readiness.data?.canAct };
  const theme = useTheme();
  const wide = useMediaQuery(theme.breakpoints.up('md'));
  const filter = ((params.get('filter') as SiteFilter) in FILTER_LABEL ? params.get('filter') : 'all') as SiteFilter;
  const setFilter = (v: SiteFilter) => setParam('filter', v);
  const [importMenu, setImportMenu] = React.useState<HTMLElement | null>(null);
  const [task, setTask] = React.useState<{ item: SiteReadiness; action: SiteAction } | null>(null);
  const [newSiteOpen, setNewSiteOpen] = React.useState(false);
  // 卡 20261216-0630：關鍵字（案場名稱或專案編號）也寫在網址（?q=），從詳情返回照原樣。
  const q = (params.get('q') ?? '').trim().toLowerCase();
  const matchQ = (it: SiteReadiness) => !q || it.name.toLowerCase().includes(q) || (it.projectCode ?? '').toLowerCase().includes(q);
  // 列表順序照 station-list（含型別篩選）；每列的狀態取 station-readiness。
  const allItems = rows.map((r) => laneOf(r.id)).filter((it): it is SiteReadiness => !!it && matchQ(it));
  const shownItems = allItems.filter((it) => matchFilter(it, filter, perms));
  /**
   * 建檔任務開 5 步 Wizard 並直達該步（卡 20261216-0630）。
   * 「設定／續作租金」照舊導到租金規則交辦任務頁（審查第 1 次：那一頁有稅額處理、租約備件與附件、分階段擋關，不能被較簡的表單取代）。
   */
  const openTask = (item: SiteReadiness, action: SiteAction) => {
    if (action.task === 'pendingMatch') { navigate(billListRoute({ tab: 'pendingMatch' })); return; }
    if (action.task === 'rentRule') {
      rememberListScroll(location.pathname + location.search);
      navigate(rentRuleTaskRoute(item.stationId, location.pathname + location.search));
      return;
    }
    setTask({ item, action });
  };
  const load = React.useCallback(async () => {
    if (!orgId) { setRows([]); setDenied(false); return; }
    setLoading(true); setDenied(false);
    try {
      const { data } = await energyHttp.get(`${base}/station-list`, {
        params: siteTypeFilter ? { siteType: siteTypeFilter } : {},
      });
      setRows(Array.isArray(data) ? data : []);
    } catch (e: any) {
      if (e?.response?.status === 403) setDenied(true);
      else notify(apiErrorCode(e) || e?.message || 'load failed', { type: 'error' });
    } finally {
      setLoading(false);
    }
  }, [orgId, base, siteTypeFilter, notify]);

  const loadLandowners = React.useCallback(async () => {
    if (!orgId) return;
    try {
      const { data } = await energyHttp.get(`${base}/landowners`);
      setLandowners(Array.isArray(data) ? data : []);
    } catch { /* 下拉抓不到就留空，不擋主畫面 */ }
  }, [orgId, base]);

  React.useEffect(() => { load(); }, [load]);
  React.useEffect(() => { loadLandowners(); }, [loadLandowners]);
  // 從任務頁回來：列表與兩條線都載到之後，捲回離開時的位置。
  React.useEffect(() => { if (rows.length && readiness.data) restoreListScroll(location.pathname + location.search); }, [rows.length, readiness.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const subsidiaries = landowners.filter((l) => l.partyType === 'subsidiary');

  // 專案編號＝併網年＋型別碼＋SPV 代號＋序號（後端 `project_code_missing`）；收起時也要看得到值與缺項。
  const formSpv = landowners.find((l) => String(l.id) === form.spvPayeeId);
  const projectCodeParts = [
    { label: translate('energy.stations.gridDate'), value: form.gridDate },
    { label: translate('energy.stations.siteType'), value: form.siteType ? translate(`energy.siteType.${form.siteType}`) : '' },
    {
      label: translate('energy.stations.spv'),
      // 下拉還沒載到也要認得出已存的值。
      value: formSpv ? `${formSpv.name}${formSpv.code ? `（${formSpv.code}）` : ''}` : (form.spvPayeeId ? `#${form.spvPayeeId}` : ''),
    },
    { label: translate('energy.stations.serialNo'), value: form.serialNo ? `${translate('energy.stations.serialNo')} ${form.serialNo}` : '序號自動產生' },
  ];
  const projectCodeMissingInForm = [
    ...projectCodeParts.filter((p) => !p.value).map((p) => p.label),
    ...(formSpv && !formSpv.code ? [`${translate('energy.stations.spv')}代號`] : []),
  ];

  const openEdit = (r: StationRow) => {
    // 編輯是整包送上來（後端：缺的欄位視同清空）——**一定要把現有值全部帶回表單**，
    // 不然使用者只改一個欄位，其他欄位（尤其序號，專案編號靠它）會被靜默清掉。
    setForm({
      id: r.id, name: r.name, customerNumber: '', landownerId: r.landownerId != null ? String(r.landownerId) : '',
      shortName: r.shortName ?? '', region: r.region ?? '', category: r.category ?? '', siteType: r.siteType ?? '',
      spvPayeeId: r.spvPayeeId ? String(r.spvPayeeId) : '', serviceDistrict: r.serviceDistrict ?? '',
      capacityKw: r.capacityKw ?? '', gridDate: r.gridDate ?? '', serialNo: r.serialNo != null ? String(r.serialNo) : '',
      enabled: r.enabled, address: r.address ?? '',
    });
    setOpen(true);
  };

  const save = async () => {
    if (!orgId) return;
    const invalidMeter = form.id ? null : meterError(form.customerNumber);
    if (invalidMeter) { notify(invalidMeter, { type: 'error' }); return; }
    setSaving(true);
    try {
      const body: Record<string, unknown> = {
        name: form.name, landownerId: Number(form.landownerId) || undefined,
        shortName: form.shortName || undefined, region: form.region || undefined, category: form.category || undefined,
        siteType: form.siteType || undefined, spvPayeeId: form.spvPayeeId ? Number(form.spvPayeeId) : undefined,
        serviceDistrict: form.serviceDistrict || undefined, capacityKw: form.capacityKw || undefined,
        gridDate: form.gridDate || undefined, serialNo: form.serialNo ? Number(form.serialNo) : undefined,
        enabled: form.enabled, address: form.address || undefined,
      };
      if (form.id) {
        await energyHttp.patch(`${base}/stations/${form.id}`, body);
      } else {
        await energyHttp.post(`${base}/stations`, { ...body, customerNumber: form.customerNumber.trim() });
      }
      notify('ra.notification.updated', { type: 'info', messageArgs: { smart_count: 1 } });
      closeEdit();
      load(); readiness.reload();
    } catch (e: any) {
      notify(({station_meter_duplicate: METER_DUPLICATE, station_meter_required: METER_HELPER} as Record<string,string>)[apiErrorCode(e) || ''] || apiErrorCode(e) || e?.message || 'save failed', { type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  // 案場內頁「編輯案場資料」連到 ?edit=<id>：列表載到後開原本的編輯對話框；關掉時回到來的頁面。
  const editParam = params.get('edit');
  React.useEffect(() => {
    if (!editParam || !rows.length) return;
    const r = rows.find((x) => String(x.id) === editParam);
    if (r) openEdit(r);
  }, [editParam, rows]); // eslint-disable-line react-hooks/exhaustive-deps
  const closeEdit = () => { setOpen(false); if (editParam) navigate(-1); };

  const openImport = () => { setImportFile(null); setImportResult(null); setImportOpen(true); };

  const runImport = async (dryRun: boolean) => {
    if (!orgId || !importFile) return;
    setImporting(true);
    try {
      const data = new FormData();
      data.append('file', importFile, importFile.name);
      data.append('dryRun', dryRun ? '1' : '0');
      const { data: result } = await energyHttp.post(`${base}/imports/stations`, data);
      setImportResult(result);
      if (!dryRun && (!result.errors || result.errors.length === 0)) {
        // 匯入可能新建子公司／台電區處受款對象：案場清單要顯示「持有子公司」欄，
        // landowners 這份下拉快取也要跟著重撈，不然案場有 spvPayeeId 但名字對不到（顯示「—」）。
        load();
        loadLandowners();
      }
    } catch (e: any) {
      notify(apiErrorCode(e) || e?.message || 'import failed', { type: 'error' });
    } finally {
      setImporting(false);
    }
  };

  const downloadErrorsCsv = () => {
    if (!importResult?.errors?.length) return;
    const esc = (s: string) => `"${String(s ?? '').replace(/"/g, '""')}"`;
    const lines = [
      [translate('energy.stations.importErrorRow'), translate('energy.stations.importErrorColumn'), translate('energy.stations.importErrorMessage')].map(esc).join(','),
      ...importResult.errors.map((e) => [e.row, e.column, e.message].map(esc).join(',')),
    ];
    const csv = `﻿${lines.join('\r\n')}`;
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'import-errors.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <EnergyPageFrame orgId={orgId} denied={denied} loading={loading}>
      <PageHeader
        testId="station-page-header"
        title={translate('energy.stations.listTitle')}
        subtitle={readiness.data ? <LaneSummaryLine summary={readiness.data.summary} /> : '每個案場分開看電費線與租金線；建檔進度 N/5 與下一步一眼可見。'}
        actions={<OutlinedFields>
          <FormControl size="small" fullWidth={false} sx={{ width: 140 }} data-testid="station-sitetype-filter">
            <InputLabel id="station-sitetype-filter-label">{translate('energy.stations.siteType')}</InputLabel>
            <Select labelId="station-sitetype-filter-label"
              label={translate('energy.stations.siteType')}
              value={siteTypeFilter}
              onChange={(e) => setSiteTypeFilter(e.target.value)}
            >
              <MenuItem value="">{translate('energy.common.all')}</MenuItem>
              {SITE_TYPES.map((t) => (
                <MenuItem key={t} value={t}>{translate(`energy.siteType.${t}`)}</MenuItem>
              ))}
            </Select>
          </FormControl>
          <Tooltip title={translate('ra.action.refresh')}>
            <IconButton onClick={() => { load(); readiness.reload(); }} disabled={loading} aria-label="刷新" data-testid="station-refresh"><RefreshIcon /></IconButton>
          </Tooltip>
          {perms.canManage && (
            <>
              <Button variant="outlined" startIcon={<UploadFileIcon />} onClick={(e) => setImportMenu(e.currentTarget)} data-testid="station-import-menu"
                aria-haspopup="menu" aria-expanded={!!importMenu}>
                匯入
              </Button>
              <Menu anchorEl={importMenu} open={!!importMenu} onClose={() => setImportMenu(null)}>
                <MenuItem onClick={() => { setImportMenu(null); openImport(); }} data-testid="station-import-open">{translate('energy.stations.importExcel')}</MenuItem>
                <MenuItem onClick={() => { setImportMenu(null); setCoreTableImportOpen(true); }} data-testid="core-table-import-open">{translate('energy.coreTableImport.title')}</MenuItem>
              </Menu>
              <Button variant="contained" startIcon={<AddIcon />} onClick={() => setNewSiteOpen(true)} data-testid="station-new">
                新增案場
              </Button>
            </>
          )}
        </OutlinedFields>}
      />

      <Card>
        <CardContent sx={{ p: { xs: 1.5, md: 2.5 } }}>
          {readiness.data && (
            <OutlinedFields><Typography variant="body2" sx={{mb:1}}>電費與租金分別檢查，以下為建檔進度。待補主檔仍可收單，請依當期申請內容核對。篩選數量可能重疊。</Typography><Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1.5, mb: 1.5, minWidth: 0 }}>
              <TextField fullWidth={false}
                size="small" placeholder="搜尋案場名稱或專案編號" value={params.get('q') ?? ''} onChange={(e) => setParam('q', e.target.value)}
                sx={{ width: { xs: '100%', sm: 260 }, flexShrink: 0 }}
                inputProps={{ 'data-testid': 'station-search', 'aria-label': '搜尋案場' }}
                InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
              />
              <Box sx={{ minWidth: 0, flex: '1 1 320px' }}>
                <FilterPills<SiteFilter>
                  testId="site-filter" value={filter} onChange={setFilter}
                  options={(Object.keys(FILTER_LABEL) as SiteFilter[]).map((k) => ({
                    key: k, label: FILTER_LABEL[k], testId: `site-filter-${k}`,
                    count: k !== 'all' ? allItems.filter((it) => matchFilter(it, k, perms)).length : allItems.length,
                  }))}
                />
              </Box>
            </Box></OutlinedFields>
          )}
          {!perms.canManage && readiness.data && (
            <Typography variant="body2" color="text.secondary" mb={1} data-testid="site-no-manage-note">
              建檔、匯入與補主檔要有主檔維護權限（目前是系統管理員）；你在這裡可以看每個案場輪到誰{perms.canAct ? '，以及處理待指認的電費單' : ''}。
            </Typography>
          )}
          {wide ? (
            <Table size="small" data-testid="station-list-table" sx={{ tableLayout: 'fixed' }}>
              <TableHead>
                <TableRow sx={{ height: 44 }}>
                  <TableCell sx={{ width: '34%' }}>案場名稱</TableCell>
                  <TableCell sx={{ width: '24%' }}>建檔進度／電費線</TableCell>
                  <TableCell sx={{ width: '20%' }}>租金線</TableCell>
                  <TableCell>下一步</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {shownItems.length ? shownItems.map((it) => (
                  <SiteTableRow key={it.stationId} item={it} actions={myActions(it, perms)} onAction={(a) => openTask(it, a)} />
                )) : <EmptyRow colSpan={4} loading={loading || !readiness.data} />}
              </TableBody>
            </Table>
          ) : (
            <Box component="ul" data-testid="station-list-cards" sx={{ m: 0, p: 0 }}>
              {shownItems.length ? shownItems.map((it) => (
                <SiteMobileRow key={it.stationId} item={it} actions={myActions(it, perms)} onAction={(a) => openTask(it, a)} />
              )) : <Typography component="li" variant="body2" color="text.secondary" sx={{ listStyle: 'none' }}>{loading || !readiness.data ? '載入中…' : '沒有資料'}</Typography>}
            </Box>
          )}
        </CardContent>
      </Card>

      <Dialog open={open} onClose={closeEdit} fullWidth maxWidth="sm" data-testid="station-form-dialog">
        <DialogTitle>{form.id ? translate('ra.action.edit') : translate('energy.stations.newStation')}</DialogTitle>
        <DialogContent>
          <Stack gap={2} mt={1}>
            <Typography variant="body2" color="text.secondary">標 * 為必填；其餘可先留空，之後再補。</Typography>
            <TextField label={translate('energy.stations.name')} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} data-testid="station-form-name" required />
            {!form.id && (<>
              <TextField required
                label={`${translate('energy.bills.customerNumber')}（或自訂唯一代號）`} value={form.customerNumber}
                onChange={(e) => setForm({ ...form, customerNumber: e.target.value })} data-testid="station-form-customer-number"
                placeholder="例：NO-METER-01"
                helperText={METER_HELPER}
              />
            </>)}
            <FormControlLabel
              data-testid="station-form-enabled"
              control={(
                <Switch
                  checked={form.enabled}
                  onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
                />
              )}
              label={translate('energy.stations.enabled')}
            />

            <FormDisclosure
              title="專案編號依據"
              testId="station-form-projectcode-section"
              summary={(
                <>
                  {projectCodeParts.filter((p) => p.value).map((p) => p.value).join('・') || '未填'}
                  {projectCodeMissingInForm.length > 0 && (
                    <Typography component="span" variant="body2" sx={{ color: jvTokens.warn, ml: 1 }}>
                      產生專案編號還缺：{projectCodeMissingInForm.join('、')}
                    </Typography>
                  )}
                </>
              )}
            >
              <Typography variant="body2" color="text.secondary">專案編號由併網日、型別、持有子公司代號、序號組成；四項齊全才會產生。</Typography>
              <TextField
                label={translate('energy.stations.gridDate')} type="date" value={form.gridDate}
                onChange={(e) => setForm({ ...form, gridDate: e.target.value })} InputLabelProps={{ shrink: true }} data-testid="station-form-griddate"
              />
              <FormControl fullWidth data-testid="station-form-sitetype">
                <InputLabel id="station-form-sitetype-label">{translate('energy.stations.siteType')}</InputLabel>
                <Select labelId="station-form-sitetype-label"
                  label={translate('energy.stations.siteType')}
                  value={form.siteType}
                  onChange={(e) => setForm({ ...form, siteType: e.target.value })}
                >
                  <MenuItem value="">—</MenuItem>
                  {SITE_TYPES.map((t) => <MenuItem key={t} value={t}>{translate(`energy.siteType.${t}`)}</MenuItem>)}
                </Select>
              </FormControl>
              <FormControl fullWidth data-testid="station-form-spv">
                <InputLabel id="station-form-spv-label">{translate('energy.stations.spv')}</InputLabel>
                <Select labelId="station-form-spv-label"
                  label={translate('energy.stations.spv')}
                  value={form.spvPayeeId}
                  onChange={(e) => setForm({ ...form, spvPayeeId: e.target.value })}
                >
                  <MenuItem value="">—</MenuItem>
                  {subsidiaries.map((l) => (
                    <MenuItem key={l.id} value={String(l.id)}>{l.name}{l.code ? `（${l.code}）` : ''}</MenuItem>
                  ))}
                </Select>
              </FormControl>
              <TextField helperText="新增時留空可依持有公司自動配號" label={translate('energy.stations.serialNo')} value={form.serialNo} onChange={(e) => setForm({ ...form, serialNo: e.target.value })} data-testid="station-form-serialno" />
            </FormDisclosure>

            <FormDisclosure
              title="地主、地點與容量"
              testId="station-form-more-section"
              summary={[
                landowners.find((l) => String(l.id) === form.landownerId)?.name ?? (form.landownerId && `#${form.landownerId}`),
                form.region, form.serviceDistrict,
                form.capacityKw && `${form.capacityKw} kW`,
                form.address,
              ].filter(Boolean).join('・') || '未填'}
            >
              <FormControl fullWidth data-testid="station-form-landowner">
                <InputLabel id="station-form-landowner-label">{translate('energy.landowners.name')}</InputLabel>
                <Select labelId="station-form-landowner-label"
                  label={translate('energy.landowners.name')}
                  value={form.landownerId}
                  onChange={(e) => setForm({ ...form, landownerId: e.target.value })}
                >
                  <MenuItem value="">—</MenuItem>
                  {landowners.map((l) => <MenuItem key={l.id} value={String(l.id)}>{l.name}</MenuItem>)}
                </Select>
              </FormControl>
              <TextField label={translate('energy.stations.region')} value={form.region} onChange={(e) => setForm({ ...form, region: e.target.value })} data-testid="station-form-region" />
              <TextField label={translate('energy.stations.serviceDistrict')} value={form.serviceDistrict} onChange={(e) => setForm({ ...form, serviceDistrict: e.target.value })} data-testid="station-form-district" />
              <TextField label={translate('energy.stations.capacityKw')} value={form.capacityKw} onChange={(e) => setForm({ ...form, capacityKw: e.target.value })} data-testid="station-form-capacity" />
              <TextField label={translate('energy.stations.address')} value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
            </FormDisclosure>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={closeEdit}>{translate('ra.action.cancel')}</Button>
          <Button variant="contained" onClick={save} disabled={saving || !form.name} data-testid="station-form-save">
            {translate('ra.action.save')}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={importOpen} onClose={() => setImportOpen(false)} fullWidth maxWidth="sm" data-testid="station-import-dialog">
        <DialogTitle>{translate('energy.stations.importTitle')}</DialogTitle>
        <DialogContent>
          <Stack gap={2} mt={1}>
            <Button variant="outlined" component="label" data-testid="station-import-choose">
              {importFile ? importFile.name : translate('energy.stations.chooseFile')}
              <input
                type="file"
                hidden
                accept=".xlsx"
                onChange={(e) => { setImportFile(e.target.files?.[0] ?? null); setImportResult(null); }}
              />
            </Button>
            {importResult && (
              <Stack gap={1}>
                {importResult.errors.length === 0 ? (
                  <Typography variant="body2" data-testid="station-import-summary">
                    {translate('energy.stations.importResultCreated', { stations: importResult.created.stations, meters: importResult.created.meters })}
                    {importResult.updated.stations ? ` · ${translate('energy.stations.importResultUpdated', { stations: importResult.updated.stations })}` : ''}
                    {importResult.skipped ? ` · ${translate('energy.stations.importResultSkipped', { count: importResult.skipped })}` : ''}
                  </Typography>
                ) : (
                  <>
                    <Typography variant="subtitle2" color="error" data-testid="station-import-error-title">
                      {translate('energy.stations.importErrorsTitle')}（{importResult.errors.length}）
                    </Typography>
                    <Table size="small" data-testid="station-import-error-table">
                      <TableHead>
                        <TableRow>
                          <TableCell>{translate('energy.stations.importErrorRow')}</TableCell>
                          <TableCell>{translate('energy.stations.importErrorColumn')}</TableCell>
                          <TableCell>{translate('energy.stations.importErrorMessage')}</TableCell>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {importResult.errors.map((e, idx) => (
                          <TableRow key={idx} data-testid="station-import-error-row">
                            <TableCell>{e.row}</TableCell>
                            <TableCell>{e.column}</TableCell>
                            <TableCell>{e.message}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                    <Button size="small" onClick={downloadErrorsCsv} data-testid="station-import-download-csv">
                      {translate('energy.stations.downloadErrorsCsv')}
                    </Button>
                  </>
                )}
              </Stack>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setImportOpen(false)}>{translate('ra.action.cancel')}</Button>
          <Button onClick={() => runImport(true)} disabled={!importFile || importing} data-testid="station-import-check">
            {translate('energy.stations.checkFile')}
          </Button>
          <Button
            variant="contained"
            onClick={() => runImport(false)}
            disabled={!importFile || importing || !importResult || importResult.errors.length > 0}
            data-testid="station-import-do"
          >
            {translate('energy.stations.doImport')}
          </Button>
        </DialogActions>
      </Dialog>

      {(task || newSiteOpen) && (
        <SiteTaskPanel
          base={base} task={task} newSite={newSiteOpen} subsidiaries={subsidiaries}
          onClose={() => { setTask(null); setNewSiteOpen(false); }}
          onChanged={() => { load(); readiness.reload(); loadLandowners(); }}
        />
      )}

      <CoreTableImportDialog
        open={coreTableImportOpen}
        onClose={() => setCoreTableImportOpen(false)}
        base={base}
        onDone={() => { load(); loadLandowners(); }}
      />
    </EnergyPageFrame>
  );
};

export default StationsPage;
