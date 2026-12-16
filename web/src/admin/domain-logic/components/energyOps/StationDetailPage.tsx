import { FormDisclosure } from './FieldTierViews';
import RentPaymentPreview from './RentPaymentPreview';
import StationRentRules from './StationRentRules';
import * as React from 'react';
import {
  Box, Card, CardContent, Typography, Table, TableHead, TableBody, TableRow, TableCell,
  Stack, Chip, IconButton, Button, Alert, TextField, Dialog, DialogTitle, DialogContent, DialogActions,
  MenuItem, Select, InputLabel, FormControl, Link, Paper, Tab, Tabs,
} from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import RefreshIcon from '@mui/icons-material/Refresh';
import AddIcon from '@mui/icons-material/Add';
import { energyHttp, energyBase } from '@/api/energy';
import { useNotify, useTranslate } from 'react-admin';
import { useParams, useNavigate } from 'react-router-dom';
import { useSelection } from '@/platform/selection/store';
import { apiErrorCode } from '../../../dataProvider/apiError';
import {
  EnergyPageFrame, EmptyRow, StatusChip, Money, Period, jvTokens, useCanManageMasters,
} from './shared';
import { billListRoute, billRoute, executionListRoute, landownerRoute, myWorkRoute, stationRoute } from './routes';
import { rentRuleManageRoute } from './rentRule/routes';
// 綁定的三個具名動作（`FRONTEND.md §2.84`）——這一頁是動作的家。
import BindingActions, { type BindingKind } from './BindingActions';
import RentCycle from './RentCycle';
import RentApplication from './RentApplication';
import EasyFlowDefaultsSection from './EasyFlowDefaultsSection';
import { ActionButtons, myActions, useSiteReadiness, type Lane, type SiteAction, type SiteReadiness, type TaskKey } from './SiteLanes';
import { LANE_TONE, ReadinessPill, SectionCard, StepProgressChip } from './uiKit';
import { WIZARD_STEPS, progressCount, resumeStep, stepsDone } from './siteTasks/wizardSteps';
import { ShortCell } from './SiteRow';
import { billShort, rentShort } from './siteStatus';
import { SiteTaskPanel } from './siteTasks/SiteTaskPanel';

/** 卡 20261118-0427-a 時區修正：`toISOString()`／`Date` 的 `.slice()` 都是 UTC，顯示給人看要轉本地時間。
 *  後端存的 UTC 不動（`occurredAt` 原樣送 PATCH／顯示其他地方），這裡只管「轉成人看的字串」這一層。 */
function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** 本地日期 `YYYY-MM-DD`（預設今天；給「結束」分配的迄日預設值用）。 */
function localDate(d: Date = new Date()): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** 本地日期時間 `YYYY-MM-DD HH:mm:ss`（給異動紀錄的時間戳顯示用）。 */
function localDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return `${localDate(d)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

/** 卡 20261118-0427-a S2：電號區（一對多，有效期重疊回 409 `meter_overlap`）。 */
export const MetersSection: React.FC<{ orgId?: number | null; stationId: number; onDone?: () => void }> = ({ orgId, stationId, onDone }) => {
  // 卡 20261209-0450：寫入要主檔維護權限；沒有的人不畫按鈕（按了只會 403）。
  const canManage = useCanManageMasters();
  const notify = useNotify();
  const translate = useTranslate();
  const base = energyBase(orgId);
  const [editing, setEditing] = React.useState<{id: number; customerNumber: string} | null>(null);
  const [number, setNumber] = React.useState('');
  const [editError, setEditError] = React.useState('');
  const [meters, setMeters] = React.useState<any[]>([]);
  const [open, setOpen] = React.useState(false);
  const [form, setForm] = React.useState({
    customerNumber: '', usage: 'wholesale', validFrom: '', note: '', taipowerContractNo: '', feedInRate: '',
  });
  const [saving, setSaving] = React.useState(false);
  /** 409 `meter_overlap`：生效日在收合區裡，要打開並標出來，不能只靠一則會消失的通知。 */
  const [overlap, setOverlap] = React.useState(false);

  const load = React.useCallback(async () => {
    if (!orgId) return;
    try {
      const { data } = await energyHttp.get(`${base}/stations/${stationId}/meters`);
      setMeters(Array.isArray(data) ? data : []);
    } catch { /* 詳情頁其他區塊照常顯示 */ }
  }, [orgId, base, stationId]);
  React.useEffect(() => { load(); }, [load]);

  const correctNumber = async () => {
    if (!editing || saving || !number.trim() || number.trim() === editing.customerNumber) return;
    setSaving(true);
    try {
      await energyHttp.patch(`${base}/meters/${editing.id}`, {
        expectedCustomerNumber: editing.customerNumber, customerNumber: number.trim(),
      });
      setEditing(null);
      notify('電號已更正，歷史單據維持原電號。', { type: 'info' });
      await load();
      onDone?.();
    } catch (e) {
      const messages: Record<string, string> = {
        meter_overlap: '這個電號已登記，使用期間重疊，請核對電號。',
        station_meter_duplicate: '這個電號已登記在其他案場，請核對電號。',
        meter_changed: '電號已由其他人修改，請取消後重新開啟編輯。',
        meter_binding_conflict: '此電號已有其他審核流程，請先核對流程設定。',
        customer_number_required: '請輸入有效電號。',
      };
      const code = apiErrorCode(e) || '';
      setEditError(messages[code] || '電號未能儲存，請重新整理後確認。');
      if (code === 'meter_changed') await load();
    } finally {
      setSaving(false);
    }
  };

  const save = async () => {
    setSaving(true);
    try {
      await energyHttp.post(`${base}/stations/${stationId}/meters`, form);
      notify('ra.notification.updated', { type: 'info', messageArgs: { smart_count: 1 } });
      setOpen(false);
      setForm({ customerNumber: '', usage: 'wholesale', validFrom: '', note: '', taipowerContractNo: '', feedInRate: '' });
      load();
      // 補電號之後有可能自動補上工作流綁定（卡 20261125-2334），讓外層重抓綁定區才看得到。
      onDone?.();
    } catch (e: any) {
      if (apiErrorCode(e) === 'meter_overlap') {
        setOverlap(true);
        notify(translate('energy.meters.overlap'), { type: 'warning' });
      } else if (apiErrorCode(e) === 'station_meter_duplicate') {
        notify('這個電號已登記在其他案場，請核對電號。', { type: 'warning' });
      } else {
        notify(apiErrorCode(e) || e?.message || 'save failed', { type: 'error' });
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card sx={{ mb: 2 }}>
      <CardContent>
        <Stack direction="row" alignItems="center" justifyContent="space-between" mb={1}>
          <Typography variant="subtitle1">{translate('energy.meters.title')}</Typography>
          {canManage && (
            <Button size="small" startIcon={<AddIcon />} onClick={() => { setOverlap(false); setOpen(true); }} data-testid="meter-add">
              {translate('energy.meters.add')}
            </Button>
          )}
        </Stack>
        <Table size="small" data-testid="meter-list">
          <TableHead>
            <TableRow>
              <TableCell>{translate('energy.bills.customerNumber')}</TableCell>
              <TableCell>{translate('energy.meters.usage')}</TableCell>
              <TableCell>{translate('energy.meters.taipowerContractNo')}</TableCell>
              <TableCell align="right">{translate('energy.meters.feedInRate')}</TableCell>
              <TableCell>{translate('energy.stations.validFrom')}</TableCell>
              <TableCell>{translate('energy.stations.validTo')}</TableCell>
              {canManage && <TableCell>操作</TableCell>}
            </TableRow>
          </TableHead>
          <TableBody>
            {meters.length ? meters.map((m) => (
              <TableRow key={m.id} data-testid="meter-row">
                <TableCell sx={{ fontVariantNumeric: 'tabular-nums' }}>
                  {m.customerNumber}
                  {!!m.numberHistory?.length && <details>
                    <summary style={{ cursor: 'pointer' }}>異動紀錄（{m.numberHistory.length}）</summary>
                    {m.numberHistory.map((h: {at: string; actor?: string; before: string; to: string}, i: number) => (
                      <Typography key={i} variant="body2">{localDateTime(h.at)} {h.actor}　{h.before} → {h.to}</Typography>
                    ))}
                  </details>}
                </TableCell>
                <TableCell>{translate(`energy.meters.usageType.${m.usage}`)}</TableCell>
                <TableCell>{m.taipowerContractNo ?? '—'}</TableCell>
                <TableCell align="right">{m.feedInRate ?? '—'}</TableCell>
                <TableCell>{m.validFrom ?? '—'}</TableCell>
                <TableCell>{m.validTo ?? translate('energy.stations.openEnded')}</TableCell>
                {canManage && <TableCell>
                  <Button size="small" onClick={() => {
                    setEditing(m); setNumber(m.customerNumber); setEditError('');
                  }}>編輯電號</Button>
                </TableCell>}
              </TableRow>
            )) : <EmptyRow colSpan={canManage ? 7 : 6} />}
          </TableBody>
        </Table>
      </CardContent>
      <Dialog open={!!editing} onClose={() => { if (!saving) setEditing(null); }} fullWidth maxWidth="xs">
        <DialogTitle>編輯電號</DialogTitle>
        <DialogContent>
          <Stack gap={2} mt={1}>
            <Typography>原電號　{editing?.customerNumber}</Typography>
            <TextField required autoFocus label="新電號" value={number} disabled={saving}
              inputProps={{ maxLength: 60 }} onChange={e => { setNumber(e.target.value); setEditError(''); }} />
            <Typography variant="body2">用於更正誤填的電號。之後收件依新電號配對，歷史單據保留原電號。如需保留兩個電號，請改用「新增電號」。</Typography>
            {editError && <Alert severity="error">{editError}</Alert>}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button disabled={saving} onClick={() => setEditing(null)}>取消</Button>
          <Button variant="contained" disabled={saving || !number.trim() || number.trim() === editing?.customerNumber} onClick={correctNumber}>儲存更正</Button>
        </DialogActions>
      </Dialog>
      <Dialog open={open} onClose={() => setOpen(false)} fullWidth maxWidth="xs" data-testid="meter-form-dialog">
        <DialogTitle>{translate('energy.meters.add')}</DialogTitle>
        <DialogContent>
          <Stack gap={2} mt={1}>
            <TextField
              label={translate('energy.bills.customerNumber')} value={form.customerNumber}
              onChange={(e) => setForm({ ...form, customerNumber: e.target.value })} data-testid="meter-form-customer-number" required
            />
            <FormControl fullWidth required data-testid="meter-form-usage">
              <InputLabel id="meter-form-usage-label">{translate('energy.meters.usage')}</InputLabel>
              <Select labelId="meter-form-usage-label"
                label={translate('energy.meters.usage')} value={form.usage}
                onChange={(e) => setForm({ ...form, usage: e.target.value })}
              >
                <MenuItem value="wholesale">{translate('energy.meters.usageType.wholesale')}</MenuItem>
                <MenuItem value="consumption">{translate('energy.meters.usageType.consumption')}</MenuItem>
              </Select>
            </FormControl>
            {overlap && <Alert severity="warning" data-testid="meter-form-overlap">{translate('energy.meters.overlap')}</Alert>}
            <FormDisclosure
              title="台電契約、費率與生效日"
              forceOpen={overlap}
              summary={[
                form.taipowerContractNo,
                form.feedInRate && `${translate('energy.meters.feedInRate')} ${form.feedInRate}`,
                form.validFrom && `${translate('energy.stations.validFrom')} ${form.validFrom}`,
              ].filter(Boolean).join('・') || '未填'}
            >
              <TextField
                label={translate('energy.meters.taipowerContractNo')} value={form.taipowerContractNo}
                onChange={(e) => setForm({ ...form, taipowerContractNo: e.target.value })}
                data-testid="meter-form-contract-no"
              />
              <TextField
                label={translate('energy.meters.feedInRate')} value={form.feedInRate}
                onChange={(e) => setForm({ ...form, feedInRate: e.target.value })}
                data-testid="meter-form-feedinrate"
              />
              <TextField
                label={translate('energy.stations.validFrom')} type="date" value={form.validFrom}
                onChange={(e) => { setForm({ ...form, validFrom: e.target.value }); setOverlap(false); }} InputLabelProps={{ shrink: true }}
                error={overlap}
                data-testid="meter-form-validfrom"
              />
            </FormDisclosure>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)}>{translate('ra.action.cancel')}</Button>
          <Button variant="contained" onClick={save} disabled={saving || !form.customerNumber} data-testid="meter-form-save">
            {translate('ra.action.save')}
          </Button>
        </DialogActions>
      </Dialog>
    </Card>
  );
};

/** 卡 20261118-0427-a S4：地主分配區（比例／固定金額／依土地面積）＋異動紀錄。 */
const AllocationsSection: React.FC<{ orgId?: number | null; stationId: number }> = ({ orgId, stationId }) => {
  const canManage = useCanManageMasters();
  const notify = useNotify();
  const translate = useTranslate();
  const base = energyBase(orgId);
  const [allocations, setAllocations] = React.useState<any[]>([]);
  const [history, setHistory] = React.useState<any[]>([]);
  const [landowners, setLandowners] = React.useState<any[]>([]);
  const [open, setOpen] = React.useState(false);
  const [form, setForm] = React.useState({ landownerId: '', method: 'ratio', ratio: '', fixedAmount: '', landArea: '', validFrom: '' });
  const [editId, setEditId] = React.useState<number | null>(null);
  const [endTarget, setEndTarget] = React.useState<any>(null);
  const [endReason, setEndReason] = React.useState('');
  const [saving, setSaving] = React.useState(false);

  const load = React.useCallback(async () => {
    if (!orgId) return;
    try {
      const [a, h, l] = await Promise.all([
        energyHttp.get(`${base}/stations/${stationId}/allocations`),
        energyHttp.get(`${base}/stations/${stationId}/allocation-history`),
        energyHttp.get(`${base}/landowners`),
      ]);
      setAllocations(Array.isArray(a.data) ? a.data : []);
      setHistory(Array.isArray(h.data) ? h.data : []);
      setLandowners(Array.isArray(l.data) ? l.data : []);
    } catch { /* 詳情頁其他區塊照常顯示 */ }
  }, [orgId, base, stationId]);
  React.useEffect(() => { load(); }, [load]);

  const save = async () => {
    setSaving(true);
    try {
      // landownerId 是 MUI Select 的字串值，後端要的是整數，這裡轉型（卡 A smoke 揪出：
      // 漏轉時後端 `as_i64()` 對 JSON 字串回 None，一律 400 landowner_id_required）。
      const body = { ...form, landownerId: Number(form.landownerId) };
      if (editId) await energyHttp.patch(`${base}/allocations/${editId}`, body);
      else await energyHttp.post(`${base}/stations/${stationId}/allocations`, body);
      notify('ra.notification.updated', { type: 'info', messageArgs: { smart_count: 1 } });
      setOpen(false);
      setEditId(null);
      setForm({ landownerId: '', method: 'ratio', ratio: '', fixedAmount: '', landArea: '', validFrom: '' });
      load();
    } catch (e: any) {
      notify(apiErrorCode(e) || e?.message || 'save failed', { type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const openEdit = (a: any) => {
    setEditId(a.id);
    setForm({
      landownerId: String(a.landownerId), method: a.method, ratio: a.ratio ?? '',
      fixedAmount: a.fixedAmount ?? '', landArea: a.landArea ?? '', validFrom: a.validFrom ?? '',
    });
    setOpen(true);
  };

  const endAllocation = async () => {
    if (!endTarget) return;
    setSaving(true);
    try {
      const today = localDate();
      await energyHttp.patch(`${base}/allocations/${endTarget.id}`, { validTo: today, changeReason: endReason });
      notify('ra.notification.updated', { type: 'info', messageArgs: { smart_count: 1 } });
      setEndTarget(null);
      setEndReason('');
      load();
    } catch (e: any) {
      notify(apiErrorCode(e) || e?.message || 'end failed', { type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card sx={{ mb: 2 }}>
      <CardContent>
        <Stack direction="row" alignItems="center" justifyContent="space-between" mb={1}>
          <Typography variant="subtitle1">{translate('energy.allocations.title')}</Typography>
          {canManage && (
          <Button
            size="small" startIcon={<AddIcon />} data-testid="allocation-add"
            onClick={() => {
              setEditId(null);
              setForm({ landownerId: '', method: 'ratio', ratio: '', fixedAmount: '', landArea: '', validFrom: '' });
              setOpen(true);
            }}
          >
            {translate('energy.allocations.add')}
          </Button>
          )}
        </Stack>
        <Table size="small" data-testid="allocation-list">
          <TableHead>
            <TableRow>
              <TableCell>{translate('energy.landowners.name')}</TableCell>
              <TableCell>{translate('energy.allocations.method')}</TableCell>
              <TableCell align="right">{translate('energy.allocations.value')}</TableCell>
              <TableCell>{translate('energy.stations.validFrom')}</TableCell>
              <TableCell>{translate('energy.stations.validTo')}</TableCell>
              <TableCell />
            </TableRow>
          </TableHead>
          <TableBody>
            {allocations.length ? allocations.map((a) => (
              <TableRow key={a.id} data-testid="allocation-row">
                <TableCell>{landowners.find((l) => l.id === a.landownerId)?.name ?? a.landownerId}</TableCell>
                <TableCell>{translate(`energy.allocations.methodType.${a.method}`)}</TableCell>
                <TableCell align="right">
                  {a.method === 'ratio' ? `${a.ratio}%` : (a.method === 'fixed' ? a.fixedAmount : a.landArea)}
                </TableCell>
                <TableCell>{a.validFrom ?? '—'}</TableCell>
                <TableCell>{a.validTo ?? translate('energy.stations.openEnded')}</TableCell>
                <TableCell>
                  {a.active && canManage && (
                    <>
                      <Button size="small" onClick={() => openEdit(a)} data-testid="allocation-edit">
                        {translate('ra.action.edit')}
                      </Button>
                      <Button size="small" onClick={() => setEndTarget(a)} data-testid="allocation-end">
                        {translate('energy.allocations.end')}
                      </Button>
                    </>
                  )}
                </TableCell>
              </TableRow>
            )) : <EmptyRow colSpan={6} />}
          </TableBody>
        </Table>

        {/* 異動紀錄是唯讀歷程：收起時只顯示筆數與最近一筆。 */}
        <Box sx={{ mt: 2 }}>
          <FormDisclosure
            title={`${translate('energy.allocations.history')}（${history.length}）`}
            summary={history[0] ? `${localDateTime(history[0].occurredAt)}　${history[0].summary}` : translate('energy.common.empty')}
          >
            <Stack gap={0.5} data-testid="allocation-history">
              {history.length ? history.map((h) => (
                <Typography key={h.id} variant="body2" data-testid="allocation-history-row">
                  {localDateTime(h.occurredAt)}　{h.summary}
                  <Typography component="span" variant="caption" color="text.secondary" data-testid="allocation-history-actor">
                    （{translate('energy.allocations.by', { who: h.actorLabel ?? '—' })}）
                  </Typography>
                </Typography>
              )) : <Typography variant="body2" color="text.secondary">{translate('energy.common.empty')}</Typography>}
            </Stack>
          </FormDisclosure>
        </Box>
      </CardContent>

      <Dialog open={open} onClose={() => setOpen(false)} fullWidth maxWidth="xs" data-testid="allocation-form-dialog">
        <DialogTitle>{editId ? translate('ra.action.edit') : translate('energy.allocations.add')}</DialogTitle>
        <DialogContent>
          <Stack gap={2} mt={1}>
            <FormControl fullWidth required data-testid="allocation-form-landowner">
              <InputLabel id="allocation-form-landowner-label">{translate('energy.landowners.name')}</InputLabel>
              <Select labelId="allocation-form-landowner-label"
                label={translate('energy.landowners.name')} value={form.landownerId}
                onChange={(e) => setForm({ ...form, landownerId: e.target.value })}
              >
                {landowners.map((l) => <MenuItem key={l.id} value={String(l.id)}>{l.name}</MenuItem>)}
              </Select>
            </FormControl>
            <FormControl fullWidth data-testid="allocation-form-method">
              <InputLabel id="allocation-form-method-label">{translate('energy.allocations.method')}</InputLabel>
              <Select labelId="allocation-form-method-label"
                label={translate('energy.allocations.method')} value={form.method}
                onChange={(e) => setForm({ ...form, method: e.target.value })}
              >
                <MenuItem value="ratio">{translate('energy.allocations.methodType.ratio')}</MenuItem>
                <MenuItem value="fixed">{translate('energy.allocations.methodType.fixed')}</MenuItem>
                <MenuItem value="land_area">{translate('energy.allocations.methodType.land_area')}</MenuItem>
              </Select>
            </FormControl>
            {form.method === 'ratio' && (
              <TextField label={translate('energy.allocations.ratio')} value={form.ratio} onChange={(e) => setForm({ ...form, ratio: e.target.value })} data-testid="allocation-form-ratio" />
            )}
            {form.method === 'fixed' && (
              <TextField label={translate('energy.allocations.fixedAmount')} value={form.fixedAmount} onChange={(e) => setForm({ ...form, fixedAmount: e.target.value })} data-testid="allocation-form-fixedamount" />
            )}
            {form.method === 'land_area' && (
              <TextField label={translate('energy.allocations.landArea')} value={form.landArea} onChange={(e) => setForm({ ...form, landArea: e.target.value })} data-testid="allocation-form-landarea" />
            )}
            <TextField
              label={translate('energy.stations.validFrom')} type="date" value={form.validFrom}
              onChange={(e) => setForm({ ...form, validFrom: e.target.value })} InputLabelProps={{ shrink: true }}
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)}>{translate('ra.action.cancel')}</Button>
          <Button variant="contained" onClick={save} disabled={saving || !form.landownerId} data-testid="allocation-form-save">
            {translate('ra.action.save')}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={!!endTarget} onClose={() => setEndTarget(null)} fullWidth maxWidth="xs" data-testid="allocation-end-dialog">
        <DialogTitle>{translate('energy.allocations.end')}</DialogTitle>
        <DialogContent>
          <TextField
            fullWidth sx={{ mt: 1 }} label={translate('energy.allocations.changeReason')} value={endReason}
            onChange={(e) => setEndReason(e.target.value)} data-testid="allocation-end-reason" required
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setEndTarget(null)}>{translate('ra.action.cancel')}</Button>
          <Button variant="contained" onClick={endAllocation} disabled={saving || !endReason} data-testid="allocation-end-confirm">
            {translate('ra.action.save')}
          </Button>
        </DialogActions>
      </Dialog>
    </Card>
  );
};

interface AxisSeg {
  id: number;
  validFrom: string;
  validTo: string | null;
  /** 現在生效的那一段 —— **後端算的**，前端不比日期。 */
  active: boolean;
  name?: string | null;
  version?: number | null;
  type?: string | null;
  definitionId?: number | null;
  strategyId?: number | null;
}

/**
 * P11 案場詳情（`FRONTEND.md §2 P11`）。
 *
 * **它回答的問題**：這個案場**適用哪版流程、哪版策略**，最近幾張單怎麼了？
 *
 * **兩條效期軸就是這頁存在的理由**。
 * **必須看得出「現在生效的是哪一段」** ——
 * 光列一堆日期區間看不出重點（規格原文）。
 * 所以生效那段用實心主色 ＋「生效中」標籤，其餘淡化。
 *
 * `active` 由**後端**算（`stationOverview`）——
 * 前端自己比日期，比錯了會指向錯的版本而且完全不會報錯。
 */
/**
 * 卡 20261209-1202 第三輪：電費／租金區段標題旁的一行狀態（與案場列表同一份短字，提示是完整一句）。
 * 電費只說電號設了沒，再照實寫付款交接與自動流程綁定缺什麼；不再寫「可送審」。
 */
const BillStatus: React.FC<{ item: SiteReadiness }> = ({ item }) => {
  const h = item.bill.handoff;
  const auto = item.bill.autoFlow?.missing ?? [];
  return (
    <Stack direction="row" columnGap={1.5} rowGap={0.25} flexWrap="wrap" alignItems="center">
      <ShortCell s={billShort(item.bill, item.context)} testId="detail-bill-short" />
      {h && h.state !== 'ready' && <span title={h.text} data-testid="detail-bill-handoff">付款交接{h.label}</span>}
      {h && h.state === 'ready' && <span data-testid="detail-bill-handoff">付款交接資料齊</span>}
      {auto.length > 0 && <span data-testid="detail-bill-autoflow">自動流程綁定缺{auto.map((m) => m.label).join('、')}（現行送審不需要）</span>}
    </Stack>
  );
};
const RentStatus: React.FC<{ item: SiteReadiness; landowner: { id: number; name: string } | null; onLandowner: (id: number) => void }> = ({ item, landowner, onLandowner }) => {
  const s = rentShort(item.rent, item.context);
  return (
    <Stack direction="row" columnGap={1.5} rowGap={0.25} flexWrap="wrap" alignItems="center">
      <ShortCell s={s} testId="detail-rent-short" />
      <span data-testid="detail-rent-text">{item.rent.text.replace(/。$/, '')}</span>
      {landowner && (
        <span>地主：<Link component="button" type="button" underline="hover" onClick={() => onLandowner(landowner.id)} data-testid="station-open-landowner" sx={{ fontSize: 'inherit', verticalAlign: 'baseline' }}>{landowner.name}</Link></span>
      )}
    </Stack>
  );
};

const StationDetailPage: React.FC = () => {
  const notify = useNotify();
  const translate = useTranslate();
  const navigate = useNavigate();
  const { id } = useParams();
  const orgId = useSelection()?.organizationId;

  const [loading, setLoading] = React.useState(false);
  const [denied, setDenied] = React.useState(false);
  const [data, setData] = React.useState<any>(null);
  /** 綁定段 ＋ **後端說的** `canManage`（前端不自己推權限）。 */
  const [bindings, setBindings] = React.useState<any>(null);

  const base = energyBase(orgId);
  const readiness = useSiteReadiness(base, !!orgId && !!id, id ? Number(id) : undefined);
  const it = readiness.data?.items?.[0];
  const perms = { canManage: !!readiness.data?.canManage, canAct: !!readiness.data?.canAct };
  const [task, setTask] = React.useState<{ item: SiteReadiness; action: SiteAction } | null>(null);
  const [refresh, setRefresh] = React.useState(0);

  const load = React.useCallback(async () => {
    if (!orgId || !id) return;
    setLoading(true); setDenied(false);
    try {
      const { data: d } = await energyHttp.get(`${base}/stations/${id}/overview`);
      setData(d);
    } catch (e: any) {
      if (e?.response?.status === 403) setDenied(true);
      else notify(apiErrorCode(e) || e?.message || 'load failed', { type: 'error' });
    } finally { setLoading(false); }
  }, [orgId, id, base, notify]);

  /** 綁定段（含 `editable`：已結束的段唯讀）。 */
  const loadBindings = React.useCallback(async () => {
    if (!orgId || !id) return;
    try {
      const { data: b } = await energyHttp.get(`${base}/stations/${id}/bindings`);
      setBindings(b);
    } catch { setBindings(null); }
  }, [orgId, id, base]);

  React.useEffect(() => { load(); }, [load]);
  React.useEffect(() => { loadBindings(); }, [loadBindings]);

  /**
   * 一條效期軸。
   * 生效中的那一段**視覺上要跳出來** —— 這是這頁唯一真正重要的資訊。
   */
  const renderAxis = (titleKey: string, segs: AxisSeg[], testid: string, kind: BindingKind) => {
    // 綁定段用**綁定端點**回來的那一份（它帶 `editable`／`isCurrent`）——
    // 不要拿 overview 的 `active` 來推：那是兩份真值。
    const bSegs: any[] = bindings?.[kind] ?? [];
    const current = bSegs.find((x) => x.isCurrent) ?? null;
    /**
     * 綁定分「線」：一條線 ＝ (適用單別, 流程 key)。
     * 每條線各自有自己的現行段 —— 整個案場只算一段的話，
     * 第二條流程會看起來像過期的歷史，而它其實正在跑。
     */
    const laneMap = new Map<string, { docType: string | null; targetKey: string; current: any }>();
    bSegs.forEach((seg) => {
      const key = `${seg.docType ?? ''}|${seg.targetKey ?? ''}`;
      const prev = laneMap.get(key);
      laneMap.set(key, {
        docType: seg.docType ?? null,
        targetKey: String(seg.targetKey ?? ''),
        current: seg.isCurrent ? seg : (prev?.current ?? null),
      });
    });
    const lanes = [...laneMap.values()];
    return (
    <Card sx={{ mb: 2 }}>
      <CardContent>
        <Typography variant="subtitle1" gutterBottom>{translate(titleKey)}</Typography>
        {segs.length ? (
          <Stack direction="row" gap={1} flexWrap="wrap" data-testid={testid}>
            {segs.map((seg) => (
              <Box
                key={seg.id}
                data-testid="axis-segment"
                data-active={seg.active ? '1' : '0'}
                sx={{
                  flex: '1 1 200px',
                  minWidth: 200,
                  p: 1.25,
                  borderRadius: 1,
                  // 生效中＝實心主色；其餘淡化（不是同一種灰）。
                  border: `2px solid ${seg.active ? jvTokens.primary : jvTokens.border}`,
                  background: seg.active ? jvTokens.hoverBg : 'transparent',
                  opacity: seg.active ? 1 : 0.65,
                }}
              >
                <Stack direction="row" alignItems="center" gap={0.75} mb={0.5}>
                  <Typography
                    variant="body2"
                    sx={{ fontWeight: seg.active ? 700 : 500, color: seg.active ? jvTokens.primaryDark : 'text.secondary' }}
                  >
                    {seg.name ?? '—'}
                    {seg.version != null ? ` v${seg.version}` : ''}
                  </Typography>
                  {seg.active && (
                    <Chip
                      size="small"
                      data-testid="axis-active-badge"
                      label={translate('energy.stations.activeNow')}
                      sx={{ background: jvTokens.primary, color: '#fff', fontWeight: 600, height: 20 }}
                    />
                  )}
                </Stack>
                <Typography variant="caption" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                  {String(seg.validFrom).slice(0, 10)}
                  {' ~ '}
                  {seg.validTo ? String(seg.validTo).slice(0, 10) : translate('energy.stations.openEnded')}
                </Typography>
                {/* 每一段都可點 → 流程版本（P9 是 C7c；先連到定義本身）。 */}
                {seg.definitionId != null && (
                  <Button
                    size="small"
                    sx={{ p: 0, minWidth: 0, mt: 0.5 }}
                    data-testid="axis-open-workflow"
                    onClick={() => navigate(myWorkRoute())}
                  >
                    {translate('energy.stations.viewWorkflow')}
                  </Button>
                )}
              </Box>
            ))}
          </Stack>
        ) : (
          /* `FRONTEND.md §2.85.1`：空軸不是留白 —— 要說出**後果**與**誰能修**。 */
          <Stack gap={0.5} data-testid="axis-unbound" data-axis={testid}>
            <Typography variant="body2" sx={{ color: jvTokens.warn, fontWeight: 600 }}>
              {translate('energy.stations.noBinding')}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {translate('energy.stations.noBindingHint')}
            </Typography>
            {/* 指出誰能綁：管理員在 P9 流程總覽。 */}
            <Button
              size="small"
              sx={{ p: 0, minWidth: 0, alignSelf: 'flex-start' }}
              data-testid="axis-open-workflows"
              onClick={() => navigate('/energyWorkflowConsole')}
            >
              {translate('energy.stations.gotoWorkflows')}
            </Button>
          </Stack>
        )}

        {/**
          * **一座案場現在可以綁多條流程**（躉購·有餘電要核可 ＋ 開發票）。
          *
          * 所以動作不是「這個案場的那一段綁定」，而是**每條線各一組**：
          * 一條線 ＝ (適用單別, 流程)。少了這個分組，換版與解除都只能猜
          * 要動哪一條 —— 而解除是 critical 動作。
          */}
        {kind === 'workflow' ? (
          <Stack gap={1} mt={1} data-testid="binding-lanes" data-count={String(lanes.length)}>
            {lanes.map((lane) => (
              <Stack
                key={`${lane.docType ?? ''}|${lane.targetKey}`}
                direction="row"
                alignItems="center"
                gap={1}
                flexWrap="wrap"
                data-testid="binding-lane"
                data-doc-type={lane.docType ?? ''}
                data-workflow={lane.targetKey}
              >
                <Chip
                  size="small"
                  data-testid="lane-doc-type"
                  label={translate(`energy.docType.${lane.docType ?? 'anyDocType'}`, { _: lane.docType ?? '' })}
                  sx={{ borderColor: jvTokens.border, color: jvTokens.caption }}
                  variant="outlined"
                />
                <Typography variant="body2" sx={{ fontWeight: 600 }}>
                  {lane.current
                    ? `${lane.current.name ?? lane.targetKey} v${lane.current.version}`
                    : translate('energy.stations.noBinding')}
                </Typography>
                <BindingActions
                  orgId={orgId}
                  stationId={Number(id)}
                  kind={kind}
                  docType={lane.docType}
                  targetKey={lane.targetKey}
                  hasCurrent={!!lane.current}
                  currentLabel={lane.current ? `${lane.current.name} v${lane.current.version}` : null}
                  canManage={!!bindings?.canManage?.[kind]}
                  onDone={() => { loadBindings(); load(); }}
                />
              </Stack>
            ))}
            {/* 綁**新的一條**：選單別 ＋ 選版本。既有的線在上面各自處理。 */}
            <BindingActions
              orgId={orgId}
              stationId={Number(id)}
              kind={kind}
              allowDocTypeSelect
              hasCurrent={false}
              canManage={!!bindings?.canManage?.[kind]}
              onDone={() => { loadBindings(); load(); }}
            />
          </Stack>
        ) : (
          /* 計價策略不分單別：一座案場的錢怎麼算，與收到哪一種單無關。 */
          <BindingActions
            orgId={orgId}
            stationId={Number(id)}
            kind={kind}
            hasCurrent={!!current}
            currentLabel={current ? `${current.name} v${current.version}` : null}
            canManage={!!bindings?.canManage?.[kind]}
            onDone={() => { loadBindings(); load(); }}
          />
        )}
      </CardContent>
    </Card>
    );
  };

  /** 這一區（電費／租金）我能做的動作；建檔進度那一步算在租金區（缺地主、缺合約都是租金那條線）。 */
  const laneActions = (lane: 'bill' | 'rent') => (it ? myActions(it, perms).filter((a) => (lane === 'bill' ? a.lane === 'bill' : a.lane !== 'bill')) : []);
  /**
   * 雙線卡上的按鈕：待指認到電費單頁；「建立／續作租金規則」照舊到案場租金規則管理頁（審查第 1 次：維持原頁面）；
   * 其他建檔任務開 5 步 Wizard 並直達該步（卡 20261216-0630）。
   */
  const openAction = (a: SiteAction) => {
    if (!it) return;
    if (a.task === 'pendingMatch') navigate(billListRoute({ tab: 'pendingMatch' }));
    else if (a.task === 'rentRule') navigate(rentRuleManageRoute(it.stationId, stationRoute(it.stationId)));
    else setTask({ item: it, action: a });
  };
  const openStep = (step: number) => {
    if (!it) return;
    const t = STEP_TASK[step] ?? 'landowner';
    setTask({ item: it, action: { owner: 'builder', task: t, label: '繼續補齊', lane: 'onboarding' } });
  };
  const doneArr = stepsDone(it);
  const progress = it ? progressCount(it) : 0;
  const resume = it ? resumeStep(it) : null;
  // 卡 MPW84：行事曆「開啟租金申請」帶 `?tab=rent` 直接落在對應頁籤；其餘照舊從總覽開始。
  // 讀 hash 上的查詢字串（不依賴 Router context，單元測試直接 render 也可用）。
  const [tab, setTab] = React.useState<DetailTab>(() => {
    const t = new URLSearchParams(window.location.hash.split('?')[1] ?? '').get('tab');
    return (['overview', 'bill', 'owners', 'rent', 'events'] as string[]).includes(t ?? '') ? (t as DetailTab) : 'overview';
  });

  if (!data && !loading) {
    return (
      <EnergyPageFrame orgId={orgId} denied={denied} loading={loading}>
        <Alert severity="info">{translate('energy.stations.notFound')}</Alert>
      </EnergyPageFrame>
    );
  }

  const recentBills: any[] = data?.recentBills ?? [];
  const events: any[] = data?.upcomingEvents ?? [];
  const contracts: any[] = data?.contracts ?? [];
  const missingTodo = it ? WIZARD_STEPS.map((s, i) => ({ n: i + 1, label: s.label, done: doneArr[i] })).filter((x) => !x.done) : [];
  const flags = it ? [...it.bill.flags, ...it.rent.flags] : [];

  const billTable = (rows: any[], testId: string) => (
    <Box sx={{ overflowX: 'auto' }}>
      <Table size="small">
        <TableHead>
          <TableRow>
            <TableCell>{translate('energy.bills.period')}</TableCell>
            <TableCell align="right">{translate('energy.bills.amount')}</TableCell>
            <TableCell>{translate('energy.bills.reviewStatus')}</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.length ? rows.map((b: any) => (
            <TableRow key={b.id} hover sx={{ cursor: 'pointer' }} data-testid={testId} onClick={() => navigate(billRoute(b.id))}>
              <TableCell><Period from={b.billingPeriodStart} to={b.billingPeriodEnd} /></TableCell>
              <TableCell align="right"><Money value={b.totalAmount} /></TableCell>
              <TableCell><StatusChip i18nKey="energy.reviewStatus" value={b.reviewStatus} /></TableCell>
            </TableRow>
          )) : <EmptyRow colSpan={3} />}
        </TableBody>
      </Table>
    </Box>
  );
  const eventTable = (rows: any[], testId: string, rowTestId: string) => (
    <Box sx={{ overflowX: 'auto' }}>
      <Table size="small" data-testid={testId}>
        <TableHead>
          <TableRow>
            <TableCell>{translate('energy.events.date')}</TableCell>
            <TableCell>{translate('energy.events.title')}</TableCell>
            <TableCell>{translate('energy.events.status')}</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.length ? rows.map((e: any) => (
            <TableRow key={e.id} data-testid={rowTestId}>
              <TableCell sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{e.eventDate}</TableCell>
              <TableCell>{e.title}</TableCell>
              <TableCell><StatusChip i18nKey="energy.eventStatus" value={e.status} /></TableCell>
            </TableRow>
          )) : <EmptyRow colSpan={3} />}
        </TableBody>
      </Table>
    </Box>
  );
  const panel = (key: DetailTab, testId: string, children: React.ReactNode) => (
    <Box role="tabpanel" id={`station-panel-${key}`} aria-labelledby={`station-tab-${key}`} data-testid={`station-panel-${key}`}
      data-section={testId} hidden={tab !== key} sx={{ display: tab === key ? 'block' : 'none', minWidth: 0 }}>
      <Box data-testid={testId} sx={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>{children}</Box>
    </Box>
  );
  const flat = (title: React.ReactNode, children: React.ReactNode, testId?: string, actions?: React.ReactNode) => (
    <SectionCard title={title} testId={testId} actions={actions} sx={flatSx}>{children}</SectionCard>
  );

  return (
    <EnergyPageFrame orgId={orgId} denied={denied} loading={loading}>
      {/* 卡 20261216-0630：精簡英雄卡——案場名＋狀態＋建檔進度；電號／專案編號／座標一行摘要；右上編輯、繼續補齊、刷新。 */}
      <Paper elevation={1} data-testid="station-hero" sx={{ p: { xs: 2, md: 2.5 }, mt: '20px', mb: 2, borderRadius: `${jvTokens.radiusCard}px` }}>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: 2, rowGap: 1.25 }}>
          <Stack direction="row" alignItems="center" gap={1} sx={{ minWidth: 0, flex: '1 1 260px' }}>
            <IconButton onClick={() => navigate('/energyStationConsole')} aria-label="回案場清單" data-testid="station-back"><ArrowBackIcon /></IconButton>
            <Box sx={{ minWidth: 0 }}>
              <Stack direction="row" alignItems="center" gap={1} sx={{ flexWrap: 'wrap', rowGap: 0.5 }}>
                <Typography variant="h5" component="h1" data-testid="station-name" sx={{ fontSize: { xs: 19, md: 22 }, overflowWrap: 'anywhere' }}>{data?.name}</Typography>
                <StatusChip i18nKey="energy.stationStatus" value={data?.status} />
                {it && <StepProgressChip done={progress} testId="station-progress" />}
              </Stack>
            </Box>
          </Stack>
          <Stack direction="row" alignItems="center" gap={1} sx={{ flexWrap: 'wrap', rowGap: 1, justifyContent: 'flex-end' }} data-testid="station-hero-actions">
            {/* 卡 20261209-1202：「編輯案場資料」從列表移到這裡。 */}
            {readiness.data?.canManage && <Button size="small" variant="outlined" href={`#/energyStationConsole?edit=${id}`} data-testid="station-edit">編輯基本資料</Button>}
            {readiness.data?.canManage && resume && (
              <Button size="small" variant="contained" onClick={() => openStep(resume)} data-testid="station-continue">繼續補齊（第 {resume} 步）</Button>
            )}
            <IconButton onClick={() => { load(); readiness.reload(); }} disabled={loading} aria-label="刷新" data-testid="station-refresh"><RefreshIcon /></IconButton>
          </Stack>
        </Box>
        <Stack direction="row" columnGap={3} rowGap={0.5} flexWrap="wrap" alignItems="center" mt={1.25} data-testid="station-basic-summary">
          <Typography variant="body2" color="text.secondary">
            電號：<Box component="span" sx={{ color: 'text.primary', fontVariantNumeric: 'tabular-nums' }}>{data?.customerNumber ?? '—'}{it?.context?.meterCount > 1 ? `（共 ${it.context.meterCount} 個）` : ''}</Box>
          </Typography>
          <Typography variant="body2" color="text.secondary">
            專案編號：<Box component="span" sx={{ color: 'text.primary', fontVariantNumeric: 'tabular-nums' }}>{it?.projectCode ?? data?.projectCode ?? '—'}</Box>
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {translate('energy.dashboard.coords')}：
            <Box component="span" sx={{ color: 'text.primary', fontVariantNumeric: 'tabular-nums' }}>
              {data?.latitude && data?.longitude
                ? `${Number(data.latitude).toFixed(4)}, ${Number(data.longitude).toFixed(4)}` : '—'}
            </Box>
          </Typography>
        </Stack>
      </Paper>
      {task && <SiteTaskPanel base={base} task={task} onClose={() => setTask(null)} onChanged={() => { readiness.reload(); load(); setRefresh((n) => n + 1); }} />}

      {/* 電費線｜租金線並排：現在能不能跑、卡在哪、缺什麼、直達該步驟。 */}
      <Box data-testid="station-lanes" sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, gap: 2, mb: 2.5 }}>
        <LaneCard title="電費線" lane={it?.bill} testId="station-lane-bill"
          status={it ? <BillStatus item={it} /> : null}
          missing={it ? [...it.bill.missing, ...(it.bill.handoff?.missing ?? [])].map((m) => m.label) : []}
          actions={laneActions('bill').length ? <ActionButtons actions={laneActions('bill')} onAction={openAction} max={3} /> : null} />
        <LaneCard title="租金線" lane={it?.rent} testId="station-lane-rent"
          status={it ? <RentStatus item={it} landowner={data?.landowner ?? null} onLandowner={(lid) => navigate(landownerRoute(lid))} /> : null}
          missing={it ? it.rent.missing.map((m) => m.label) : []}
          actions={laneActions('rent').length ? <ActionButtons actions={laneActions('rent')} onAction={openAction} max={3} /> : null} />
      </Box>

      {/* 5 個頁籤：CSS 切換、內容全部保持掛載（零資訊遺漏、表單草稿不因切頁消失）。 */}
      <Paper elevation={1} sx={{ borderRadius: `${jvTokens.radiusCard}px`, mb: 2, overflow: 'hidden' }}>
        <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" scrollButtons={false} data-testid="station-tabs"
          sx={{ px: 1, '& .MuiTab-root': { px: 2 } }}>
          {DETAIL_TABS.map((t) => (
            <Tab key={t.key} value={t.key} label={t.label} id={`station-tab-${t.key}`} aria-controls={`station-panel-${t.key}`} data-testid={`station-tab-${t.key}`} />
          ))}
        </Tabs>
      </Paper>

      {panel('overview', 'station-overview-section', <>
        {flat('缺件與待辦', (
          <Stack gap={1} data-testid="station-todo-list">
            {missingTodo.length === 0 && flags.length === 0 && <Typography variant="body2" color="text.secondary">五步建檔都齊了，沒有待辦。</Typography>}
            {missingTodo.map((m) => (
              <Stack key={m.n} direction="row" alignItems="center" justifyContent="space-between" gap={1} data-testid="station-todo" sx={{ py: 0.5, borderBottom: `1px solid ${jvTokens.rowHairline}`, flexWrap: 'wrap', rowGap: 0.5 }}>
                <Stack direction="row" alignItems="center" gap={1} sx={{ minWidth: 0 }}>
                  <ReadinessPill tone="todo" label={`第 ${m.n} 步`} />
                  <Typography variant="body2">{m.label}</Typography>
                </Stack>
                {readiness.data?.canManage && <Button size="small" variant="outlined" onClick={() => openStep(m.n)} data-testid={`station-todo-open-${m.n}`}>去補這一步</Button>}
              </Stack>
            ))}
            {flags.map((f) => (
              <Typography key={f.key} variant="body2" data-flag={f.key} title={f.detail} sx={{ color: jvTokens.caption }}>・{f.label}{f.detail ? `：${f.detail}` : ''}</Typography>
            ))}
          </Stack>
        ), 'station-overview-todo')}
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: '1fr 1fr' }, gap: 2 }}>
          {flat(`近期電費單（${recentBills.length}）`, billTable(recentBills.slice(0, 5), 'station-overview-bill'), 'station-overview-bills',
            <Button size="small" onClick={() => setTab('bill')} data-testid="station-overview-to-bill">看電費與電號</Button>)}
          {flat(`近期未來事件（${events.length}）`, eventTable(events.slice(0, 5), 'station-overview-events', 'station-overview-event-row'), 'station-overview-events-card',
            <Button size="small" onClick={() => setTab('events')} data-testid="station-overview-to-events">看全部事件</Button>)}
        </Box>
      </>)}

      {panel('bill', 'station-bill-section', <>
        <Box sx={flatSx}>
          {id && <MetersSection key={`m-${refresh}`} orgId={orgId} stationId={Number(id)} onDone={() => { loadBindings(); load(); readiness.reload(); }} />}
        </Box>
        {/* 卡 20261126-0214：EasyFlow 預設值在案場層。 */}
        <Box sx={flatSx}>{id && <EasyFlowDefaultsSection key={`ef-${refresh}`} orgId={orgId} stationId={Number(id)} />}</Box>
        {/* 兩條效期軸（流程、策略） */}
        <Box sx={flatSx}>
          {renderAxis('energy.stations.workflowAxis', data?.workflowAxis ?? [], 'workflow-axis', 'workflow')}
          {renderAxis('energy.stations.strategyAxis', data?.strategyAxis ?? [], 'strategy-axis', 'rating')}
        </Box>
        {flat(`${translate('energy.landowners.tabBills')}（${recentBills.length}）`, billTable(recentBills, 'station-bill'), 'station-recent-bills',
          // 「最近的單」只是最近的；「看全部」帶著 stationId 去流程單清單。
          <Button size="small" data-testid="station-all-executions" onClick={() => navigate(executionListRoute({ status: 'running', stationId: id }))}>
            {translate('energy.workflows.seeAll')}
          </Button>)}
      </>)}

      {panel('owners', 'station-owners-section', <>
        <Box sx={flatSx}>{id && <AllocationsSection key={`al-${refresh}`} orgId={orgId} stationId={Number(id)} />}</Box>
        {/* 卡 E S5：合約時間軸（簽約、起、迄、續約提醒、生效中）。 */}
        {flat(translate('energy.stations.contractTimeline'), (
          <Box sx={{ overflowX: 'auto' }}>
            <Table size="small" data-testid="contract-timeline">
              <TableHead>
                <TableRow>
                  <TableCell>{translate('energy.contracts.no')}</TableCell>
                  <TableCell>租金類型</TableCell>
                  <TableCell>{translate('energy.contracts.signedOn')}</TableCell>
                  <TableCell>{translate('energy.stations.validFrom')}</TableCell>
                  <TableCell>{translate('energy.stations.validTo')}</TableCell>
                  <TableCell>{translate('energy.contracts.renewalRemindOn')}</TableCell>
                  <TableCell />
                </TableRow>
              </TableHead>
              <TableBody>
                {contracts.length ? contracts.map((c: any) => (
                  <TableRow key={c.id} data-testid="contract-timeline-row">
                    <TableCell><Typography variant="body2" fontWeight={600}>{c.contractNo}</Typography></TableCell>
                    <TableCell>{c.rentCalcCode || '—'}</TableCell>
                    <TableCell>{c.signedOn || '—'}</TableCell>
                    <TableCell>{c.validFrom}</TableCell>
                    <TableCell>{c.validTo || translate('energy.stations.openEnded')}</TableCell>
                    <TableCell>{c.renewalRemindOn || '—'}</TableCell>
                    <TableCell>
                      {c.active && (
                        <Chip size="small" data-testid="contract-timeline-active" label={translate('energy.stations.activeNow')}
                          sx={{ background: jvTokens.primary, color: '#fff', fontWeight: 600, height: 20 }} />
                      )}
                    </TableCell>
                  </TableRow>
                )) : <EmptyRow colSpan={7} />}
              </TableBody>
            </Table>
          </Box>
        ), 'station-contracts', <Button size="small" onClick={() => navigate('/energyContractConsole')} data-testid="station-open-contracts">合約頁（附件、修改）</Button>)}
      </>)}

      {panel('rent', 'station-rent-section', <>
        <Box sx={flatSx}>
          {id && <StationRentRules key={`rr-${refresh}`} base={base} stationId={Number(id)} primaryShown={laneActions('rent').some((a) => a.task === 'rentRule')} primaryRuleId={laneActions('rent').some((a) => a.task === 'rentRule') ? (it?.context?.ruleId ?? null) : null} />}
        </Box>
        {/* 合約期數試算（RentCycle 依合約逐份掛）。 */}
        {flat('合約期數試算', (
          <Stack gap={1} data-testid="station-rent-cycles">
            {contracts.length ? contracts.map((c: any) => (
              <Stack key={c.id} direction="row" alignItems="center" gap={1.5} sx={{ flexWrap: 'wrap', rowGap: 0.5, py: 0.5, borderBottom: `1px solid ${jvTokens.rowHairline}` }}>
                <Typography variant="body2" fontWeight={600} sx={{ minWidth: 120 }}>{c.contractNo}</Typography>
                <Typography variant="body2" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>{c.validFrom}～{c.validTo || translate('energy.stations.openEnded')}</Typography>
                <RentCycle base={base} contractId={c.id} stationId={Number(id)} rentCalcCode={c.rentCalcCode} />
              </Stack>
            )) : <Typography variant="body2" color="text.secondary">還沒有合約；先在「地主與合約」或 Wizard 第 3 步補合約。</Typography>}
          </Stack>
        ), 'station-rent-cycle-card')}
        {id && flat('租金付款預覽與申請', (
          <Stack direction="row" gap={1} flexWrap="wrap" alignItems="center" data-testid="station-rent-payment">
            <RentPaymentPreview key={`rp-${refresh}`} base={base} stationId={Number(id)} />
            <RentApplication key={`ra-${refresh}`} base={base} stationId={Number(id)} />
          </Stack>
        ), 'station-rent-payment-card')}
      </>)}

      {panel('events', 'station-events-section', <>
        {/* 卡 E S5：未來事件（本案場或掛在本案場合約上的事件，今天起 20 筆）。 */}
        {flat(`全部未來事件（${events.length}）`, eventTable(events, 'station-upcoming-events', 'station-upcoming-event-row'), 'station-events-card')}
        {flat('電費單與流程單', (
          <Stack direction="row" gap={1} sx={{ flexWrap: 'wrap', rowGap: 1 }}>
            <Button variant="outlined" size="small" onClick={() => navigate('/energyReportsConsole?stationId='+id)}>本案場歷年報表</Button>
            <Button variant="outlined" size="small" onClick={() => navigate(billListRoute({ stationId: id }))} data-testid="station-open-bills">全部電費單</Button>
            <Button variant="outlined" size="small" onClick={() => navigate(executionListRoute({ stationId: id }))} data-testid="station-open-executions">全部流程單</Button>
          </Stack>
        ), 'station-records-card')}
      </>)}
    </EnergyPageFrame>
  );
};

/** 卡 20261216-0630：案場詳情的 5 個頁籤。 */
type DetailTab = 'overview' | 'bill' | 'owners' | 'rent' | 'events';
const DETAIL_TABS: Array<{ key: DetailTab; label: string }> = [
  { key: 'overview', label: '總覽與待辦' },
  { key: 'bill', label: '電費與電號' },
  { key: 'owners', label: '地主與合約' },
  { key: 'rent', label: '租金規則與付款' },
  { key: 'events', label: '全部事件與紀錄' },
];
/** Wizard 第幾步 → 任務鍵（詳情頁「繼續補齊」「去補這一步」直達用）。 */
const STEP_TASK: Record<number, TaskKey> = { 2: 'landowner', 3: 'contract', 4: 'rentRule', 5: 'easyflow' };

/** 頁籤內子元件原本各自是一張卡：統一成白卡＋細框；子標題同一層級、手機表格橫捲不擠字。 */
const flatSx = {
  '& .MuiCard-root': { mt: 0, mb: 0, '& + .MuiCard-root': { mt: 2 } },
  '& .MuiCard-root > .MuiCardContent-root > .MuiTypography-h6, & .MuiCard-root > .MuiCardContent-root > .MuiTypography-subtitle1, & .MuiCard-root > .MuiCardContent-root > .MuiStack-root:first-of-type > .MuiTypography-h6, & .MuiCard-root > .MuiCardContent-root > .MuiStack-root:first-of-type > .MuiTypography-subtitle1':
    { fontSize: 15, fontWeight: 700, lineHeight: 1.5 },
  '& .MuiTable-root': { display: { xs: 'block', md: 'table' }, overflowX: 'auto' },
  '& .MuiTableCell-root': { whiteSpace: { xs: 'nowrap', md: 'normal' } },
};

/** 電費線／租金線一張卡：狀態膠囊＋一句話＋缺什麼＋直達按鈕。 */
const LaneCard: React.FC<{ title: string; lane?: Lane; status: React.ReactNode; missing: string[]; actions: React.ReactNode; testId: string }> = ({ title, lane, status, missing, actions, testId }) => (
  <Paper elevation={1} data-testid={testId} data-state={lane?.state} sx={{ p: 2.25, borderRadius: `${jvTokens.radiusCard}px`, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
    <Stack direction="row" alignItems="center" gap={1} sx={{ flexWrap: 'wrap', rowGap: 0.5 }}>
      <Typography component="h2" sx={{ fontSize: 16, fontWeight: 700 }}>{title}</Typography>
      {lane && <ReadinessPill tone={LANE_TONE[lane.state] ?? 'muted'} label={lane.label} state={lane.state} testId={`${testId}-pill`} />}
    </Stack>
    {lane && <Typography variant="body2" sx={{ color: jvTokens.text }} data-testid={`${testId}-text`}>{lane.text}</Typography>}
    <Box sx={{ typography: 'body2', color: 'text.secondary', minWidth: 0 }}>{status}</Box>
    {missing.length > 0 && (
      <Stack direction="row" gap={0.75} alignItems="center" sx={{ flexWrap: 'wrap', rowGap: 0.5 }} data-testid={`${testId}-missing`}>
        <Typography variant="body2" color="text.secondary">缺：</Typography>
        {[...new Set(missing)].map((m) => <ReadinessPill key={m} tone="todo" label={m} />)}
      </Stack>
    )}
    {actions && <Box sx={{ mt: 'auto', pt: 0.5 }}>{actions}</Box>}
  </Paper>
);

export default StationDetailPage;
