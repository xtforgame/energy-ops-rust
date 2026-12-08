import { FormDisclosure } from './FieldTierViews';
import * as React from 'react';
import {
  Box, Card, CardContent, Typography, Table, TableHead, TableBody, TableRow, TableCell,
  Stack, Tooltip, IconButton, TextField, Button, Dialog, DialogTitle, DialogContent, DialogActions,
  MenuItem, Select, InputLabel, FormControl, Chip, FormControlLabel, Switch,
} from '@mui/material';
import RefreshIcon from '@mui/icons-material/Refresh';
import AddIcon from '@mui/icons-material/Add';
import UploadFileIcon from '@mui/icons-material/UploadFile';
import { energyHttp, energyBase } from '@/api/energy';
import { useNotify, useTranslate } from 'react-admin';
import { useNavigate } from 'react-router-dom';
import { useSelection } from '@/platform/selection/store';
import { apiErrorCode } from '../../../dataProvider/apiError';
import {
  EnergyPageFrame, EmptyRow, StatusChip, jvTokens,
} from './shared';
import { stationRoute } from './routes';
import OnboardDialog from './OnboardDialog';
import CoreTableImportDialog from './CoreTableImportDialog';
import { LaneCell, LaneSummaryLine, useSiteReadiness } from './SiteLanes';

interface StationRow {
  id: number; name: string; status: string; projectCode: string | null; siteType: string | null;
  spvPayeeId: number | null; serviceDistrict: string | null; capacityKw: string | null; gridDate: string | null;
  serialNo: number | null; shortName: string | null; region: string | null; category: string | null;
  address: string | null;
  meterCount: number; enabled: boolean; landownerId: number | null; landownerName?: string | null;
  projectCodeMissing: string[];
}

const SITE_TYPES = ['fishery', 'water', 'rooftop', 'other'];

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
  const [siteTypeFilter, setSiteTypeFilter] = React.useState('');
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
  const [onboardOpen, setOnboardOpen] = React.useState(false);
  const [coreTableImportOpen, setCoreTableImportOpen] = React.useState(false);
  const readiness = useSiteReadiness(base, !!orgId);
  const laneOf = (id: number) => readiness.data?.items.find((x) => x.stationId === id);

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
    { label: translate('energy.stations.serialNo'), value: form.serialNo && `${translate('energy.stations.serialNo')} ${form.serialNo}` },
  ];
  const projectCodeMissingInForm = [
    ...projectCodeParts.filter((p) => !p.value).map((p) => p.label),
    ...(formSpv && !formSpv.code ? [`${translate('energy.stations.spv')}代號`] : []),
  ];

  const openCreate = () => { setForm(emptyForm); setOpen(true); };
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
        await energyHttp.post(`${base}/stations`, { ...body, customerNumber: form.customerNumber });
      }
      notify('ra.notification.updated', { type: 'info', messageArgs: { smart_count: 1 } });
      setOpen(false);
      load(); readiness.reload();
    } catch (e: any) {
      notify(apiErrorCode(e) || e?.message || 'save failed', { type: 'error' });
    } finally {
      setSaving(false);
    }
  };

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
      <Stack direction="row" alignItems="center" justifyContent="space-between" mb={2} flexWrap="wrap" rowGap={1}>
        <Typography variant="h6">{translate('energy.stations.listTitle')}</Typography>
        <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap" rowGap={1} justifyContent="flex-end">
          <FormControl size="small" sx={{ minWidth: 140 }} data-testid="station-sitetype-filter">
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
            <IconButton onClick={load} disabled={loading}><RefreshIcon /></IconButton>
          </Tooltip>
          <Button variant="outlined" startIcon={<UploadFileIcon />} onClick={openImport} data-testid="station-import-open" sx={{ whiteSpace: 'nowrap' }}>
            {translate('energy.stations.importExcel')}
          </Button>
          <Button variant="outlined" startIcon={<UploadFileIcon />} onClick={() => setCoreTableImportOpen(true)} data-testid="core-table-import-open" sx={{ whiteSpace: 'nowrap' }}>
            {translate('energy.coreTableImport.title')}
          </Button>
          <Button variant="outlined" startIcon={<AddIcon />} onClick={() => setOnboardOpen(true)} data-testid="station-onboard-open" sx={{ whiteSpace: 'nowrap' }}>
            {translate('energy.stations.onboard')}
          </Button>
          <Button variant="contained" startIcon={<AddIcon />} onClick={openCreate} data-testid="station-new" sx={{ whiteSpace: 'nowrap' }}>
            {translate('energy.stations.newStation')}
          </Button>
        </Stack>
      </Stack>

      <Card>
        <CardContent>
          {readiness.data && <Box mb={1.5}><LaneSummaryLine summary={readiness.data.summary} /></Box>}
          <Table size="small" data-testid="station-list-table">
            <TableHead>
              <TableRow>
                <TableCell>{translate('energy.stations.projectCode')}</TableCell>
                <TableCell>{translate('energy.stations.name')}</TableCell>
                <TableCell>電費</TableCell>
                <TableCell>租金</TableCell>
                <TableCell>{translate('energy.stations.siteType')}</TableCell>
                <TableCell>{translate('energy.stations.spv')}</TableCell>
                <TableCell>{translate('energy.stations.region')}</TableCell>
                <TableCell>{translate('energy.stations.serviceDistrict')}</TableCell>
                <TableCell align="right">{translate('energy.stations.capacityKw')}</TableCell>
                <TableCell>{translate('energy.stations.gridDate')}</TableCell>
                <TableCell align="right">{translate('energy.stations.meterCount')}</TableCell>
                <TableCell>{translate('energy.stations.enabled')}</TableCell>
                <TableCell />
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.length ? rows.map((r) => (
                <TableRow key={r.id} hover data-testid="station-row">
                  <TableCell
                    sx={{ cursor: 'pointer' }}
                    onClick={() => navigate(stationRoute(r.id))}
                    data-testid="station-project-code"
                  >
                    {r.projectCode ?? (
                      <Tooltip title={`${translate('energy.stations.projectCodeMissing')}：${r.projectCodeMissing.join('、')}`}>
                        <Chip size="small" variant="outlined" label={translate('energy.stations.projectCodeIncomplete')} sx={{ color: jvTokens.warn, borderColor: jvTokens.warn }} />
                      </Tooltip>
                    )}
                  </TableCell>
                  <TableCell sx={{ cursor: 'pointer' }} onClick={() => navigate(stationRoute(r.id))}>
                    <Stack direction="row" gap={1} alignItems="center">
                      <Typography variant="body2" fontWeight={600}>{r.name}</Typography>
                      {r.meterCount === 0 && (
                        <Chip size="small" variant="outlined" label={translate('energy.stations.noMeter')} data-testid="station-no-meter-chip" />
                      )}
                    </Stack>
                  </TableCell>
                  <TableCell sx={{ minWidth: 200 }}>{laneOf(r.id) ? <LaneCell lane={laneOf(r.id)!.bill} testId="lane-bill" /> : '—'}</TableCell>
                  <TableCell sx={{ minWidth: 200 }}>{laneOf(r.id) ? <LaneCell lane={laneOf(r.id)!.rent} testId="lane-rent" /> : '—'}</TableCell>
                  <TableCell>{r.siteType ? translate(`energy.siteType.${r.siteType}`) : '—'}</TableCell>
                  <TableCell>{landowners.find((l) => l.id === r.spvPayeeId)?.name ?? '—'}</TableCell>
                  <TableCell>{r.region ?? '—'}</TableCell>
                  <TableCell>{r.serviceDistrict ?? '—'}</TableCell>
                  <TableCell align="right">{r.capacityKw ?? '—'}</TableCell>
                  <TableCell>{r.gridDate ?? '—'}</TableCell>
                  <TableCell align="right">{r.meterCount}</TableCell>
                  <TableCell>
                    <StatusChip i18nKey="energy.stations.enabledChip" value={r.enabled ? 'yes' : 'no'} />
                  </TableCell>
                  <TableCell>
                    <Button size="small" onClick={() => openEdit(r)} data-testid="station-edit">
                      {translate('ra.action.edit')}
                    </Button>
                  </TableCell>
                </TableRow>
              )) : <EmptyRow colSpan={12} loading={loading} />}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog open={open} onClose={() => setOpen(false)} fullWidth maxWidth="sm" data-testid="station-form-dialog">
        <DialogTitle>{form.id ? translate('ra.action.edit') : translate('energy.stations.newStation')}</DialogTitle>
        <DialogContent>
          <Stack gap={2} mt={1}>
            <Typography variant="body2" color="text.secondary">標 * 為必填；其餘可先留空，之後再補。</Typography>
            <TextField label={translate('energy.stations.name')} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} data-testid="station-form-name" required />
            {!form.id && (
              <TextField
                label={translate('energy.bills.customerNumber')} value={form.customerNumber}
                onChange={(e) => setForm({ ...form, customerNumber: e.target.value })} data-testid="station-form-customer-number"
                helperText={translate('energy.stations.noMeterHint')}
              />
            )}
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
              <TextField label={translate('energy.stations.serialNo')} value={form.serialNo} onChange={(e) => setForm({ ...form, serialNo: e.target.value })} data-testid="station-form-serialno" />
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
          <Button onClick={() => setOpen(false)}>{translate('ra.action.cancel')}</Button>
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

      <OnboardDialog
        open={onboardOpen}
        onClose={() => setOnboardOpen(false)}
        base={base}
        landowners={landowners}
        onCreated={() => { load(); loadLandowners(); }}
      />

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
