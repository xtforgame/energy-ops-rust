import * as React from 'react';
import { Box, Button, IconButton, List, ListItemButton, ListItemText, MenuItem, Stack, TextField, Typography } from '@mui/material';
import DeleteIcon from '@mui/icons-material/Delete';
import { energyHttp } from '@/api/energy';
import { TaskShell, apiMessage, known } from './TaskShell';
import type { SiteReadiness } from '../SiteLanes';

const PARTY: Record<string, string> = { individual: '個人', company: '公司', agency: '機關' };
type Pick = { id?: number; name: string; partyType?: string; stationCount?: number; share: string };

/**
 * 補地主（首次建檔第 2 步）與補分配比例。先找既有地主，找不到才建新（只要名稱與類型）。
 * 1 位自動 100%；多位時選分法，可以先選「還不知道，稍後提供」——列表租金格會標「等別人：地主比例待提供」。
 * 統編、聯絡方式、銀行帳戶留在地主頁（付款前才需要）。
 *
 * 卡 20261216-0630：畫在 5 步 Wizard 的第 2 步「地主與分配」；「業主自建／無地主」由 Wizard 底列的略過鈕處理（不寫資料）。
 */
export const LandownerTask: React.FC<{ base: string; item: SiteReadiness; open: boolean; onClose: () => void; onDone: () => void; mode: 'landowner' | 'allocation' }> = ({ base, item, open, onClose, onDone, mode }) => {
  const [picks, setPicks] = React.useState<Pick[]>([]);
  const [q, setQ] = React.useState('');
  const [results, setResults] = React.useState<any[]>([]);
  const [newType, setNewType] = React.useState('');
  const [method, setMethod] = React.useState<'ratio' | 'fixed' | 'land_area' | 'later'>('ratio');
  const [allocs, setAllocs] = React.useState<any[]>([]);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const names: Record<number, string> = Object.fromEntries((item.context?.owners ?? []).map((o: any) => [o.id, o.name]));

  React.useEffect(() => {
    if (!open) return;
    setPicks([]); setQ(''); setResults([]); setNewType(''); setMethod('ratio'); setError(null);
    if (mode === 'allocation') {
      energyHttp.get(`${base}/stations/${item.stationId}/allocations`).then(({ data }) => {
        const rows = (Array.isArray(data) ? data : data.items ?? []).filter((a: any) => !a.validTo || a.validTo >= new Date().toISOString().slice(0, 10));
        setAllocs(rows.map((a: any) => ({ ...a, share: a.ratio ?? a.fixedAmount ?? a.landArea ?? '' })));
      }).catch((e) => setError(apiMessage(e, '分配讀取失敗')));
    }
  }, [open, mode, base, item.stationId]);

  React.useEffect(() => {
    if (mode !== 'landowner' || q.trim().length < 1) { setResults([]); return; }
    const t = setTimeout(() => {
      energyHttp.get(`${base}/landowners`, { params: { q: q.trim(), limit: 8 } })
        .then(({ data }) => setResults((Array.isArray(data) ? data : data.items ?? []).filter((l: any) => l.partyType !== 'subsidiary')))
        .catch(() => setResults([]));
    }, 250);
    return () => clearTimeout(t);
  }, [q, base, mode]);

  const multi = picks.length > 1;
  const effMethod = multi ? method : 'ratio';
  const shareLabel = effMethod === 'fixed' ? '固定金額（元）' : effMethod === 'land_area' ? '面積' : '比例（%）';
  const missing = mode === 'allocation'
    ? (allocs.some((a) => String(a.share ?? '').trim() === '') ? ['每位地主的分配'] : [])
    : [picks.length === 0 && '至少一位地主', picks.some((p) => !p.id && !p.partyType) && '新地主的類型',
      multi && method !== 'later' && picks.some((p) => !p.share.trim()) && `每位的${shareLabel}`].filter(Boolean) as string[];

  const save = async () => {
    setSaving(true); setError(null);
    try {
      if (mode === 'allocation') {
        for (const a of allocs) {
          const key = a.method === 'fixed' ? 'fixedAmount' : a.method === 'land_area' ? 'landArea' : 'ratio';
          await energyHttp.patch(`${base}/allocations/${a.id}`, { [key]: String(a.share).trim() });
        }
      } else {
        for (const p of picks) {
          const id = p.id ?? (await energyHttp.post(`${base}/landowners`, { name: p.name.trim(), partyType: p.partyType })).data.id;
          const m = effMethod === 'later' ? 'ratio' : effMethod;
          const value = !multi ? '100' : effMethod === 'later' ? null : p.share.trim();
          const key = m === 'fixed' ? 'fixedAmount' : m === 'land_area' ? 'landArea' : 'ratio';
          await energyHttp.post(`${base}/stations/${item.stationId}/allocations`, { landownerId: id, method: m, [key]: value });
        }
      }
      onDone();
    } catch (e: any) {
      setError(apiMessage(e, '沒有存進去，請核對後再試'));
    } finally { setSaving(false); }
  };

  const exactMatch = results.some((r) => r.name.trim() === q.trim());
  return (
    <TaskShell
      open={open} onClose={onClose} testId={mode === 'allocation' ? 'task-allocation' : 'task-landowner'}
      title={mode === 'allocation' ? '補分配比例' : '地主與分配'} site={item.name}
      purpose={mode === 'allocation'
        ? '多位地主共用一個案場時，要知道每人分多少，租金才能算到個人；沒有分配時系統只給整組參考值。'
        : '地主是租金的受款人。先搜尋系統裡已有的地主（避免同一人建兩次），找不到就在這裡直接新建，不必換頁。業主自建或沒有地主的案場，按底下「業主自建／無地主，跳過此步」。'}
      known={[known('site', '案場', `${item.name}${item.projectCode ? `（${item.projectCode}）` : ''}`)]}
      required={mode === 'allocation' ? <>
        {allocs.map((a, i) => (
          <Stack key={a.id} direction="row" gap={1} alignItems="center">
            <Typography sx={{ flex: 1 }}>{a.landownerName ?? names[a.landownerId] ?? `#${a.landownerId}`}</Typography>
            <TextField size="small" sx={{ width: 160 }} label={a.method === 'fixed' ? '固定金額（元）' : a.method === 'land_area' ? '面積' : '比例（%）'}
              value={a.share ?? ''} onChange={(e) => setAllocs((rows) => rows.map((r, j) => (j === i ? { ...r, share: e.target.value } : r)))} inputProps={{ 'data-testid': 'allocation-share' }} />
          </Stack>
        ))}
        <Typography variant="body2" color="text.secondary">比例由資產管理提供；還沒拿到就先取消，列表會維持「等別人」。</Typography>
      </> : <>
        <TextField size="small" fullWidth label="地主名稱或統編" value={q} onChange={(e) => setQ(e.target.value)} inputProps={{ 'data-testid': 'landowner-search' }} />
        {results.length > 0 && (
          <List dense disablePadding data-testid="landowner-results" sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, p: 0.5 }}>
            {results.filter((r) => !picks.some((p) => p.id === r.id)).map((r) => (
              <ListItemButton key={r.id} sx={{ borderRadius: 2 }} data-testid="landowner-result" onClick={() => { setPicks((p) => [...p, { id: r.id, name: r.name, partyType: r.partyType, stationCount: r.stationCount, share: '' }]); setQ(''); }}>
                <ListItemText primary={`用既有：${r.name}`} secondary={`${PARTY[r.partyType] ?? r.partyType}・${r.stationCount ?? 0} 個案場`} />
              </ListItemButton>
            ))}
          </List>
        )}
        {q.trim() && !exactMatch && (
          <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap">
            <TextField select size="small" sx={{ minWidth: 140 }} label="新地主類型" value={newType} onChange={(e) => setNewType(e.target.value)} inputProps={{ 'data-testid': 'landowner-new-type' }}>
              {Object.entries(PARTY).map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}
            </TextField>
            <Button size="small" variant="outlined" disabled={!newType} data-testid="landowner-add-new"
              onClick={() => { setPicks((p) => [...p, { name: q.trim(), partyType: newType, share: '' }]); setQ(''); setNewType(''); }}>
              建新地主「{q.trim()}」
            </Button>
          </Stack>
        )}
        {picks.length > 0 && (
          <Box data-testid="landowner-picks">
            {multi && (
              <TextField select size="small" fullWidth label="分法" value={method} onChange={(e) => setMethod(e.target.value as any)} sx={{ mb: 1 }} inputProps={{ 'data-testid': 'landowner-method' }}>
                <MenuItem value="ratio">比例</MenuItem><MenuItem value="fixed">固定金額</MenuItem><MenuItem value="land_area">面積</MenuItem><MenuItem value="later">還不知道，稍後提供</MenuItem>
              </TextField>
            )}
            {picks.map((p, i) => (
              <Stack key={`${p.id ?? 'new'}-${p.name}`} direction="row" gap={1} alignItems="center" sx={{ py: 0.5 }}>
                <Typography sx={{ flex: 1 }}>{p.name}<Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 1 }}>{p.id ? '既有' : `新建・${PARTY[p.partyType ?? ''] ?? ''}`}</Typography></Typography>
                {!multi && <Typography variant="body2">分配 100%</Typography>}
                {multi && method !== 'later' && (
                  <TextField size="small" sx={{ width: 140 }} label={shareLabel} value={p.share} onChange={(e) => setPicks((ps) => ps.map((x, j) => (j === i ? { ...x, share: e.target.value } : x)))} inputProps={{ 'data-testid': 'landowner-share' }} />
                )}
                <IconButton size="small" aria-label="移除" onClick={() => setPicks((ps) => ps.filter((_, j) => j !== i))}><DeleteIcon fontSize="small" /></IconButton>
              </Stack>
            ))}
          </Box>
        )}
        {missing.length > 0 && <Typography variant="body2" color="warning.dark" data-testid="landowner-missing">存檔前還缺：{missing.join('、')}</Typography>}
      </>}
      after={mode === 'allocation' ? '列表租金格從「等別人」變成「建立租金規則」。' : multi && method === 'later'
        ? '地主記到案場；租金格會標「等別人：地主比例待提供」。下一步補合約。'
        : '地主記到案場（分配從今天起生效）；下一步補合約。統編、聯絡方式、銀行帳戶之後在地主頁補。'}
      error={error}
      buttons={[{ label: mode === 'allocation' ? '存分配' : '存地主', onClick: save, disabled: saving || missing.length > 0, testId: 'landowner-save' }]}
    />
  );
};
