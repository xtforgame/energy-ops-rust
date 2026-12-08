import * as React from 'react';
import {
  Dialog, DialogTitle, DialogContent, DialogActions, Stack, TextField, Button, MenuItem,
  Select, InputLabel, FormControl, Typography, Alert, ToggleButtonGroup, ToggleButton, IconButton,
} from '@mui/material';
import DeleteIcon from '@mui/icons-material/Delete';
import AddIcon from '@mui/icons-material/Add';
import { useNotify, useTranslate } from 'react-admin';
import { energyHttp } from '@/api/energy';
import { apiErrorCode } from '../../../dataProvider/apiError';

interface LandownerOption { id: number; name: string }

interface LandownerEntry {
  mode: 'existing' | 'new';
  existingId: string;
  newName: string;
  ratio: string;
}

const emptyEntry = (): LandownerEntry => ({ mode: 'existing', existingId: '', newName: '', ratio: '' });

interface OnboardDialogProps {
  open: boolean;
  onClose: () => void;
  base: string;
  landowners: LandownerOption[];
  onCreated: () => void;
}

/**
 * 卡 20261124-2316 S3：三合一入口——一次建案場、地主（既有或新增，多位、各填分配比例）、合約。
 * 一次存檔全成或全敗（`POST {base}/onboard`）；案場可以不填電號（沒有電號標籤）。
 */
const OnboardDialog: React.FC<OnboardDialogProps> = ({ open, onClose, base, landowners, onCreated }) => {
  const notify = useNotify();
  const translate = useTranslate();

  const [stationName, setStationName] = React.useState('');
  const [customerNumber, setCustomerNumber] = React.useState('');
  const [entries, setEntries] = React.useState<LandownerEntry[]>([emptyEntry()]);
  const [contractNo, setContractNo] = React.useState('');
  const [validFrom, setValidFrom] = React.useState('');
  const [validTo, setValidTo] = React.useState('');
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (open) {
      setStationName(''); setCustomerNumber(''); setEntries([emptyEntry()]);
      setContractNo(''); setValidFrom(''); setValidTo(''); setError(null);
    }
  }, [open]);

  const updateEntry = (idx: number, patch: Partial<LandownerEntry>) => {
    setEntries((prev) => prev.map((e, i) => (i === idx ? { ...e, ...patch } : e)));
  };
  const addEntry = () => setEntries((prev) => [...prev, emptyEntry()]);
  const removeEntry = (idx: number) => setEntries((prev) => prev.filter((_, i) => i !== idx));

  const valid = stationName.trim() !== ''
    && entries.length > 0
    && entries.every((e) => (e.mode === 'existing' ? !!e.existingId : e.newName.trim() !== '') && e.ratio !== '')
    && contractNo.trim() !== '' && validFrom !== '';

  // 與 `valid` 同一組條件，只是把儲存鈕停用的原因列出來。
  const missing = [
    stationName.trim() === '' && translate('energy.stations.name'),
    ...entries.flatMap((e, idx) => {
      const who = entries.length > 1 ? `第 ${idx + 1} 位` : '';
      return [
        (e.mode === 'existing' ? !e.existingId : e.newName.trim() === '')
          && (e.mode === 'existing'
            ? `${who}地主（${translate('energy.stations.onboardExistingLandowner')}）`
            : `${who}${translate('energy.stations.onboardLandownerName')}`),
        e.ratio === '' && `${who}地主${translate('energy.stations.onboardRatio')}`,
      ];
    }),
    contractNo.trim() === '' && translate('energy.contracts.no'),
    validFrom === '' && `合約${translate('energy.stations.validFrom')}`,
  ].filter((x): x is string => !!x);

  const save = async () => {
    if (!valid) return;
    setSaving(true); setError(null);
    try {
      const body = {
        station: { name: stationName, customerNumber: customerNumber || undefined },
        landowners: entries.map((e) => (e.mode === 'existing'
          ? { id: Number(e.existingId), ratio: Number(e.ratio) }
          : { name: e.newName, ratio: Number(e.ratio) })),
        contract: { contractNo, validFrom, validTo: validTo || undefined },
      };
      await energyHttp.post(`${base}/onboard`, body);
      notify('energy.stations.onboardDone', { type: 'success' });
      onCreated();
      onClose();
    } catch (e: any) {
      setError(apiErrorCode(e) || e?.message || 'save failed');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm" data-testid="onboard-dialog">
      <DialogTitle>{translate('energy.stations.onboardTitle')}</DialogTitle>
      <DialogContent>
        <Stack gap={2} mt={1}>
          <Typography variant="body2" color="text.secondary">標 * 為必填；電號與合約迄日可先留空。</Typography>
          <Typography fontWeight={600}>{translate('energy.stations.onboardStep1')}</Typography>
          <TextField
            label={translate('energy.stations.name')} value={stationName}
            onChange={(e) => setStationName(e.target.value)} data-testid="onboard-station-name" required
          />
          <TextField
            label={translate('energy.bills.customerNumber')} value={customerNumber}
            onChange={(e) => setCustomerNumber(e.target.value)} data-testid="onboard-station-customer-number"
            helperText={translate('energy.stations.noMeterHint')}
          />

          <Typography fontWeight={600} sx={{ mt: 1 }}>{translate('energy.stations.onboardStep2')}</Typography>
          {entries.map((entry, idx) => (
            <Stack key={idx} direction="row" gap={1} alignItems="flex-start" flexWrap="wrap" rowGap={1} data-testid="onboard-landowner-row">
              <ToggleButtonGroup
                size="small"
                exclusive
                value={entry.mode}
                onChange={(_, v) => v && updateEntry(idx, { mode: v })}
              >
                <ToggleButton value="existing" data-testid="onboard-landowner-mode-existing">
                  {translate('energy.stations.onboardExistingLandowner')}
                </ToggleButton>
                <ToggleButton value="new" data-testid="onboard-landowner-mode-new">
                  {translate('energy.stations.onboardNewLandowner')}
                </ToggleButton>
              </ToggleButtonGroup>
              {entry.mode === 'existing' ? (
                <FormControl size="small" required sx={{ minWidth: 160 }} data-testid="onboard-landowner-existing-select">
                  <InputLabel id={`onboard-landowner-existing-select-label-${idx}`}>{translate('energy.landowners.name')}</InputLabel>
                  <Select labelId={`onboard-landowner-existing-select-label-${idx}`}
                    label={translate('energy.landowners.name')}
                    value={entry.existingId}
                    onChange={(e) => updateEntry(idx, { existingId: e.target.value })}
                  >
                    {landowners.map((l) => <MenuItem key={l.id} value={String(l.id)}>{l.name}</MenuItem>)}
                  </Select>
                </FormControl>
              ) : (
                <TextField
                  size="small" required label={translate('energy.stations.onboardLandownerName')} value={entry.newName}
                  onChange={(e) => updateEntry(idx, { newName: e.target.value })} data-testid="onboard-landowner-new-name"
                />
              )}
              <TextField
                size="small" required label={translate('energy.stations.onboardRatio')} value={entry.ratio}
                onChange={(e) => updateEntry(idx, { ratio: e.target.value })} sx={{ width: 110 }}
                data-testid="onboard-landowner-ratio"
              />
              {entries.length > 1 && (
                <IconButton size="small" onClick={() => removeEntry(idx)} data-testid="onboard-landowner-remove">
                  <DeleteIcon fontSize="small" />
                </IconButton>
              )}
            </Stack>
          ))}
          <Button size="small" startIcon={<AddIcon />} onClick={addEntry} data-testid="onboard-landowner-add" sx={{ alignSelf: 'flex-start' }}>
            {translate('energy.stations.onboardAddLandowner')}
          </Button>

          <Typography fontWeight={600} sx={{ mt: 1 }}>{translate('energy.stations.onboardStep3')}</Typography>
          <TextField
            label={translate('energy.contracts.no')} value={contractNo}
            onChange={(e) => setContractNo(e.target.value)} data-testid="onboard-contract-no" required
          />
          <Stack direction={{ xs: 'column', sm: 'row' }} gap={2}>
            <TextField
              fullWidth label={translate('energy.stations.validFrom')} type="date" value={validFrom}
              onChange={(e) => setValidFrom(e.target.value)} InputLabelProps={{ shrink: true }}
              data-testid="onboard-contract-validfrom" required
            />
            <TextField
              fullWidth label={translate('energy.stations.validTo')} type="date" value={validTo}
              onChange={(e) => setValidTo(e.target.value)} InputLabelProps={{ shrink: true }}
              data-testid="onboard-contract-validto"
            />
          </Stack>
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      {missing.length > 0 && (
        <Typography variant="body2" sx={{ px: 3, pt: 1, color: 'warning.dark' }} data-testid="onboard-missing">
          儲存前還需填：{missing.join('、')}
        </Typography>
      )}
      <DialogActions>
        <Button onClick={onClose}>{translate('ra.action.cancel')}</Button>
        <Button variant="contained" disabled={saving || !valid} onClick={save} data-testid="onboard-save">
          {translate('ra.action.save')}
        </Button>
      </DialogActions>
    </Dialog>
  );
};

export default OnboardDialog;
