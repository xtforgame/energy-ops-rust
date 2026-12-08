import * as React from 'react';
import { Autocomplete, Button, Chip, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { energyHttp } from '@/api/energy';
import { BILL_CODE_NAMES, RENT_CALC_CODE_NAMES, RENT_PAY_CODE_NAMES } from '../contractCodes';
import { TaskShell, apiMessage, known } from './TaskShell';
import type { SiteReadiness } from '../SiteLanes';

interface Owner { id: number; name: string }

/** 選既有地主（輸入名稱搜尋）；沒有的地主要先在「補地主」建。 */
export const OwnerPicker: React.FC<{ base: string; value: Owner[]; onChange: (v: Owner[]) => void; label: string; testId: string }> = ({ base, value, onChange, label, testId }) => {
  const [options, setOptions] = React.useState<Owner[]>([]);
  const [q, setQ] = React.useState('');
  React.useEffect(() => {
    const t = setTimeout(() => {
      energyHttp.get(`${base}/landowners`, { params: { ...(q.trim() ? { q: q.trim() } : {}), limit: 30 } })
        .then(({ data }) => setOptions((Array.isArray(data) ? data : data.items ?? []).filter((l: any) => l.partyType !== 'subsidiary').map((l: any) => ({ id: l.id, name: l.name }))))
        .catch(() => setOptions([]));
    }, 250);
    return () => clearTimeout(t);
  }, [base, q]);
  return (
    <Autocomplete multiple size="small" options={options} value={value} filterOptions={(x) => x}
      getOptionLabel={(o) => o.name} isOptionEqualToValue={(a, b) => a.id === b.id}
      onChange={(_, v) => onChange(v)} onInputChange={(_, v) => setQ(v)}
      renderTags={(v, getTagProps) => v.map((o, i) => <Chip size="small" label={o.name} {...getTagProps({ index: i })} key={o.id} />)}
      renderInput={(p) => <TextField {...p} label={label} placeholder="輸入名稱搜尋既有地主" inputProps={{ ...p.inputProps, 'data-testid': testId }} />} />
  );
};

/**
 * 補合約／補接續合約／首次建檔第 3 步。案場固定帶入；地主從案場的分配帶入（沒有才要選）。
 * 只問「要跑什麼」：期間、租金類型（R）、電費代號（E，可選還在建置）、付款方式（RP，可選還不知道）。
 * 簽約日、條款版本、付款期限等其他合約欄位留在合約頁按需修改。
 */
export const ContractTask: React.FC<{ base: string; item: SiteReadiness; open: boolean; onClose: () => void; onDone: () => void; renewal?: boolean }> = ({ base, item, open, onClose, onDone, renewal }) => {
  const ctx = item.context ?? {};
  const allocOwners: Owner[] = (ctx.owners ?? []).filter((o: Owner) => (ctx.allocationOwnerIds ?? []).includes(o.id));
  const [owners, setOwners] = React.useState<Owner[]>(allocOwners);
  const [contractNo, setContractNo] = React.useState('');
  const [validFrom, setValidFrom] = React.useState('');
  const [validTo, setValidTo] = React.useState('');
  const [rentCode, setRentCode] = React.useState('');
  const [billCodes, setBillCodes] = React.useState<string[]>([]);
  const [payCode, setPayCode] = React.useState('');
  const [file, setFile] = React.useState<File | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [changeOwners, setChangeOwners] = React.useState(allocOwners.length === 0);

  React.useEffect(() => {
    if (!open) return;
    setOwners(allocOwners); setChangeOwners(allocOwners.length === 0);
    setContractNo(''); setValidFrom(''); setValidTo(''); setRentCode(''); setBillCodes([]); setPayCode(''); setFile(null); setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, item.stationId]);

  const missing = [!contractNo.trim() && '合約編號', !validFrom && '起日', owners.length === 0 && '地主（出租方）'].filter(Boolean) as string[];
  const save = async () => {
    setSaving(true); setError(null);
    try {
      const { data } = await energyHttp.post(`${base}/contracts`, {
        contractNo: contractNo.trim(), landownerIds: owners.map((o) => o.id), stationIds: [item.stationId],
        validFrom, validTo: validTo || undefined, billCodes, rentCalcCode: rentCode || undefined, rentPayCode: payCode || undefined,
      });
      const id = data?.id ?? data?.contract?.id;
      if (file && id) {
        const fd = new FormData(); fd.append('file', file, file.name);
        await energyHttp.post(`${base}/contracts/${id}/attachments`, fd);
      }
      onDone(); onClose();
    } catch (e: any) {
      setError(apiMessage(e, '合約沒有存進去，請核對欄位後再試'));
    } finally { setSaving(false); }
  };

  const expiredTo: string | null = ctx.latestExpiredTo ?? null;
  return (
    <TaskShell
      open={open} onClose={onClose} testId="task-contract"
      title={renewal ? '補接續合約' : '補合約'} site={item.name}
      purpose="合約把案場和地主連起來，並記下這份合約要跑什麼（電費代號、租金類型、付款方式）。租金規則要先有合約才能依合約建立。"
      known={[
        known('site', '案場', `${item.name}${item.projectCode ? `（${item.projectCode}）` : ''}`),
        ...(changeOwners ? [] : [known('owners', '地主（出租方）', allocOwners.map((o) => o.name).join('、'))]),
        ...(expiredTo ? [known('expired', '前一份合約迄日', expiredTo)] : []),
      ]}
      knownNote={!changeOwners && allocOwners.length > 0 ? <Button size="small" sx={{ px: 0 }} onClick={() => setChangeOwners(true)} data-testid="contract-change-owners">地主不是這幾位？改選</Button> : undefined}
      required={<>
        {changeOwners && <OwnerPicker base={base} value={owners} onChange={setOwners} label="地主（出租方）" testId="contract-owners" />}
        <TextField size="small" fullWidth label="合約編號" value={contractNo} onChange={(e) => setContractNo(e.target.value)}
          helperText="照合約上的編號填；合約上沒有編號時怎麼編還沒定案（研究 Q8），先問承辦主管。" inputProps={{ 'data-testid': 'contract-no' }} />
        <Stack direction={{ xs: 'column', sm: 'row' }} gap={2}>
          <TextField size="small" fullWidth type="date" label="起日" InputLabelProps={{ shrink: true }} value={validFrom} onChange={(e) => setValidFrom(e.target.value)}
            helperText={expiredTo ? `依新約填寫；舊約迄日 ${expiredTo}` : undefined} inputProps={{ 'data-testid': 'contract-valid-from' }} />
          <TextField size="small" fullWidth type="date" label="迄日（可空）" InputLabelProps={{ shrink: true }} value={validTo} onChange={(e) => setValidTo(e.target.value)} inputProps={{ 'data-testid': 'contract-valid-to' }} />
        </Stack>
        <TextField select size="small" fullWidth label="租金類型" value={rentCode} onChange={(e) => setRentCode(e.target.value)} inputProps={{ 'data-testid': 'contract-rent-code' }}>
          <MenuItem value="">還不知道（之後在合約頁補）</MenuItem>
          {Object.entries(RENT_CALC_CODE_NAMES).map(([k, v]) => <MenuItem key={k} value={k}>{k} {v}</MenuItem>)}
        </TextField>
        <TextField select size="small" fullWidth label="電費代號" SelectProps={{ multiple: true, renderValue: (v: any) => (v as string[]).length ? (v as string[]).join('、') : '還在建置（先不綁）' }}
          value={billCodes} onChange={(e) => setBillCodes(e.target.value as unknown as string[])} inputProps={{ 'data-testid': 'contract-bill-codes' }}
          helperText="現行電費送審不需要；選了之後，案場有主電號時會自動建立工作流綁定。">
          {Object.entries(BILL_CODE_NAMES).map(([k, v]) => <MenuItem key={k} value={k}>{k} {v}</MenuItem>)}
        </TextField>
        {missing.length > 0 && <Typography variant="body2" color="warning.dark" data-testid="contract-missing">存檔前還缺：{missing.join('、')}</Typography>}
      </>}
      more={<>
        <TextField select size="small" fullWidth label="付款方式" value={payCode} onChange={(e) => setPayCode(e.target.value)} inputProps={{ 'data-testid': 'contract-pay-code' }}>
          <MenuItem value="">還不知道</MenuItem>
          {Object.entries(RENT_PAY_CODE_NAMES).map(([k, v]) => <MenuItem key={k} value={k}>{k} {v}</MenuItem>)}
        </TextField>
        <Stack gap={0.5}>
          <Button variant="outlined" component="label" size="small" sx={{ alignSelf: 'flex-start' }} data-testid="contract-lease-file">
            {file ? `租約影本：${file.name}` : '附上租約影本（選填）'}
            <input hidden type="file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </Button>
          <Typography variant="body2" color="text.secondary">沒有影本也能存：不擋租金試算與排期；付款交接時會列出缺租約的受款人，之後可在合約頁補上傳。</Typography>
        </Stack>
      </>}
      moreSummary={[payCode ? `付款 ${payCode}` : '付款方式：還不知道', file ? '租約影本：已選' : '租約影本：未附'].join('・')}
      after="列表的租金格變成「建立租金規則」（依你選的租金類型）；合約與附件之後都能在合約頁修改。"
      error={error}
      buttons={[{ label: '存合約', onClick: save, disabled: saving || missing.length > 0, testId: 'contract-save' }]}
    />
  );
};
