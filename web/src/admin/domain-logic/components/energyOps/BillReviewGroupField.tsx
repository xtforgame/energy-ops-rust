import { useState } from 'react';
import { Alert, MenuItem, Stack, TextField, Tooltip, Typography } from '@mui/material';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import { energyHttp } from '@/api/energy';

const groups: Record<string, string> = {
  'bill-reviewers': '台電電費單審核人員',
  'tianneng-reviewers': '天能電費單審核人員',
};

const HELP = '組內任一人確認即可。其他購電公司的單據請確認承辦組別，不依公司名稱猜測；租金另走租金作業。';

export default function BillReviewGroupField({ base, billId, value, editable, onSaved, compact = false }: {
  base: string; billId: number; value: string | null; editable: boolean; onSaved: () => void | Promise<void>;
  /** 精簡版（校對工作台）：小一號、說明收進 ⓘ tooltip（字一樣、不刪）。 */
  compact?: boolean;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  if (!editable) return (
    <Stack direction="row" gap={compact ? 1 : 2} mb={compact ? 0 : 2} alignItems="center" sx={compact ? { minHeight: 40, whiteSpace: 'nowrap', minWidth: 0 } : undefined}>
      <Typography variant="body2" color="text.secondary">資料審核組別</Typography>
      <Typography variant="body2">{value ? groups[value] ?? value : '待確認承辦組別'}</Typography>
    </Stack>
  );

  const save = async (reviewGroup: string) => {
    setSaving(true);
    setError(false);
    try {
      await energyHttp.patch(`${base}/bills/${billId}`, { reviewGroup });
      await onSaved();
    } catch {
      setError(true);
    } finally {
      setSaving(false);
    }
  };
  if (compact) return <>
    <Stack direction="row" alignItems="center" gap={0.5} sx={{ minWidth: 0 }}>
      <TextField select required fullWidth size="small" label="資料審核組別" value={value ?? ''} disabled={saving}
        onChange={e => save(e.target.value)}>
        <MenuItem value="" disabled>待確認承辦組別</MenuItem>
        {Object.entries(groups).map(([key, label]) => <MenuItem key={key} value={key}>{label}</MenuItem>)}
      </TextField>
      <Tooltip title={HELP}><InfoOutlinedIcon sx={{ fontSize: 16, color: 'text.secondary', flex: '0 0 auto' }} /></Tooltip>
    </Stack>
    {error && <Alert severity="error" sx={{ mt: 0.5 }}>審核組別未儲存，請重新載入確認權限及單據狀態後再試。</Alert>}
  </>;
  return <>
    <TextField select required fullWidth sx={{ mb: 2 }} label="資料審核組別" value={value ?? ''} disabled={saving}
      helperText={HELP}
      onChange={e => save(e.target.value)}>
      <MenuItem value="" disabled>待確認承辦組別</MenuItem>
      {Object.entries(groups).map(([key, label]) => <MenuItem key={key} value={key}>{label}</MenuItem>)}
    </TextField>
    {error && <Alert severity="error">審核組別未儲存，請重新載入確認權限及單據狀態後再試。</Alert>}
  </>;
}
