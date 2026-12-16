import * as React from 'react';
import { BILL_DOC_TYPES } from 'common/plugins/EnergyOpsCommonPlugin/documentIngest';
import {
  Typography, Table, TableHead, TableBody, TableRow, TableCell,
  Stack, TextField, Button, Checkbox, IconButton, Tooltip, MenuItem,
} from '@mui/material';
import RefreshIcon from '@mui/icons-material/Refresh';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/Delete';
import { energyHttp, energyBase } from '@/api/energy';
import { useNotify, useTranslate } from 'react-admin';
import { useSelection } from '@/platform/selection/store';
import { apiErrorCode } from '../../../dataProvider/apiError';
import { EnergyPageFrame, EmptyRow } from './shared';
import { CardTable, PageHeader, SectionCard, StatusPill } from './uiKit';

interface RuleRow {
  kind: string; leadDays: number | null; repeatDays: number | null;
  businessDays: boolean; dayOfMonth: number | null; enabled: boolean;
}

interface HolidayRow { id: number; day: string; name: string | null; isWorkday: boolean }

/** 卡 E S3：規則參數全部可留空（顯示「未設定」），以及工作天／假日表的維護。 */
const ReminderSettingsPage: React.FC = () => {
  const notify = useNotify();
  const translate = useTranslate();
  const orgId = useSelection()?.organizationId;
  const base = energyBase(orgId);

  const [schedules, setSchedules] = React.useState<any[]>([]);
  const [scheduleDraft, setScheduleDraft] = React.useState<{ id: number; schedule: any } | null>(null);
  const [savingSchedule, setSavingSchedule] = React.useState<number | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [denied, setDenied] = React.useState(false);
  const [rules, setRules] = React.useState<RuleRow[]>([]);
  const [ruleDraft, setRuleDraft] = React.useState<RuleRow | null>(null);
  const [savingKind, setSavingKind] = React.useState<string | null>(null);

  const [holidays, setHolidays] = React.useState<HolidayRow[]>([]);
  const [newHoliday, setNewHoliday] = React.useState({ day: '', name: '', isWorkday: false });
  const [holidayOpen, setHolidayOpen] = React.useState(false);
  const [addingHoliday, setAddingHoliday] = React.useState(false);

  const load = React.useCallback(async () => {
    if (!orgId) { setRules([]); setHolidays([]); setSchedules([]); setDenied(false); return; }
    setLoading(true); setDenied(false);
    try {
      const [r, h, s] = await Promise.all([
        energyHttp.get(`${base}/reminder-rules`),
        energyHttp.get(`${base}/holidays`),
        energyHttp.get(`${base}/bill-reminder-schedules`),
      ]);
      setSchedules(Array.isArray(s.data) ? s.data : []);
      setRules(Array.isArray(r.data) ? r.data : []);
      setHolidays(Array.isArray(h.data) ? h.data : []);
    } catch (e: any) {
      if (e?.response?.status === 403) setDenied(true);
      else notify(apiErrorCode(e) || e?.message || 'load failed', { type: 'error' });
    } finally {
      setLoading(false);
    }
  }, [orgId, base, notify]);

  React.useEffect(() => { setRuleDraft(null); setScheduleDraft(null); setHolidayOpen(false); load(); }, [load]);

  const saveRule = async (row: RuleRow) => {
    setSavingKind(row.kind);
    try {
      await energyHttp.put(`${base}/reminder-rules`, { rules: [row] });
      notify('ra.notification.updated', { type: 'info', messageArgs: { smart_count: 1 } });
      setRules(rs => rs.map(r => r.kind === row.kind ? row : r));
      setRuleDraft(null);
    } catch (e: any) {
      notify(apiErrorCode(e) || e?.message || 'save failed', { type: 'error' });
    } finally {
      setSavingKind(null);
    }
  };

  const addHoliday = async () => {
    if (!newHoliday.day) return;
    setAddingHoliday(true);
    try {
      await energyHttp.post(`${base}/holidays`, newHoliday);
      notify('ra.notification.updated', { type: 'info', messageArgs: { smart_count: 1 } });
      setNewHoliday({ day: '', name: '', isWorkday: false });
      setHolidayOpen(false);
      load();
    } catch (e: any) {
      const code = apiErrorCode(e);
      notify(code === 'holiday_exists' ? translate('energy.reminders.holidayExists') : (code || e?.message || 'save failed'), { type: 'warning' });
    } finally {
      setAddingHoliday(false);
    }
  };

  const deleteHoliday = async (id: number) => {
    try {
      await energyHttp.delete(`${base}/holidays/${id}`);
      notify('ra.notification.updated', { type: 'info', messageArgs: { smart_count: 1 } });
      load();
    } catch (e: any) {
      notify(apiErrorCode(e) || e?.message || 'delete failed', { type: 'error' });
    }
  };

  const patchSchedule = (patch: any) => setScheduleDraft(row => row && ({ ...row, schedule: { ...row.schedule, ...patch } }));
  const saveSchedule = async (row: any) => {
    setSavingSchedule(row.id);
    try { await energyHttp.put(`${base}/bill-reminder-schedules/${row.id}`, row.schedule);
      setSchedules(rows => rows.map(saved => saved.id === row.id ? { ...saved, schedule: row.schedule } : saved));
      setScheduleDraft(null);
      notify('收單排程已儲存', {type:'info'}); }
    catch(e: any) { notify(apiErrorCode(e) || '儲存失敗，請確認排程欄位', {type:'error'}); }
    finally { setSavingSchedule(null); }
  };
  const kindLabels: Record<string,string> = {rentCalculationReady:'租金可開始計算',rentPaymentDue:'租金預定付款',rentVoucherDue:'租金憑證待補'};
  const numField = (v: number | null) => (v === null || v === undefined ? '' : String(v));
  const parseNum = (s: string): number | null => (s.trim() === '' ? null : Number(s));

  return (
    <EnergyPageFrame orgId={orgId} denied={denied} loading={loading}>
      {/* 卡 20261216-0757（第 2 批）：統一頁首；規則、收單排程、假日表各一張白卡；表格手機卡片列。 */}
      <PageHeader
        testId="reminders-page-header"
        title={translate('energy.reminders.title')}
        subtitle="提醒規則、各案場預期收單排程與假日表。只發系統內通知，不寄信。"
        actions={
          <Tooltip title={translate('ra.action.refresh')}>
            <span><IconButton onClick={load} disabled={loading || !!savingKind || savingSchedule !== null} aria-label={translate('ra.action.refresh')}><RefreshIcon /></IconButton></span>
          </Tooltip>
        }
      />

      <SectionCard sx={{ mb: 2 }} flush testId="reminder-rules" title={translate('energy.reminders.rulesTitle')}>
          <CardTable card={false} minWidth={780} labels={['', translate('energy.reminders.leadDays'), translate('energy.reminders.repeatDays'), translate('energy.reminders.businessDays'), translate('energy.reminders.dayOfMonth'), translate('energy.reminders.enabled'), '']}>
          <Table size="small" data-testid="reminder-rule-table">
            <TableHead>
              <TableRow>
                <TableCell>{translate('energy.reminders.kind')}</TableCell>
                <TableCell>{translate('energy.reminders.leadDays')}</TableCell>
                <TableCell>{translate('energy.reminders.repeatDays')}</TableCell>
                <TableCell>{translate('energy.reminders.businessDays')}</TableCell>
                <TableCell>{translate('energy.reminders.dayOfMonth')}</TableCell>
                <TableCell>{translate('energy.reminders.enabled')}</TableCell>
                <TableCell />
              </TableRow>
            </TableHead>
            <TableBody>
              {rules.length ? rules.map((r) => {
                const isEmpty = r.leadDays === null && r.repeatDays === null && r.dayOfMonth === null && !r.enabled;
                return (
                  <TableRow key={r.kind} data-testid="reminder-rule-row" data-kind={r.kind}>
                    <TableCell>
                      {kindLabels[r.kind] || translate(`energy.calendarKind.${r.kind}`, { _: r.kind })}
                      {isEmpty && (
                        <Typography variant="caption" color="text.secondary" display="block" data-testid="reminder-rule-not-set">
                          （{translate('energy.reminders.notSet')}）
                        </Typography>
                      )}
                    </TableCell>
                    {(['leadDays', 'repeatDays', 'businessDays', 'dayOfMonth', 'enabled'] as const).map(key => {
                      const fixed = r.kind === 'billExpected' && (key === 'dayOfMonth' || key === 'leadDays');
                      const label = translate(`energy.reminders.${key}`);
                      const value = fixed && key === 'dayOfMonth' ? 25 : r[key];
                      if (ruleDraft?.kind !== r.kind || fixed) {
                        return <TableCell key={key}>{typeof value === 'boolean' ? translate(value ? 'ra.boolean.true' : 'ra.boolean.false') : value ?? '—'}</TableCell>;
                      }
                      if (key === 'businessDays' || key === 'enabled') {
                        return <TableCell key={key}><Checkbox disabled={!!savingKind} checked={ruleDraft[key]} inputProps={{ 'aria-label': label }}
                          onChange={e => setRuleDraft({ ...ruleDraft, [key]: e.target.checked })} /></TableCell>;
                      }
                      return <TableCell key={key}><TextField disabled={!!savingKind} size="small" type="number"
                        inputProps={{ 'aria-label': label }} value={numField(ruleDraft[key])} sx={{ width: 85 }}
                        onChange={e => setRuleDraft({ ...ruleDraft, [key]: parseNum(e.target.value) })} /></TableCell>;
                    })}
                    <TableCell>
                      {ruleDraft?.kind === r.kind ? <Stack direction="row" gap={1} flexWrap="wrap">
                        <Button size="small" variant="contained" disabled={!!savingKind} onClick={() => saveRule(ruleDraft)}
                          data-testid={`reminder-rule-save-${r.kind}`}>{translate('energy.reminders.save')}</Button>
                        <Button size="small" disabled={!!savingKind} onClick={() => setRuleDraft(null)}>{translate('ra.action.cancel')}</Button>
                      </Stack> : <Button size="small" variant="outlined" disabled={!!ruleDraft} onClick={() => setRuleDraft({ ...r })}>{translate('ra.action.edit')}</Button>}
                    </TableCell>
                  </TableRow>
                );
              }) : <EmptyRow colSpan={7} loading={loading} />}
            </TableBody>
          </Table>
          </CardTable>
      </SectionCard>

      <SectionCard sx={{mb:2}} testId="reminder-schedules" title="各案場預期收單排程">
        <Typography variant="body2" color="text.secondary" mb={1}>每月 25 日檢查；僅系統內通知、不寄信。請依已確認的收單頻率及帳單期間填寫，未設定案場不自動推定。雙月排程由首次收單月份起算。</Typography>
        {schedules.map(saved => {
          const row = scheduleDraft?.id === saved.id ? scheduleDraft : null;
          const status = saved.schedule.state === 'active' ? '啟用' : saved.schedule.state === 'noExpected' ? '不預期收單' : '未啟用／暫停';
          const interval = saved.schedule.intervalMonths;
          return <Stack key={saved.id} spacing={1} sx={{ py: 1.25, borderBottom: 1, borderColor: 'divider', minWidth: 0 }} data-testid="reminder-schedule-row">
            <Stack direction="row" alignItems="center" flexWrap="wrap" gap={1} sx={{ minWidth: 0 }}>
              <Typography sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{saved.name}</Typography>
              <StatusPill tone={!saved.enabled ? 'muted' : saved.schedule.state === 'active' ? 'ok' : saved.schedule.state === 'noExpected' ? 'muted' : 'wait'}
                label={`${!saved.enabled ? '案場停用，不產生提醒' : status}${saved.schedule.state === 'active' && interval ? ` · 每${interval === 1 ? '' : interval}月` : ''}`} />
              {!row && <Button size="small" variant="outlined" disabled={!!scheduleDraft} onClick={() => setScheduleDraft({ id: saved.id, schedule: { ...saved.schedule } })}>修改排程</Button>}
            </Stack>
            {row && <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap alignItems="baseline" sx={{ '& .MuiTextField-root': { maxWidth: '100%' } }}>
            <TextField disabled={savingSchedule === row.id} select size="small" label="收單狀態" value={row.schedule.state || 'disabled'} onChange={e=>patchSchedule({state:e.target.value})} sx={{minWidth:140}}>
              <MenuItem value="disabled">未啟用／暫停</MenuItem><MenuItem value="active">啟用</MenuItem><MenuItem value="noExpected">不預期收單</MenuItem>
            </TextField>
            <TextField disabled={savingSchedule === row.id} select size="small" required={row.schedule.state === 'active'} label="頻率" value={row.schedule.intervalMonths || ''} onChange={e=>patchSchedule({intervalMonths:Number(e.target.value)})} sx={{minWidth:100}}><MenuItem value={1}>每月</MenuItem><MenuItem value={2}>每兩月</MenuItem></TextField>
            <TextField disabled={savingSchedule === row.id} size="small" type="month" required={row.schedule.state === 'active'} label="首次收單月份" InputLabelProps={{shrink:true}} value={row.schedule.firstDueMonth || ''} onChange={e=>patchSchedule({firstDueMonth:e.target.value})}/>
            <TextField disabled={savingSchedule === row.id} size="small" type="date" required={row.schedule.state === 'active'} label="首次帳單期間起" InputLabelProps={{shrink:true}} value={row.schedule.firstPeriodStart || ''} onChange={e=>patchSchedule({firstPeriodStart:e.target.value})}/>
            <TextField disabled={savingSchedule === row.id} size="small" type="date" required={row.schedule.state === 'active'} label="首次帳單期間迄" InputLabelProps={{shrink:true}} value={row.schedule.firstPeriodEnd || ''} onChange={e=>patchSchedule({firstPeriodEnd:e.target.value})}/>
            <TextField disabled={savingSchedule === row.id} select size="small" label="必須收齊的單據種類" value={row.schedule.expectedDocTypes || []} SelectProps={{multiple:true,displayEmpty:true,renderValue:(selected:any)=>selected.length ? selected.map((t:string)=>translate(`energy.docType.${t}`)).join('、') : '任一有效單據（未限定種類）'}} InputLabelProps={{shrink:true}} onChange={e=>patchSchedule({expectedDocTypes:typeof e.target.value === 'string' ? e.target.value.split(',') : e.target.value})} helperText="多選時每一種都必須收齊；全部取消則不限定種類。" sx={{minWidth:{xs:0,sm:300},width:{xs:'100%',sm:'auto'}}}>
              {[...BILL_DOC_TYPES,'electricityBill','consumptionBill'].map(t=><MenuItem key={t} value={t}>{translate(`energy.docType.${t}`)}</MenuItem>)}
            </TextField>
            <Button variant="contained" onClick={()=>saveSchedule(row)} disabled={savingSchedule===row.id}>儲存排程</Button>
            <Button variant="outlined" disabled={savingSchedule===row.id} onClick={() => setScheduleDraft(null)}>{translate('ra.action.cancel')}</Button>
            </Stack>}
          </Stack>;
        })}
      </SectionCard>
      <SectionCard flush testId="reminder-holidays" title={translate('energy.reminders.holidaysTitle')}>
          <CardTable card={false} labels={[translate('energy.reminders.day'), translate('energy.reminders.name'), translate('energy.reminders.isWorkday'), '']}>
          <Table size="small" data-testid="holiday-table">
            <TableHead>
              <TableRow>
                <TableCell>{translate('energy.reminders.day')}</TableCell>
                <TableCell>{translate('energy.reminders.name')}</TableCell>
                <TableCell>{translate('energy.reminders.isWorkday')}</TableCell>
                <TableCell />
              </TableRow>
            </TableHead>
            <TableBody>
              {holidays.map((h) => (
                <TableRow key={h.id} data-testid="holiday-row">
                  <TableCell sx={{ fontVariantNumeric: 'tabular-nums' }}>{h.day}</TableCell>
                  <TableCell>{h.name || '—'}</TableCell>
                  <TableCell>{h.isWorkday ? translate('ra.boolean.true') : translate('ra.boolean.false')}</TableCell>
                  <TableCell>
                    <IconButton size="small" onClick={() => deleteHoliday(h.id)} data-testid="holiday-delete">
                      <DeleteIcon fontSize="small" />
                    </IconButton>
                  </TableCell>
                </TableRow>
              ))}
              {!holidayOpen ? <TableRow><TableCell colSpan={4}>
                <Button size="small" startIcon={<AddIcon />} onClick={() => setHolidayOpen(true)}>新增假日</Button>
              </TableCell></TableRow> : <TableRow data-testid="holiday-new-row">
                <TableCell>
                  <TextField
                    size="small" type="date" value={newHoliday.day}
                    onChange={(e) => setNewHoliday({ ...newHoliday, day: e.target.value })}
                    required InputLabelProps={{ shrink: true }} inputProps={{ 'aria-label': translate('energy.reminders.day'), 'data-testid': 'holiday-new-day' }}
                  />
                </TableCell>
                <TableCell>
                  <TextField
                    size="small" value={newHoliday.name}
                    onChange={(e) => setNewHoliday({ ...newHoliday, name: e.target.value })}
                    inputProps={{ 'aria-label': translate('energy.reminders.name'), 'data-testid': 'holiday-new-name' }}
                  />
                </TableCell>
                <TableCell align="center">
                  <Checkbox
                    checked={newHoliday.isWorkday}
                    onChange={(e) => setNewHoliday({ ...newHoliday, isWorkday: e.target.checked })}
                    inputProps={{ 'aria-label': translate('energy.reminders.isWorkday') }} data-testid="holiday-new-isworkday"
                  />
                </TableCell>
                <TableCell>
                  <Button size="small" startIcon={<AddIcon />} onClick={addHoliday} disabled={addingHoliday || !newHoliday.day} data-testid="holiday-add">
                    {translate('energy.reminders.add')}
                  </Button>
                  <Button size="small" disabled={addingHoliday} onClick={() => { setHolidayOpen(false); setNewHoliday({ day: '', name: '', isWorkday: false }); }}>
                    {translate('ra.action.cancel')}
                  </Button>
                </TableCell>
              </TableRow>}
            </TableBody>
          </Table>
          </CardTable>
      </SectionCard>
    </EnergyPageFrame>
  );
};

export default ReminderSettingsPage;
