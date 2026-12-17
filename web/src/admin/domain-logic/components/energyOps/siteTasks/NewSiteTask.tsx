import * as React from 'react';
import { Box, MenuItem, TextField } from '@mui/material';
import { energyHttp } from '@/api/energy';
import { TaskShell, apiMessage } from './TaskShell';
import { METER_DUPLICATE, METER_HELPER, meterError } from '../meterEntry';

const SITE_TYPES: Record<string, string> = { fishery: '漁電共生', water: '水面型', rooftop: '屋頂型', ground: '地面型（L）' };

/**
 * 首次建檔第 1 步：只建案場（名稱與電號必填）。無正式電號的特殊案場自訂唯一英數代號（例 NO-METER-01），沒有免填例外。
 * 存完就有案場；接著第 2 步補地主、第 3 步補合約，每一步各自存。中途離開，列表顯示「建檔第 N 步」，點了接著做。
 *
 * 卡 20261216-0630：畫在 5 步 Wizard 的第 1 步「案場與電號」。必填只有名稱＋電號（MPW68 方案 A），
 * 持有子公司、型別、併網日、區域、容量、地址收進「補充基本資料（選填）」。
 */
export const NewSiteTask: React.FC<{ base: string; open: boolean; onClose: () => void; onCreated: (stationId: number) => void; subsidiaries: Array<{ id: number; name: string }> }> = ({ base, open, onClose, onCreated, subsidiaries }) => {
  const [f, setF] = React.useState<Record<string, string>>({});
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  React.useEffect(() => { if (open) { setF({}); setError(null); } }, [open]);
  const set = (k: string, v: string) => setF((x) => ({ ...x, [k]: v }));
  const tf = (k: string, label: string, extra: any = {}) => (
    <TextField key={k} size="small" fullWidth label={label} value={f[k] ?? ''} onChange={(e) => set(k, e.target.value)} inputProps={{ 'data-testid': `newsite-${k}` }} {...extra} />
  );
  const save = async () => {
    const invalid = meterError(f.customerNumber);
    if (invalid) { setError(invalid); return; }
    setSaving(true); setError(null);
    try {
      const body: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(f)) if (v.trim()) body[k] = k === 'spvPayeeId' ? Number(v) : v.trim();
      const { data } = await energyHttp.post(`${base}/stations`, body);
      onCreated(data.id);
    } catch (e: any) {
      const message=apiMessage(e, '案場沒有建起來');
      setError((e?.response?.data?.code ?? e?.response?.data?.error?.code) === 'station_meter_duplicate' ? METER_DUPLICATE : message);
    } finally { setSaving(false); }
  };
  return (
    <TaskShell
      open={open} onClose={onClose} testId="task-new-site" title="案場與電號" site="5 步：案場 → 地主 → 合約 → 租金規則 → EasyFlow，每步存完就算數"
      purpose="先把案場建起來：只要名稱與電號。案場、地主、合約是三個獨立資料，依序建、每一步存完就算數；中途離開，回到列表點同一列就能接著做。"
      required={(
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2, alignItems: 'start' }}>
          {tf('name', '案場名稱', { required: true, placeholder: '例：示範漁電案場 A' })}
          {tf('customerNumber', '電號（或自訂唯一代號）', { required: true, helperText: METER_HELPER, placeholder: '例：NO-METER-01' })}
        </Box>
      )}
      moreTitle="補充基本資料（選填）"
      more={(
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2 }}>
          <TextField select size="small" fullWidth label="持有子公司" value={f.spvPayeeId ?? ''} onChange={(e) => set('spvPayeeId', e.target.value)}>
            <MenuItem value="">—</MenuItem>{subsidiaries.map((s) => <MenuItem key={s.id} value={String(s.id)}>{s.name}</MenuItem>)}
          </TextField>
          <TextField select size="small" fullWidth label="型別" value={f.siteType ?? ''} onChange={(e) => set('siteType', e.target.value)}>
            <MenuItem value="">—</MenuItem>{Object.entries(SITE_TYPES).map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}
          </TextField>
          {tf('gridDate', '併網日', { type: 'date', InputLabelProps: { shrink: true } })}
          <small>填妥持有子公司、型別與併網日後，依子公司自動接續四碼序號。子公司須有代號。</small>
          {tf('region', '區域')}
          {tf('capacityKw', '容量（kW）')}
          <Box sx={{ gridColumn: { sm: '1 / -1' } }}>{tf('address', '地址')}</Box>
        </Box>
      )}
      moreSummary="持有子公司、型別、併網日、自動編號、區域、容量、地址"
      after="進入第 2 步：地主與分配。這時列表已經看得到這個案場，並標出建檔進度。"
      error={error}
      buttons={[{ label: '存，下一步：地主', onClick: save, disabled: saving || !(f.name ?? '').trim(), testId: 'newsite-save' }]}
    />
  );
};
