import * as React from 'react';
import { Autocomplete, Box, Chip, TextField, Typography } from '@mui/material';
import { jvTokens } from '../shared';
import { CODE_LABEL, TYPE_LABEL, isEmpty, type Answers } from './groups';

/**
 * 卡 20261209-1202（使用者 12-09 新增）：租金「計算類型」選取元件，選取元件方向的第一個實際樣板。
 * 這是租金流程裡真正要人比較的選擇：同一份合約代號容許的類型名稱相近、算法不同
 * （R-B：售電收入比例 vs 收入比例與保底比較；R-A：固定 vs 面積；代號空白時 5 種都可選）。
 *
 * 每個選項：名稱・可分辨編號（合約代號-序號）＋一句算法（用這條規則目前填的數值，未填寫「待填」）＋短類型標示。
 * 來源分開寫：「可選哪些類型」來自合約代號；數值來自本規則（尚未確認），不寫成合約條款。
 * 收合時只顯示已選值；可輸入名稱或編號搜尋；鍵盤（↑↓ Enter Esc）與手機沿用 MUI Autocomplete。
 * 只有一種可選時不出現（已知自動帶入，不為展示多一個選擇）。
 */
export interface TypeOption { key: string; name: string; code: string; tag: string; line: string }

const TAG: Record<string, string> = { fixed: '固定租金', areaRate: '面積計租', percentage: '售電分成', percentageFloor: '保底比較', annualReference: '年租參考' };
const UNIT: Record<string, string> = { month: '月', year: '年', cycle: '付款週期' };
const v = (x: any, suffix = '') => (isEmpty(x) ? null : `${x}${suffix}`);
const basisText = (b: any) => (b === 'gross' ? '含稅售電收入' : b === 'untaxed' ? '未稅售電收入' : '售電收入');

/** 一句算法：只用真實資料（本規則目前填的值）；缺的寫「待填」，不推定。 */
export function algorithmLine(type: string, a: Answers): string {
  const pct = v(a.percent, '%') ?? '比例待填';
  switch (type) {
    case 'fixed': return `每${UNIT[a.fixedUnit] ?? '期'}固定 ${v(a.fixedAmount, ' 元') ?? '金額待填'}${isEmpty(a.fixedUnit) ? '（期間單位待填）' : ''}，不看電費單。`;
    case 'areaRate': { const area = v(a.area, ` ${a.areaUnit ?? ''}`.trimEnd()); return `${area ? `面積 ${area}` : '面積待填'} × 每單位 ${v(a.unitRate, ' 元') ?? '單價待填'}，每${UNIT[a.ratePeriod] ?? '期'}計。`; }
    case 'percentage': return `${basisText(a.basis)} × ${pct}，依當期電費單計算。`;
    case 'percentageFloor': return `${basisText(a.basis)} × ${pct}，與保底 ${v(a.minimumRent, ' 元') ?? '金額待填'} 比較取高。`;
    case 'annualReference': return `契約年租金 ${v(a.annualRent, ' 元') ?? '待填'}，與售電收入 × ${pct} 比較（門檻 ${v(a.tolerancePercent, '%') ?? '待填'}）。`;
    default: return '此類型尚未支援確認，只能存草稿。';
  }
}

export function typeOptions(types: string[], code: string, a: Answers): TypeOption[] {
  return types.map((t, i) => ({ key: t, name: TYPE_LABEL[t] ?? t, code: `${code || '類型'}-${i + 1}`, tag: TAG[t] ?? '未支援', line: algorithmLine(t, a) }));
}

const norm = (s: string) => s.replace(/[\s・·\-－]/g, '').toLowerCase();
/** 搜尋：名稱、編號（R-B-2、rb2 都可）、類型標示。 */
export const matchesQuery = (o: TypeOption, q: string) => !norm(q) || norm(o.name + o.code + o.tag).includes(norm(q));

export const TypePicker: React.FC<{
  id: string; labelId: string; noteId?: string; missing: boolean; value: string; types: string[]; code: string; contractNo?: string | null;
  answers: Answers; onChange: (v: string) => void;
}> = ({ id, labelId, noteId, missing, value, types, code, contractNo, answers, onChange }) => {
  // 選項物件要穩定：Autocomplete 看到 value 換了新物件會把搜尋字重設回已選值（搜尋被清掉）。
  // 只有類型、代號或選項說明用到的數值變了才重建。
  const valueKeys = ['percent', 'basis', 'fixedAmount', 'fixedUnit', 'area', 'areaUnit', 'unitRate', 'ratePeriod', 'minimumRent', 'annualRent', 'tolerancePercent'];
  const sig = JSON.stringify([types, code, value, valueKeys.map((k) => answers[k] ?? null)]);
  const options = React.useMemo(() => typeOptions(value && !types.includes(value) ? [...types, value] : types, code, answers), [sig]); // eslint-disable-line react-hooks/exhaustive-deps
  const selected = React.useMemo(() => options.find((o) => o.key === value) ?? null, [options, value]);
  const [open, setOpen] = React.useState(false);
  const hasValues = ['percent', 'fixedAmount', 'area', 'unitRate', 'minimumRent', 'annualRent'].some((k) => !isEmpty(answers[k]));
  return (
    <Box>
      <Autocomplete
        id={id} options={options} value={selected} disableClearable={!!selected} openOnFocus autoHighlight
        open={open} onOpen={() => setOpen(true)} onClose={() => setOpen(false)}
        getOptionLabel={(o) => `${o.name}・${o.code}`} isOptionEqualToValue={(o, x) => o.key === x.key}
        filterOptions={(opts, s) => opts.filter((o) => matchesQuery(o, s.inputValue))}
        onChange={(_, o) => o && onChange(o.key)}
        noOptionsText="沒有符合的類型；可輸入名稱或編號（例如 R-B-2）"
        renderOption={({ key, ...props }, o) => (
          <Box component="li" key={key} {...props} data-testid={`rr-type-option-${o.key}`}
            sx={{ display: 'block !important', py: '10px !important', borderTop: `1px solid ${jvTokens.hairline}` }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              <Typography component="span" sx={{ fontWeight: 700 }}>{o.name}・{o.code}</Typography>
              <Chip size="small" label={o.tag} sx={{ ml: 'auto', bgcolor: jvTokens.hoverBg, fontWeight: 600 }} />
            </Box>
            <Typography component="span" variant="body2" sx={{ display: 'block', color: jvTokens.textSecondary, mt: 0.25 }}>{o.line}</Typography>
          </Box>
        )}
        renderInput={(p) => (
          <TextField {...p} size="small" variant="outlined" placeholder="搜尋類型名稱或編號"
            inputProps={{ ...p.inputProps, 'data-testid': 'rr-input-calculationType', 'aria-labelledby': labelId, 'aria-invalid': missing || undefined, 'aria-describedby': [missing ? noteId : null, `${id}-source`].filter(Boolean).join(' ') }}
            InputProps={{ ...p.InputProps, endAdornment: <>{selected && !open && <Chip size="small" label={selected.tag} sx={{ mr: 0.5, bgcolor: jvTokens.hoverBg }} data-testid="rr-type-tag" />}{p.InputProps.endAdornment}</> }}
            sx={{ '& .MuiOutlinedInput-root': { bgcolor: missing ? '#FDF1EA' : '#fff', minHeight: 42 }, '& .MuiOutlinedInput-notchedOutline': { borderColor: missing ? jvTokens.warn : '#8E8A9C', borderWidth: missing ? 2 : 1 } }}
          />
        )}
      />
      <Typography id={`${id}-source`} variant="caption" sx={{ display: 'block', mt: 0.5, color: jvTokens.caption }} data-testid="rr-type-source">
        {code ? `可選類型依合約${contractNo ? ` ${contractNo}` : ''} 的租金代號 ${code}（${CODE_LABEL[code] ?? ''}）` : '合約租金代號未填，五種類型都可選'}
        {hasValues ? '；選項裡的數值是本規則填寫的，尚未確認' : ''}
      </Typography>
    </Box>
  );
};
