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
 *  網址帶 `focus=easyflow-defaults`（電費／租金預覽的「前往案場預設」）時捲到這裡。 */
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
  return (
    <Card sx={{ mb: 2 }} data-testid="easyflow-defaults-section" id="easyflow-defaults" ref={ref} tabIndex={-1}>
      <CardContent>
        <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1} sx={{ flexWrap: 'wrap', mb: 1 }}>
          <Typography variant="subtitle1" component="h2">{translate('energy.easyflowDefaults.title')}（已設定 {setCount}／{FIELDS.length}）</Typography>
          {canManage && !editing && <Button size="small" variant="outlined" onClick={() => setEditing(true)} data-testid="easyflow-defaults-edit">編輯案場預設</Button>}
        </Stack>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          影響範圍：本案場之後開啟的電費 EasyFlow 申請與各期租金付款申請，會自動帶入這些值；已存的本次／本期修改優先，不會被覆蓋。未設定的欄位改用系統規則或留待承辦填寫。
        </Typography>
        {!editing && <FieldList rows={rows} testId="easyflow-defaults-summary" />}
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
