import {ContractBatch} from './ContractBatch';
import { RuleCatalogue, type Entry, related, formula } from './RuleCatalogue';
import { taiwanToday } from './calendarModel';
import { FormDisclosure } from './FieldTierViews';
import * as React from 'react';
import {
  Box, Typography, Table, TableHead, TableBody, TableRow, TableCell,
  Stack, Tooltip, IconButton, TextField, Button, Dialog, DialogTitle, DialogContent, DialogActions,
  MenuItem, Select, InputLabel, FormControl, Autocomplete, List, ListItem, ListItemText,
} from '@mui/material';
import RefreshIcon from '@mui/icons-material/Refresh';
import AddIcon from '@mui/icons-material/Add';
import UploadFileIcon from '@mui/icons-material/UploadFile';
import { energyHttp, energyBase, attachmentDownloadUrl } from '@/api/energy';
import { useNotify, useTranslate } from 'react-admin';
import { useSelection } from '@/platform/selection/store';
import { apiErrorCode } from '../../../dataProvider/apiError';
import { EnergyPageFrame, EmptyRow, useCanManageMasters } from './shared';
import { BILL_CODE_NAMES, RENT_CALC_CODE_NAMES, RENT_PAY_CODE_NAMES } from './contractCodes';
import { CardTable, CodeChip, FilterPills, OutlinedFields, PageHeader, StatusPill } from './uiKit';

/** 卡 20261118-0810-a2 小修（照卡 A commit fdbc0db 的寫法）：附件上傳時間存的是 UTC ISO 字串，
 *  直接印出來給人看會變成 UTC，要轉成本地時間。後端存的 UTC 不動，只管顯示這一層。 */
function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function localDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

interface ContractRow {
  id: number; contractNo: string; contractType: string | null; landownerId: number | null; landownerName: string | null;
  landowners: Array<{ id: number; name: string | null }>;
  stations: Array<{ id: number; name: string }>; signedOn: string | null; validFrom: string; validTo: string | null;
  renewalRemindOn: string | null; termsVersion: string | null; paymentFrequency: string | null; paymentTerms: string | null;
  stage: string; attachmentCount: number;
  billCodes: string[]; rentCalcCode: string | null; rentPayCode: string | null;
}

interface WorkflowBinding {
  stationId: number; stationName: string; code: string; docType: string; workflowKey: string;
  result: 'created' | 'alreadyBound' | 'noMeter' | 'notInstalled';
}

/** 卡 20261216-0757：效期（前端依今天算，不改端點）。 */
type Validity = 'active' | 'future' | 'expired';
const VALIDITY_LABEL: Record<Validity, string> = { active: '生效中', future: '尚未生效', expired: '已到期' };

const BILL_CODES = Object.keys(BILL_CODE_NAMES);
const RENT_CALC_CODES = Object.keys(RENT_CALC_CODE_NAMES);
const RENT_PAY_CODES = Object.keys(RENT_PAY_CODE_NAMES);

interface AttachmentRow {
  id: number; originalFilename: string; size: number; uploadedAt: string;
}

const CONTRACT_TYPE_SUGGESTIONS = ['土地租賃', '屋頂租賃', '綠電', '維運'];
const PAYMENT_FREQUENCIES = ['monthly', 'bimonthly', 'quarterly', 'semiannual', 'annual', 'other'];

interface FormState {
  id?: number;
  contractNo: string; contractType: string; landownerIds: number[]; stationIds: number[];
  signedOn: string; validFrom: string; validTo: string; renewalRemindOn: string;
  termsVersion: string; paymentFrequency: string; paymentTerms: string;
  billCodes: string[]; rentCalcCode: string; rentPayCode: string;
}

const emptyForm: FormState = {
  contractNo: '', contractType: '', landownerIds: [], stationIds: [],
  signedOn: '', validFrom: '', validTo: '', renewalRemindOn: '', termsVersion: '', paymentFrequency: '', paymentTerms: '',
  billCodes: [], rentCalcCode: '', rentPayCode: '',
};

/**
 * 卡 20261118-0810-a2 S1／S2：合約清單＋新增編輯＋合約檔上傳（照 `LandownersPage.tsx` 抄）。
 */
const ContractsPage: React.FC = () => {
  const notify = useNotify();
  const translate = useTranslate();
  const orgId = useSelection()?.organizationId;
  const canManage = useCanManageMasters();
  const base = energyBase(orgId);

  const [loading, setLoading] = React.useState(false);
  const [denied, setDenied] = React.useState(false);
  const [rows, setRows] = React.useState<ContractRow[]>([]);
  const [keyword, setKeyword] = React.useState('');
  const [validity, setValidity] = React.useState<Validity | 'all'>('all');
  const [landowners, setLandowners] = React.useState<Array<{ id: number; name: string }>>([]);
  const [stations, setStations] = React.useState<Array<{ id: number; name: string }>>([]);
  const [open, setOpen] = React.useState(false);
  const [form, setForm] = React.useState<FormState>(emptyForm);
  const [saving, setSaving] = React.useState(false);
  const [attachments, setAttachments] = React.useState<AttachmentRow[]>([]);
  const [uploading, setUploading] = React.useState(false);
  const fileRef = React.useRef<HTMLInputElement>(null);

  const [entries, setEntries] = React.useState<Entry[]>([]);
  const [issue, setIssue] = React.useState('');
  const request = React.useRef(0);
  const load = React.useCallback(async () => {
    const ticket = ++request.current;
    if (!orgId) { setRows([]); setEntries([]); setDenied(false); return; }
    setLoading(true); setDenied(false); setIssue('');
    try {
      const all = new Map<number,ContractRow>();
      for (let offset = 0; ; offset += 200) {
        const {data} = await energyHttp.get(base+'/contracts',{params:{limit:200,offset}});
        if (ticket !== request.current) return;
        if (!Array.isArray(data)) throw Error('合約清單格式異常');
        const count=all.size;
        for (const row of data) all.set(row.id,row);
        if (data.length < 200) break;
        if (all.size===count) throw Error('合約分頁未更新');
      }
      setRows([...all.values()]);
      try {
        const {data}=await energyHttp.get(base+'/rule-catalogue');
        if(ticket!==request.current)return;
        if(!Array.isArray(data)) throw Error();
        setEntries(data);
      } catch {if(ticket===request.current){setEntries([]);setIssue('租金規則及持有公司載入失敗，請重新整理。');}}
    } catch (e: any) {
      if(ticket!==request.current)return;
      setRows([]);setEntries([]);setIssue('合約載入失敗，請重新整理。');
      if (e?.response?.status === 403) setDenied(true);
      else notify(apiErrorCode(e) || e?.message || 'load failed', { type: 'error' });
    } finally {if(ticket===request.current)setLoading(false);}
  }, [orgId, base, notify]);
  React.useEffect(()=>{setRows([]);setEntries([]);setOpen(false);return ()=>{request.current++;};},[base]);

  const loadOptions = React.useCallback(async () => {
    if (!orgId) return;
    try {
      const [lo, st] = await Promise.all([
        energyHttp.get(`${base}/landowners`),
        energyHttp.get(`${base}/station-list`),
      ]);
      setLandowners(Array.isArray(lo.data) ? lo.data : []);
      setStations(Array.isArray(st.data) ? st.data : []);
    } catch { /* 下拉抓不到就留空，不擋主畫面 */ }
  }, [orgId, base]);

  React.useEffect(() => { load(); }, [load]);
  React.useEffect(() => { loadOptions(); }, [loadOptions]);

  const loadAttachments = React.useCallback(async (contractId: number) => {
    try {
      const { data } = await energyHttp.get(`${base}/contracts/${contractId}/attachments`);
      setAttachments(Array.isArray(data) ? data : []);
    } catch {
      setAttachments([]);
    }
  }, [base]);

  const openCreate = () => { setForm(emptyForm); setAttachments([]); setOpen(true); };
  const openEdit = (r: ContractRow) => {
    setForm({
      id: r.id, contractNo: r.contractNo, contractType: r.contractType ?? '',
      landownerIds: r.landowners?.length ? r.landowners.map((l) => l.id) : (r.landownerId ? [r.landownerId] : []),
      stationIds: r.stations.map((s) => s.id), signedOn: r.signedOn ?? '', validFrom: r.validFrom, validTo: r.validTo ?? '',
      renewalRemindOn: r.renewalRemindOn ?? '', termsVersion: r.termsVersion ?? '',
      paymentFrequency: r.paymentFrequency ?? '', paymentTerms: r.paymentTerms ?? '',
      billCodes: r.billCodes ?? [], rentCalcCode: r.rentCalcCode ?? '', rentPayCode: r.rentPayCode ?? '',
    });
    loadAttachments(r.id);
    setOpen(true);
  };

  /** 使用者 2026-11-25：存檔時依代號建工作流綁定，結果用一句話告訴使用者；noMeter／notInstalled 不算錯誤。 */
  const summarizeBindings = (bindings: WorkflowBinding[]): string => {
    const created = bindings.filter((b) => b.result === 'created');
    const noMeterStationIds = new Set(bindings.filter((b) => b.result === 'noMeter').map((b) => b.stationId));
    const parts: string[] = [];
    if (created.length) {
      const names = Array.from(new Set(created.map((b) => b.stationName)));
      const label = names.length === 1 ? names[0] : `${names.length} 個案場`;
      parts.push(translate('energy.contracts.bindingsCreated', { smart_count: created.length, station: label, count: created.length }));
    }
    if (noMeterStationIds.size) {
      parts.push(translate('energy.contracts.bindingsNoMeter', { smart_count: noMeterStationIds.size, count: noMeterStationIds.size }));
    }
    return parts.join('；');
  };

  const save = async () => {
    if (!orgId) return;
    setSaving(true);
    try {
      const body: Record<string, unknown> = {
        contractNo: form.contractNo, contractType: form.contractType || undefined,
        landownerIds: form.landownerIds, stationIds: form.stationIds,
        signedOn: form.signedOn || undefined, validFrom: form.validFrom, validTo: form.validTo || undefined,
        renewalRemindOn: form.renewalRemindOn || undefined, termsVersion: form.termsVersion || undefined,
        paymentFrequency: form.paymentFrequency || undefined, paymentTerms: form.paymentTerms || undefined,
        billCodes: form.billCodes, rentCalcCode: form.rentCalcCode || undefined, rentPayCode: form.rentPayCode || undefined,
      };
      const { data } = form.id ? await energyHttp.patch(`${base}/contracts/${form.id}`, body) : await energyHttp.post(`${base}/contracts`, body);
      // 使用者 2026-11-25：存檔結果用一句話告訴使用者；react-admin 一次只顯示一則通知，
      // 兩則連著發第二則會被排到第一則消失（約 4 秒）後才出現，使用者看不到——改成只發一則。
      const summary = summarizeBindings(Array.isArray(data?.workflowBindings) ? data.workflowBindings : []);
      notify(summary || 'ra.notification.updated', { type: 'info', messageArgs: { smart_count: 1 } });
      if (!form.id && data?.id) {
        setForm(previous => ({...previous, id:data.id}));
        setAttachments([]);
      } else setOpen(false);
      load();
    } catch (e: any) {
      notify(apiErrorCode(e) || e?.message || 'save failed', { type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const upload = async (file: File) => {
    if (!form.id) return;
    setUploading(true);
    try {
      const data = new FormData();
      data.append('file', file, file.name);
      await energyHttp.post(`${base}/contracts/${form.id}/attachments`, data);
      notify('ra.notification.updated', { type: 'info', messageArgs: { smart_count: 1 } });
      await loadAttachments(form.id);
      load();
    } catch (e: any) {
      notify(apiErrorCode(e) || e?.message || 'upload failed', { type: 'error' });
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const today = taiwanToday();
  const ownersFor=(c:ContractRow)=>[...new Set(entries.filter(e=>c.stations.some(st=>st.id===e.sid)).map(e=>e.spv).filter(Boolean))].join('、');
  const namesFor=(c:ContractRow)=>[...new Set(entries.filter(e=>e.rule&&related(e,c)).map(e=>e.alias||e.rule?.ruleName||formula(e.rule!)))].join('、');
  const matches=(c:ContractRow)=>!keyword.trim()||[c.contractNo,c.landownerName,...(c.landowners??[]).map(l=>l.name),...c.stations.map(st=>st.name),ownersFor(c),namesFor(c),c.contractType,c.rentCalcCode,c.rentPayCode,c.paymentTerms].join(' ').toLowerCase().includes(keyword.trim().toLowerCase());
  const validityOf = (r: ContractRow): Validity => (r.validFrom && r.validFrom > today ? 'future' : r.validTo && r.validTo < today ? 'expired' : 'active');
  const vcount = { active: 0, future: 0, expired: 0 } as Record<Validity, number>;
  rows.forEach((r) => { vcount[validityOf(r)] += 1; });
  const shown = rows.filter((r) => matches(r) && (validity === 'all' || validityOf(r) === validity));

  return (
    <EnergyPageFrame orgId={orgId} denied={denied} loading={loading}>
      {/* 卡 20261216-0757（第 2 批）：統一頁首（新增在右上）；搜尋圓角外框＋效期膠囊；
          代號改標章（E／R／RP，滑過看名稱）、階段與效期用狀態膠囊；表格白卡＋手機卡片列。 */}
      <PageHeader
        testId="contract-page-header"
        title={translate('energy.contracts.title')}
        subtitle={`共 ${rows.length} 份・生效中 ${vcount.active}${vcount.expired ? `・已到期 ${vcount.expired}` : ''}`}
        actions={<>
          <Tooltip title={translate('ra.action.refresh')}>
            <span><IconButton onClick={load} disabled={loading} aria-label={translate('ra.action.refresh')}><RefreshIcon /></IconButton></span>
          </Tooltip>
          {canManage && !issue && rows.length>0 && <ContractBatch key={base} base={base} rows={rows} reload={load}/>}
          {canManage ? (
            <Button variant="contained" startIcon={<AddIcon />} onClick={openCreate} data-testid="contract-new">
              {translate('energy.contracts.newContract')}
            </Button>
          ) : (
            <Typography variant="body2" color="text.secondary" data-testid="contract-no-manage-note">新增或修改合約要有主檔維護權限（目前是系統管理員）。</Typography>
          )}
        </>}
      />
      {issue ? <Typography color="error">{issue}</Typography> : orgId && !loading && !denied && <RuleCatalogue key={base} org={Number(orgId)} base={base} rows={rows} entries={entries} open={openEdit} manage={canManage} reload={load}/>}
      <OutlinedFields>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1.5, mb: 1.5, minWidth: 0 }}>
          <TextField
            sx={{ width: { xs: '100%', sm: 280 } }}
            label={translate('energy.contracts.search')} helperText="可查案場、持有公司及規則名稱"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            inputProps={{ 'data-testid': 'contract-search' }}
          />
          <Box sx={{ minWidth: 0, flex: '1 1 300px' }}>
            <FilterPills<Validity | 'all'>
              value={validity} onChange={setValidity} testId="contract-validity-filter"
              options={[
                { key: 'all', label: '全部', count: rows.length, testId: 'contract-validity-all' },
                { key: 'active', label: '生效中', count: vcount.active, testId: 'contract-validity-active' },
                { key: 'future', label: '尚未生效', count: vcount.future, testId: 'contract-validity-future' },
                { key: 'expired', label: '已到期', count: vcount.expired, testId: 'contract-validity-expired' },
              ]}
            />
          </Box>
        </Box>
      </OutlinedFields>

      <CardTable testId="contract-list" minWidth={1080} labels={['', translate('energy.contracts.type'), translate('energy.contracts.landowner'), translate('energy.contracts.stations'), '期間', translate('energy.contracts.renewalRemindOn'), translate('energy.contracts.paymentFrequency'), translate('energy.contracts.codes'), translate('energy.contracts.attachmentCount'), '']}>
          <Table size="small" data-testid="contract-list-table">
            <TableHead>
              <TableRow>
                <TableCell>{translate('energy.contracts.no')}</TableCell>
                <TableCell>{translate('energy.contracts.type')}</TableCell>
                <TableCell>{translate('energy.contracts.landowner')}</TableCell>
                <TableCell>{translate('energy.contracts.stations')}</TableCell>
                {/* 簽約日、生效起迄合成一格「期間」（資訊不少：簽約日印在第二行）。 */}
                <TableCell>{translate('energy.stations.validFrom')}～{translate('energy.stations.validTo')}</TableCell>
                <TableCell>{translate('energy.contracts.renewalRemindOn')}</TableCell>
                <TableCell>{translate('energy.contracts.paymentFrequency')}</TableCell>
                <TableCell>{translate('energy.contracts.codes')}</TableCell>
                <TableCell align="right">{translate('energy.contracts.attachmentCount')}</TableCell>
                <TableCell />
              </TableRow>
            </TableHead>
            <TableBody>
              {shown.length ? shown.map((r) => {
                const v = validityOf(r);
                return (
                <TableRow key={r.id} hover data-testid="contract-row" data-validity={v}>
                  <TableCell>
                    <Typography variant="body2" fontWeight={600} sx={{ overflowWrap: 'anywhere', whiteSpace: { md: 'nowrap' } }}>{r.contractNo}</Typography>
                    <Box sx={{ mt: 0.5 }}><StatusPill testId="contract-validity" tone={v === 'active' ? 'ok' : v === 'future' ? 'wait' : 'muted'} label={VALIDITY_LABEL[v]} /></Box>
                  </TableCell>
                  <TableCell>{r.contractType || '合約類型待補'}</TableCell>
                  <TableCell sx={{ overflowWrap: 'anywhere' }}>{(r.landowners?.length ? r.landowners.map((l) => l.name).join('、') : r.landownerName) || '—'}</TableCell>
                  <TableCell sx={{ overflowWrap: 'anywhere' }}>{r.stations.map((s) => s.name).join('、') || '—'}
                    <Typography variant="body2">持有公司　{ownersFor(r)||'待確認'}</Typography>
                    <Typography variant="body2" color="text.secondary">{r.rentCalcCode && RENT_CALC_CODE_NAMES[r.rentCalcCode]}</Typography>
                    {(namesFor(r)||r.paymentTerms)&&<Typography variant="body2">{namesFor(r)}<br/>{r.paymentTerms}</Typography>}
                  </TableCell>
                  <TableCell sx={{ whiteSpace: { md: 'nowrap' }, fontVariantNumeric: 'tabular-nums' }}>
                    <Box>{r.validFrom}～{r.validTo || '—'}</Box>
                    <Typography variant="caption" color="text.secondary">{translate('energy.contracts.signedOn')} {r.signedOn || '—'}</Typography>
                  </TableCell>
                  <TableCell sx={{ fontVariantNumeric: 'tabular-nums' }}>{r.renewalRemindOn || '—'}</TableCell>
                  <TableCell>{r.paymentFrequency ? translate(`energy.paymentFrequency.${r.paymentFrequency}`) : '週期待補'}<br/>{r.rentPayCode&&RENT_PAY_CODE_NAMES[r.rentPayCode]}</TableCell>
                  <TableCell data-testid="contract-codes" data-codes={[r.billCodes?.join('、'), r.rentCalcCode, r.rentPayCode].filter(Boolean).join('／')}>
                    {(r.billCodes?.length || r.rentCalcCode || r.rentPayCode) ? (
                      <Stack direction="row" gap={0.5} flexWrap="wrap">
                        {(r.billCodes ?? []).map((c) => <CodeChip key={c} code={c} hint={BILL_CODE_NAMES[c]} testId="contract-code-bill" />)}
                        {r.rentCalcCode && <CodeChip code={r.rentCalcCode} hint={RENT_CALC_CODE_NAMES[r.rentCalcCode]} testId="contract-code-rent" />}
                        {r.rentPayCode && <CodeChip code={r.rentPayCode} hint={RENT_PAY_CODE_NAMES[r.rentPayCode]} testId="contract-code-pay" />}
                      </Stack>
                    ) : '—'}
                  </TableCell>
                  <TableCell align="right" data-testid="contract-attachment-count">{r.attachmentCount}</TableCell>
                  <TableCell>
                    <Button size="small" variant="outlined" onClick={() => openEdit(r)} data-testid="contract-edit">
                      {canManage ? translate('ra.action.edit') : translate('ra.action.show')}
                    </Button>
                  </TableCell>
                </TableRow>
                );
              }) : <EmptyRow colSpan={10} loading={loading} />}
            </TableBody>
          </Table>
      </CardTable>

      <Dialog open={open} onClose={() => setOpen(false)} fullWidth maxWidth="sm" data-testid="contract-form-dialog">
        <DialogTitle>{form.id ? translate('ra.action.edit') : translate('energy.contracts.newContract')}</DialogTitle>
        <DialogContent>
          <Stack gap={2} mt={1}>
            <Typography variant="body2" color="text.secondary">標 * 為必填；其餘可先留空，之後再補。</Typography>
            <TextField label={translate('energy.contracts.no')} value={form.contractNo} onChange={(e) => setForm({ ...form, contractNo: e.target.value })} data-testid="contract-form-no" required />
            <Stack direction={{ xs: 'column', sm: 'row' }} gap={2}>
              <TextField
                fullWidth label={translate('energy.stations.validFrom')} type="date" value={form.validFrom}
                onChange={(e) => setForm({ ...form, validFrom: e.target.value })} InputLabelProps={{ shrink: true }} data-testid="contract-form-validfrom" required
              />
              <TextField
                fullWidth label={translate('energy.stations.validTo')} type="date" value={form.validTo}
                onChange={(e) => setForm({ ...form, validTo: e.target.value })} InputLabelProps={{ shrink: true }} data-testid="contract-form-validto"
              />
            </Stack>
            <FormControl fullWidth data-testid="contract-form-landowner">
              <InputLabel id="contract-form-landowner-label">{translate('energy.contracts.landowners')}</InputLabel>
              <Select labelId="contract-form-landowner-label"
                multiple
                label={translate('energy.contracts.landowners')}
                value={form.landownerIds}
                onChange={(e) => setForm({ ...form, landownerIds: (e.target.value as number[]) })}
                renderValue={(ids) => landowners.filter((l) => (ids as number[]).includes(l.id)).map((l) => l.name).join('、')}
              >
                {landowners.map((l) => <MenuItem key={l.id} value={l.id}>{l.name}</MenuItem>)}
              </Select>
            </FormControl>
            <FormControl fullWidth data-testid="contract-form-stations">
              <InputLabel id="contract-form-stations-label">{translate('energy.contracts.stations')}</InputLabel>
              <Select labelId="contract-form-stations-label"
                multiple
                label={translate('energy.contracts.stations')}
                value={form.stationIds}
                onChange={(e) => setForm({ ...form, stationIds: (e.target.value as number[]) })}
                renderValue={(ids) => stations.filter((s) => (ids as number[]).includes(s.id)).map((s) => s.name).join('、')}
              >
                {stations.map((s) => <MenuItem key={s.id} value={s.id}>{s.name}</MenuItem>)}
              </Select>
            </FormControl>

            <FormDisclosure
              title="合約內容"
              testId="contract-form-terms-section"
              summary={[
                form.contractType,
                form.signedOn && `${translate('energy.contracts.signedOn')} ${form.signedOn}`,
                form.renewalRemindOn && `${translate('energy.contracts.renewalRemindOn')} ${form.renewalRemindOn}`,
                form.termsVersion && `${translate('energy.contracts.termsVersion')} ${form.termsVersion}`,
              ].filter(Boolean).join('・') || '未填'}
            >
              <Autocomplete
                freeSolo
                options={CONTRACT_TYPE_SUGGESTIONS}
                value={form.contractType}
                onInputChange={(_, v) => setForm({ ...form, contractType: v })}
                renderInput={(params) => <TextField {...params} label={translate('energy.contracts.type')} data-testid="contract-form-type" />}
              />
              <Stack direction={{ xs: 'column', sm: 'row' }} gap={2}>
                <TextField
                  fullWidth label={translate('energy.contracts.signedOn')} type="date" value={form.signedOn}
                  onChange={(e) => setForm({ ...form, signedOn: e.target.value })} InputLabelProps={{ shrink: true }} data-testid="contract-form-signedon"
                />
                <TextField
                  fullWidth label={translate('energy.contracts.renewalRemindOn')} type="date" value={form.renewalRemindOn}
                  onChange={(e) => setForm({ ...form, renewalRemindOn: e.target.value })} InputLabelProps={{ shrink: true }} data-testid="contract-form-renewal"
                />
              </Stack>
              <TextField label={translate('energy.contracts.termsVersion')} value={form.termsVersion} onChange={(e) => setForm({ ...form, termsVersion: e.target.value })} data-testid="contract-form-termsversion" />
            </FormDisclosure>

            <FormDisclosure
              title="付款條件與流程代號"
              testId="contract-form-payment-section"
              summary={[
                form.paymentFrequency && translate(`energy.paymentFrequency.${form.paymentFrequency}`),
                form.billCodes.join('、'),
                form.rentCalcCode && `${form.rentCalcCode} ${RENT_CALC_CODE_NAMES[form.rentCalcCode] ?? ''}`.trim(),
                form.rentPayCode && `${form.rentPayCode} ${RENT_PAY_CODE_NAMES[form.rentPayCode] ?? ''}`.trim(),
                form.paymentTerms && `${translate('energy.contracts.paymentTerms')}：${form.paymentTerms.length > 20 ? `${form.paymentTerms.slice(0, 20)}…` : form.paymentTerms}`,
              ].filter(Boolean).join('・') || '未填'}
            >
              <Typography variant="body2" color="text.secondary">代號決定存檔時要替關聯案場建立哪些工作流；租金比例或金額仍在案場頁的租金規則填寫。</Typography>
              <FormControl fullWidth data-testid="contract-form-billcodes">
              <InputLabel id="contract-form-billcodes-label">{translate('energy.contracts.billCodes')}</InputLabel>
                <Select labelId="contract-form-billcodes-label"
                  multiple
                  label={translate('energy.contracts.billCodes')}
                  value={form.billCodes}
                  onChange={(e) => setForm({ ...form, billCodes: (e.target.value as string[]) })}
                  renderValue={(codes) => (codes as string[]).join('、')}
                >
                  {BILL_CODES.map((c) => <MenuItem key={c} value={c}>{`${c} ${BILL_CODE_NAMES[c]}`}</MenuItem>)}
                </Select>
              </FormControl>
              <FormControl fullWidth data-testid="contract-form-rentcalc">
                <InputLabel id="contract-form-rentcalc-label">{translate('energy.contracts.rentCalcCode')}</InputLabel>
                <Select labelId="contract-form-rentcalc-label"
                  label={translate('energy.contracts.rentCalcCode')}
                  value={form.rentCalcCode}
                  onChange={(e) => setForm({ ...form, rentCalcCode: e.target.value })}
                >
                  <MenuItem value="">—</MenuItem>
                  {RENT_CALC_CODES.map((c) => <MenuItem key={c} value={c}>{`${c} ${RENT_CALC_CODE_NAMES[c]}`}</MenuItem>)}
                </Select>
              </FormControl>
              <FormControl fullWidth data-testid="contract-form-rentpay">
                <InputLabel id="contract-form-rentpay-label">{translate('energy.contracts.rentPayCode')}</InputLabel>
                <Select labelId="contract-form-rentpay-label"
                  label={translate('energy.contracts.rentPayCode')}
                  value={form.rentPayCode}
                  onChange={(e) => setForm({ ...form, rentPayCode: e.target.value })}
                >
                  <MenuItem value="">—</MenuItem>
                  {RENT_PAY_CODES.map((c) => <MenuItem key={c} value={c}>{`${c} ${RENT_PAY_CODE_NAMES[c]}`}</MenuItem>)}
                </Select>
              </FormControl>
              <FormControl fullWidth data-testid="contract-form-paymentfrequency">
                <InputLabel id="contract-form-paymentfrequency-label">{translate('energy.contracts.paymentFrequency')}</InputLabel>
                <Select labelId="contract-form-paymentfrequency-label"
                  label={translate('energy.contracts.paymentFrequency')}
                  value={form.paymentFrequency}
                  onChange={(e) => setForm({ ...form, paymentFrequency: e.target.value })}
                >
                  <MenuItem value="">—</MenuItem>
                  {PAYMENT_FREQUENCIES.map((f) => <MenuItem key={f} value={f}>{translate(`energy.paymentFrequency.${f}`)}</MenuItem>)}
                </Select>
              </FormControl>
              <TextField
                label={translate('energy.contracts.paymentTerms')} value={form.paymentTerms}
                onChange={(e) => setForm({ ...form, paymentTerms: e.target.value })} multiline minRows={2} data-testid="contract-form-paymentterms"
              />
            </FormDisclosure>

            {!form.id && <Typography variant="body2" color="text.secondary">先儲存合約主檔，接著可直接在此上傳租約與租金頁。案場、地主及計算規則可分步建立，不必先提供整批資料。</Typography>}
            {form.id && (
              <>
                <Stack direction="row" alignItems="center" justifyContent="space-between" gap={1} flexWrap="wrap">
                  <Typography fontWeight={600}>{translate('energy.contracts.attachments')}（{attachments.length}）</Typography>
                  <Button
                    size="small"
                    variant="outlined"
                    component="label"
                    startIcon={<UploadFileIcon />}
                    disabled={uploading}
                    data-testid="contract-attachment-upload"
                  >
                    {translate('energy.contracts.uploadAttachment')}
                    <input
                      ref={fileRef}
                      type="file"
                      hidden
                      onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f); }}
                    />
                  </Button>
                </Stack>
                <List dense disablePadding data-testid="contract-attachment-list">
                  {attachments.length ? attachments.map((a) => (
                    <ListItem
                      key={a.id}
                      secondaryAction={
                        <Button size="small" href={attachmentDownloadUrl(a.id, orgId)} data-testid="contract-attachment-download">
                          {translate('energy.contracts.download')}
                        </Button>
                      }
                    >
                      <ListItemText primary={a.originalFilename} secondary={`${a.size} bytes · ${localDateTime(a.uploadedAt)}`} />
                    </ListItem>
                  )) : (
                    <Typography variant="body2" color="text.secondary">{translate('energy.contracts.noAttachments')}</Typography>
                  )}
                </List>
              </>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)}>{translate('ra.action.cancel')}</Button>
          {canManage && <Button variant="contained" onClick={save} disabled={saving || !form.contractNo || !form.validFrom} data-testid="contract-form-save">
            {translate('ra.action.save')}
          </Button>}
        </DialogActions>
      </Dialog>
    </EnergyPageFrame>
  );
};

export default ContractsPage;
