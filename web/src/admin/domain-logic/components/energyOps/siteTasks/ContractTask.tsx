import * as React from 'react';
import { Autocomplete, Box, Button, Chip, MenuItem, Stack, TextField, Typography } from '@mui/material';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import { jvTokens } from '../../../../themes/jvTheme';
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


/** 卡 20261216-0630：合約租金類型的視覺化卡片（代號＋名稱＋一句怎麼算＋會怎麼跑）。 */
export const RENT_CODE_CARDS: Array<{ code: string; name: string; line: string; run: string }> = [
  { code: 'R-A', name: RENT_CALC_CODE_NAMES['R-A'], line: '每期固定金額（或面積 × 單價），不看電費單。', run: '確認規則後即可排期' },
  { code: 'R-B', name: RENT_CALC_CODE_NAMES['R-B'], line: '售電收入 × 約定比例（可設保底比較）。', run: '本期電費單到齊後試算' },
  { code: 'R-C', name: RENT_CALC_CODE_NAMES['R-C'], line: '依級距／年租金參考比較計算。', run: '級距端點待確認時先存待確認' },
  { code: 'R-D', name: RENT_CALC_CODE_NAMES['R-D'], line: '發電度數 × 費率 × 比例。', run: '本期電費單到齊後試算' },
  { code: 'R-0', name: '不付租金／自建', line: '業主自建或約定不付租金。', run: '不排租金期、不需租金規則' },
  { code: '', name: '還不知道', line: '先存合約，之後在合約頁補租金類型。', run: '租金線會提示補類型' },
];

export const RentCodeCards: React.FC<{ value: string; onChange: (code: string) => void }> = ({ value, onChange }) => (
  <Box role="radiogroup" aria-label="合約租金類型" data-testid="contract-rent-code" data-value={value}
    sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))', md: 'repeat(3, minmax(0, 1fr))' }, gap: 1.25 }}>
    {RENT_CODE_CARDS.map((c) => {
      const on = value === c.code;
      return (
        // 選擇卡（role=radio），不是動作按鈕：可點、Enter／空白鍵選取。
        <Box key={c.code || 'unknown'} role="radio" tabIndex={0} aria-checked={on} onClick={() => onChange(c.code)}
          onKeyDown={(e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onChange(c.code); } }}
          data-testid={`contract-rent-card-${c.code || 'unknown'}`}
          sx={{
            boxSizing: 'border-box', cursor: 'pointer', position: 'relative', display: 'flex', flexDirection: 'column', gap: 0.5, outline: 'none',
            minWidth: 0, p: 1.5, borderRadius: 2.5, bgcolor: on ? jvTokens.hoverBg : '#fff',
            border: `1.5px solid ${on ? jvTokens.primary : jvTokens.cardBorder}`,
            boxShadow: on ? '0 0 0 3px rgba(91,74,150,.12)' : jvTokens.cardShadow,
            transition: 'border-color 120ms, box-shadow 120ms',
            '&:hover': { borderColor: jvTokens.primary },
            '&:focus-visible': { outline: `2px solid ${jvTokens.primaryLight}`, outlineOffset: 2 },
          }}>
          <Stack direction="row" alignItems="center" gap={0.75} sx={{ minWidth: 0, pr: 3 }}>
            {c.code && (
              <Box component="span" sx={{ px: 0.75, height: 20, display: 'inline-flex', alignItems: 'center', borderRadius: 1, fontSize: 11.5, fontWeight: 700,
                bgcolor: on ? jvTokens.primary : jvTokens.canvas, color: on ? '#fff' : jvTokens.primary, flexShrink: 0, fontFamily: "'Archivo','Noto Sans TC',sans-serif" }}>
                {c.code}
              </Box>
            )}
            <Box component="span" sx={{ fontSize: 14, fontWeight: 700, color: jvTokens.text, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.name}</Box>
          </Stack>
          <Box component="span" sx={{ fontSize: 12.5, color: jvTokens.textSecondary, lineHeight: 1.5 }}>{c.line}</Box>
          <Box component="span" sx={{ fontSize: 12, color: jvTokens.caption }}>{c.run}</Box>
          {on && <CheckCircleIcon sx={{ position: 'absolute', top: 10, right: 10, fontSize: 18, color: jvTokens.primary }} />}
        </Box>
      );
    })}
  </Box>
);

/**
 * 補合約／補接續合約／首次建檔第 3 步。案場固定帶入；地主從案場的分配帶入（沒有才要選）。
 * 只問「要跑什麼」：期間、租金類型（R）、電費代號（E，可選還在建置）、付款方式（RP，可選還不知道）。
 * 簽約日、條款版本、付款期限等其他合約欄位留在合約頁按需修改。
 *
 * 卡 20261216-0630：Wizard 第 3 步「合約與類型範本」。租金類型改成卡片選擇器；合約編號＋起迄日同一列；
 * 電費代號、付款方式、租約影本收進「更多合約設定（選填）」。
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
      onDone();
    } catch (e: any) {
      setError(apiMessage(e, '合約沒有存進去，請核對欄位後再試'));
    } finally { setSaving(false); }
  };

  const expiredTo: string | null = ctx.latestExpiredTo ?? null;
  return (
    <TaskShell
      open={open} onClose={onClose} testId="task-contract"
      title={renewal ? '補接續合約' : '合約與類型範本'} site={item.name}
      purpose="合約把案場和地主連起來，並記下這份合約要跑什麼。先選租金類型——下一步的租金規則會直接沿用，不必再選。"
      known={[
        known('site', '案場', `${item.name}${item.projectCode ? `（${item.projectCode}）` : ''}`),
        ...(changeOwners ? [] : [known('owners', '地主（出租方）', allocOwners.map((o) => o.name).join('、'))]),
        ...(expiredTo ? [known('expired', '前一份合約迄日', expiredTo)] : []),
      ]}
      knownNote={!changeOwners && allocOwners.length > 0 ? <Button size="small" sx={{ px: 0 }} onClick={() => setChangeOwners(true)} data-testid="contract-change-owners">地主不是這幾位？改選</Button> : undefined}
      required={<>
        {changeOwners && <OwnerPicker base={base} value={owners} onChange={setOwners} label="地主（出租方）" testId="contract-owners" />}
        <Box>
          <Typography sx={{ fontSize: 13, fontWeight: 700, color: jvTokens.caption, mb: 1 }}>租金類型</Typography>
          <RentCodeCards value={rentCode} onChange={setRentCode} />
        </Box>
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'minmax(0, 1.4fr) minmax(0, 1fr) minmax(0, 1fr)' }, gap: 2, alignItems: 'start' }}>
          <TextField size="small" fullWidth label="合約編號" value={contractNo} onChange={(e) => setContractNo(e.target.value)}
            helperText="照合約上的編號填；沒有編號時先問承辦主管（研究 Q8）。" inputProps={{ 'data-testid': 'contract-no' }} />
          <TextField size="small" fullWidth type="date" label="起日" InputLabelProps={{ shrink: true }} value={validFrom} onChange={(e) => setValidFrom(e.target.value)}
            helperText={expiredTo ? `依新約填寫；舊約迄日 ${expiredTo}` : undefined} inputProps={{ 'data-testid': 'contract-valid-from' }} />
          <TextField size="small" fullWidth type="date" label="迄日（可空）" InputLabelProps={{ shrink: true }} value={validTo} onChange={(e) => setValidTo(e.target.value)} inputProps={{ 'data-testid': 'contract-valid-to' }} />
        </Box>
        {missing.length > 0 && <Typography variant="body2" color="warning.dark" data-testid="contract-missing">存檔前還缺：{missing.join('、')}</Typography>}
      </>}
      moreTitle="更多合約設定（選填）"
      more={<>
        <TextField select size="small" fullWidth label="電費代號" SelectProps={{ multiple: true, renderValue: (v: any) => (v as string[]).length ? (v as string[]).join('、') : '還在建置（先不綁）' }}
          value={billCodes} onChange={(e) => setBillCodes(e.target.value as unknown as string[])} inputProps={{ 'data-testid': 'contract-bill-codes' }}
          helperText="現行電費送審不需要；選了之後，案場有主電號時會自動建立工作流綁定。">
          {Object.entries(BILL_CODE_NAMES).map(([k, v]) => <MenuItem key={k} value={k}>{k} {v}</MenuItem>)}
        </TextField>
        <TextField select size="small" fullWidth label="付款方式" value={payCode} onChange={(e) => setPayCode(e.target.value)} inputProps={{ 'data-testid': 'contract-pay-code' }}>
          <MenuItem value="">還不知道</MenuItem>
          {Object.entries(RENT_PAY_CODE_NAMES).map(([k, v]) => <MenuItem key={k} value={k}>{k} {v}</MenuItem>)}
        </TextField>
        <Stack gap={0.5}>
          <Button variant="outlined" component="label" size="small" sx={{ alignSelf: 'flex-start', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis' }} data-testid="contract-lease-file">
            {file ? `租約影本：${file.name}` : '附上租約影本（選填）'}
            <input hidden type="file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </Button>
          <Typography variant="body2" color="text.secondary">沒有影本也能存：不擋租金試算與排期；付款交接時會列出缺租約的受款人，之後可在合約頁補上傳。</Typography>
        </Stack>
      </>}
      moreSummary={[billCodes.length ? `電費代號 ${billCodes.join('、')}` : '電費代號：還在建置', payCode ? `付款 ${payCode}` : '付款方式：還不知道', file ? '租約影本：已選' : '租約影本：未附'].join('・')}
      after={rentCode === 'R-0' ? '租金線標為不適用；下一步會顯示「不需設定租金規則」。' : '下一步直接依你選的租金類型設定租金規則；合約與附件之後都能在合約頁修改。'}
      error={error}
      buttons={[{ label: '存合約', onClick: save, disabled: saving || missing.length > 0, testId: 'contract-save' }]}
    />
  );
};
