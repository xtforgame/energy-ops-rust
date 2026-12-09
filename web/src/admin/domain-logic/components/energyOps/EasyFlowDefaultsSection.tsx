import * as React from 'react';
import {
  Alert, Box, Card, CardContent, Typography, Stack, Button, TextField,
} from '@mui/material';
import { energyHttp, energyBase } from '@/api/energy';
import { useNotify, useTranslate } from 'react-admin';
import { apiErrorCode } from '../../../dataProvider/apiError';
import { contractOptions, FieldList } from './FieldTierViews';
import { valueState } from './fieldTiers';

/** 卡 20261126-0214：案場層 EasyFlow 預設值（`data.easyflowDefaults`）。
 *  後端只收 9 個 key；`expectedReceiptDays` 是 0～365 的整數，其餘是字串（上限 200 字）。
 *  403（沒有 master:manage）或讀取失敗時整張卡不顯示——不佔案場詳情頁版面。
 *  2026-12-08 欄位分級：這是「④ 長期設定」。預設以摘要呈現並寫明影響範圍；有權者按「編輯案場預設」才開表單。
 *  網址帶 `focus=easyflow-defaults`（電費／租金預覽的「前往案場預設」）時捲到這裡並展開。
 *  卡 20261209-1202 第三輪驗收：預設只顯示一行摘要（已設幾項、有值的欄位、缺幾項）；
 *  「展開全部欄位」才列出 9 欄與影響範圍；「編輯案場預設」照舊貼在標題旁，按下直接開表單。 */
const FIELDS: Array<{ key: string; i18n: string }> = [
  { key: 'companyName', i18n: 'energy.easyflowDefaults.companyName' },
  { key: 'companyCode', i18n: 'energy.easyflowDefaults.companyCode' },
  { key: 'applicant', i18n: 'energy.easyflowDefaults.applicant' },
  { key: 'department', i18n: 'energy.easyflowDefaults.department' },
  { key: 'expectedReceiptDays', i18n: 'energy.easyflowDefaults.expectedReceiptDays' },
  { key: 'paymentMethod', i18n: 'energy.easyflowDefaults.paymentMethod' },
  { key: 'paymentTerms', i18n: 'energy.easyflowDefaults.paymentTerms' },
  { key: 'voucherStatus', i18n: 'energy.easyflowDefaults.voucherStatus' },
  { key: 'contractOption', i18n: 'energy.easyflowDefaults.contractOption' },
];

const EasyFlowDefaultsSection: React.FC<{ orgId?: number | null; stationId: number }> = ({ orgId, stationId }) => {
  const notify = useNotify();
  const translate = useTranslate();
  const base = energyBase(orgId);
  const [values, setValues] = React.useState<Record<string, string>>({});
  const [saved, setSaved] = React.useState<Record<string, string>>({});
  const [canManage, setCanManage] = React.useState(false);
  const [visible, setVisible] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [editing, setEditing] = React.useState(false);
  const [expanded, setExpanded] = React.useState(false);
  const ref = React.useRef<HTMLDivElement>(null);
  const endpoint = `${base}/stations/${stationId}/easyflow-defaults`;
  const fromServer = (data: any) => Object.fromEntries(FIELDS.map((f) => [f.key, data.easyflowDefaults?.[f.key] != null ? String(data.easyflowDefaults[f.key]) : '']));

  const load = React.useCallback(async () => {
    if (!orgId) return;
    try {
      const { data } = await energyHttp.get(endpoint);
      const v = fromServer(data);
      setValues(v); setSaved(v);
      setCanManage(!!data.canManage);
      setVisible(true);
    } catch {
      // 403／讀取失敗：這張卡不是必要區塊，不擋案場詳情頁其他部分。
      setVisible(false);
    }
  }, [orgId, endpoint]);
  React.useEffect(() => { load(); }, [load]);
  React.useEffect(() => {
    if (visible && typeof window !== 'undefined' && window.location.hash.includes('focus=easyflow-defaults')) {
      setExpanded(true);
      ref.current?.scrollIntoView?.({ block: 'center' });
      ref.current?.focus();
    }
  }, [visible]);

  const save = async () => {
    setSaving(true);
    try {
      const body: Record<string, string | number | null> = {};
      for (const f of FIELDS) {
        const raw = values[f.key] ?? '';
        if (f.key === 'expectedReceiptDays') {
          body[f.key] = raw.trim() === '' ? null : Number(raw);
        } else {
          body[f.key] = raw.trim() === '' ? null : raw;
        }
      }
      const { data } = await energyHttp.put(endpoint, body);
      const v = fromServer(data);
      setValues(v); setSaved(v); setEditing(false);
      notify('ra.notification.updated', { type: 'info', messageArgs: { smart_count: 1 } });
    } catch (e: any) {
      notify(apiErrorCode(e) || e?.message || 'save failed', { type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  if (!visible) return null;
  const rows = FIELDS.map((f) => ({ key: f.key, label: translate(f.i18n), value: saved[f.key] || null, state: valueState(saved[f.key]) }));
  const setCount = rows.filter((r) => r.value).length;
  const setRows = rows.filter((r) => r.value);
  const missing = rows.length - setCount;
  const open = expanded || editing;
  return (
    <Card sx={{ mb: 2 }} data-testid="easyflow-defaults-section" id="easyflow-defaults" ref={ref} tabIndex={-1}>
      <CardContent>
        <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1} sx={{ flexWrap: 'wrap', mb: 1 }}>
          <Typography variant="subtitle1" component="h2">{translate('energy.easyflowDefaults.title')}（已設定 {setCount}／{FIELDS.length}）</Typography>
          {canManage && !editing && <Button size="small" variant="outlined" onClick={() => setEditing(true)} data-testid="easyflow-defaults-edit">編輯案場預設</Button>}
        </Stack>
        {/* 一行摘要：已設的欄位列出值，其餘只說缺幾項（全空時不列九次「未提供」）。 */}
        {!editing && (
          <Stack direction="row" columnGap={1.5} rowGap={0.5} flexWrap="wrap" alignItems="center" data-testid="easyflow-defaults-line">
            <Typography variant="body2" component="span">
              {setRows.length ? setRows.map((r) => `${r.label} ${r.value}`).join('・') : '尚未設定任何預設'}
              {missing > 0 && setRows.length > 0 ? `；其餘 ${missing} 項未設定` : ''}
              {missing === 0 ? '（9 項都已設定）' : setRows.length === 0 ? `（${missing} 項都未設定，開單時改用系統規則或由承辦填寫）` : ''}
            </Typography>
            <Button size="small" sx={{ px: 0.5 }} onClick={() => setExpanded((x) => !x)} aria-expanded={expanded} aria-controls="easyflow-defaults-detail" data-testid="easyflow-defaults-toggle">
              {expanded ? '收合' : '展開全部欄位'}
            </Button>
          </Stack>
        )}
        {open && (
          <Typography variant="body2" color="text.secondary" sx={{ my: 1.5 }}>
            影響範圍：本案場之後開啟的電費 EasyFlow 申請與各期租金付款申請，會自動帶入這些值；已存的本次／本期修改優先，不會被覆蓋。未設定的欄位改用系統規則或留待承辦填寫。
          </Typography>
        )}
        {!editing && expanded && <Box id="easyflow-defaults-detail"><FieldList rows={rows} testId="easyflow-defaults-summary" /></Box>}
        {editing && (
          <>
            <Alert severity="info" sx={{ mb: 2 }}>這裡修改的是長期預設，不是某一張單據；儲存後已確認的申請會提示需重新核對。</Alert>
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', md: '1fr 1fr 1fr' }, gap: 1.5 }}>
              {FIELDS.map((f) => (
                <TextField
                  key={f.key}
                  variant="standard"
                  select={f.key === 'contractOption'}
                  slotProps={{ select: { native: true }, inputLabel: { shrink: true } }}
                  label={translate(f.i18n)}
                  value={values[f.key] ?? ''}
                  disabled={saving}
                  type={f.key === 'expectedReceiptDays' ? 'number' : 'text'}
                  inputProps={f.key === 'expectedReceiptDays' ? { min: 0, max: 365 } : undefined}
                  onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
                  data-testid={`easyflow-defaults-${f.key}`}
                  size="small"
                  fullWidth
                >
                  {f.key === 'contractOption' && [
                    <option key="" value="">—</option>,
                    ...contractOptions(saved.contractOption).map(value => <option key={value} value={value}>{value}</option>),
                  ]}
                </TextField>
              ))}
            </Box>
            <Stack direction="row" justifyContent="flex-end" spacing={1} mt={2}>
              <Button onClick={() => { setValues(saved); setEditing(false); }} disabled={saving}>取消</Button>
              <Button variant="contained" onClick={save} disabled={saving} data-testid="easyflow-defaults-save">
                {translate('ra.action.save')}
              </Button>
            </Stack>
          </>
        )}
      </CardContent>
    </Card>
  );
};

export default EasyFlowDefaultsSection;
