import * as React from 'react';
import { Alert, Box, Button, Stack, TextField, Typography } from '@mui/material';
import { displayText, sourceLabels, type SourceKind, type ValueState } from './fieldTiers';

/**
 * 欄位分級共用元件（準則見 fieldTiers.ts 與 docs/2026-12-08-前端欄位分級準則.md）。
 * - FieldList：唯讀「欄名：值」清單，單層、無外框；手機一欄，桌面兩欄。唯讀列不進 Tab 順序。
 * - PendingList：② 待補集中，每項一個按鈕直接開到該欄（鍵盤可達）。
 * - EditableFieldGroup：③ 已帶入可核對；按「修改本次申請」才出現輸入框，取消回復已存值。
 */

/** 選填欄位收合區：原生 details/summary、無外框；收起時摘要列出已填值。forceOpen 只負責打開（例如有錯誤時）。 */
export const FormDisclosure: React.FC<{ title: string; summary?: React.ReactNode; forceOpen?: boolean; testId?: string; children: React.ReactNode }> = ({ title, summary, forceOpen, testId, children }) => {
  const ref = React.useRef<HTMLDetailsElement>(null);
  React.useEffect(() => { if (forceOpen && ref.current) ref.current.open = true; }, [forceOpen]);
  return (
    <Box sx={{ '& > details > summary': { cursor: 'pointer', py: 0.5 }, '& > details[open] > summary .disclosure-values': { display: 'none' } }}>
      <details ref={ref} data-testid={testId}>
        <summary>
          <Typography component="span" fontWeight={600}>{title}</Typography>
          {summary && <Typography className="disclosure-values" component="span" variant="body2" color="text.secondary" sx={{ ml: 1 }}>{summary}</Typography>}
        </summary>
        <Stack gap={2} sx={{ pt: 1.5 }}>{children}</Stack>
      </details>
    </Box>
  );
};


export type TierRow = {
  key: string;
  label: string;
  value: string | null | undefined;
  state: ValueState;
  source?: SourceKind;
  /** 來源的原文（例如後端 source 字串），放在標籤的 title 供查證。 */
  sourceDetail?: string;
  /** 金額這類要放大的主要值。 */
  emphasis?: boolean;
  /** 跨兩欄（長文字）。 */
  wide?: boolean;
  input?: 'text' | 'date' | 'multiline';
};

export const fieldDomId = (prefix: string, key: string) => `${prefix}-field-${key}`;

/** 開啟編輯後，等輸入框畫出來再聚焦（最多等 10 個 frame）。 */
const later = (fn: () => void) => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(fn) : setTimeout(fn, 16));
export function focusFieldLater(id: string) {
  let tries = 0;
  const attempt = () => {
    const el = document.getElementById(id) as HTMLElement | null;
    if (el) { el.focus(); el.scrollIntoView?.({ block: 'center' }); return; }
    if (tries++ < 10) later(attempt);
  };
  later(attempt);
}

export function SourceTag({ kind, detail }: { kind?: SourceKind; detail?: string }) {
  if (!kind) return null;
  const color = kind === 'draft' ? 'secondary.main' : kind === 'stationDefault' ? 'info.main' : kind === 'pinned' ? 'warning.dark' : 'text.secondary';
  return (
    <Typography component="span" variant="caption" title={detail} data-source={kind}
      sx={{ ml: 1, color, whiteSpace: 'nowrap', fontWeight: kind === 'draft' ? 700 : 400 }}>
      {sourceLabels[kind]}
    </Typography>
  );
}

function ValueText({ row }: { row: TierRow }) {
  const text = displayText(row.value, row.state);
  const tone = row.state === 'missing' ? 'warning.dark' : row.state === 'notProvided' || row.state === 'notApplicable' ? 'text.secondary' : 'text.primary';
  return (
    <Typography component="span" sx={{ color: tone, fontWeight: row.emphasis ? 700 : row.state === 'missing' ? 700 : 500, fontSize: row.emphasis ? 22 : 16, overflowWrap: 'anywhere', whiteSpace: row.input === 'multiline' ? 'pre-wrap' : undefined }}>
      {text}
      {row.state === 'zero' && <Typography component="span" variant="caption" sx={{ ml: 1, color: 'text.secondary' }}>（已確認為 0）</Typography>}
      {row.state === 'uncertain' && <Typography component="span" variant="caption" sx={{ ml: 1, color: 'warning.dark' }}>（待確認）</Typography>}
    </Typography>
  );
}

export function FieldList({ rows, testId, singleColumn }: { rows: TierRow[]; testId?: string; singleColumn?: boolean }) {
  if (!rows.length) return null;
  return (
    <Box component="dl" data-testid={testId} sx={{ m: 0, display: 'grid', gridTemplateColumns: singleColumn ? '1fr' : { xs: '1fr', md: '1fr 1fr' }, columnGap: 4, rowGap: { xs: 1, md: 1.25 } }}>
      {rows.map((row) => (
        <Box key={row.key} data-field={row.key} data-state={row.state} sx={{ gridColumn: row.wide ? '1 / -1' : undefined, minWidth: 0 }}>
          <Typography component="dt" variant="caption" color="text.secondary" sx={{ display: 'block' }}>
            {row.label}<SourceTag kind={row.source} detail={row.sourceDetail} />
          </Typography>
          <Box component="dd" sx={{ m: 0 }}><ValueText row={row} /></Box>
        </Box>
      ))}
    </Box>
  );
}

export type PendingItem = { key: string; label: string; reason?: string; actionLabel?: string; onAction?: () => void; href?: string };

export function PendingList({ items, doneText, editingKeys = [], title = '還缺什麼' }: { items: PendingItem[]; doneText: string; editingKeys?: string[]; title?: string }) {
  const remaining = items.filter(item => !editingKeys.includes(item.key));
  const openCount = items.length - remaining.length;
  if (!items.length) return <Alert severity="success" data-testid="pending-none" sx={{ mb: 2 }}>{doneText}</Alert>;
  return (
    <Alert severity="warning" data-testid="pending-list" sx={{ mb: 2, '& .MuiAlert-message': { width: '100%' } }}>
      <Typography fontWeight={700} component="h3" sx={{ fontSize: 16, mb: 0.5 }}>{title}（{items.length} 項）</Typography>
      {openCount > 0 && <Typography variant="body2">下方已開啟 {openCount} 個待補欄位</Typography>}
      <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
        {remaining.map((item) => (
          <Box component="li" key={item.key} data-pending={item.key} sx={{ py: 0.25 }}>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={{ xs: 0, sm: 1 }} alignItems={{ sm: 'center' }}>
              <Typography component="span" fontWeight={600}>{item.label}</Typography>
              {item.reason && <Typography component="span" variant="body2" color="text.secondary">{item.reason}</Typography>}
              {item.onAction && <Button size="small" onClick={item.onAction} sx={{ alignSelf: 'flex-start' }}>{item.actionLabel ?? '前往填寫'}</Button>}
              {!item.onAction && item.href && <Button size="small" href={item.href} sx={{ alignSelf: 'flex-start' }}>{item.actionLabel ?? '前往設定'}</Button>}
            </Stack>
          </Box>
        ))}
      </Box>
    </Alert>
  );
}

// null：核對；陣列：從待補清單打開的欄；all：使用者選擇修改整份申請。
export type FieldEditScope = null | string[] | 'all';

export function openField(scope: FieldEditScope, key?: string): FieldEditScope {
  if (!key || scope === 'all') return 'all';
  return [...new Set([...(scope ?? []), key])];
}

// 保留既有草稿和案場預設的原字串。沒改選時不應產生差異，也不能遺失舊值。
export function contractOptions(saved?: string | null) {
  const withContract = '有合約／簽呈';
  const withoutContract = '無合約';
  if (!saved) return [withContract, withoutContract];
  // 既有單據可能帶 EF 的完整選項路徑或半形斜線。
  const name = saved.replace(/^一般付款\s*(?:>|／)\s*/, '').replaceAll('/', '／');
  if (['有合約', withContract, '有合約簽呈', '有'].includes(name)) return [saved, withoutContract];
  if ([withoutContract, '沒有'].includes(name)) return [withContract, saved];
  return [saved, withContract, withoutContract];
}

export function editingFieldKeys(rows: TierRow[], editableKeys: readonly string[], scope: FieldEditScope) {
  return rows.filter(row => editableKeys.includes(row.key) && (scope === 'all' || scope?.includes(row.key))).map(row => row.key);
}

/**
 * ③ 已帶入、可修正。editing=false：整組是文字清單＋一顆「修改本次申請」。
 * editing=true：可編輯欄換成輸入框（id 用 fieldDomId，待補清單可聚焦），其他欄仍是文字。
 */
export function EditableFieldGroup({
  title, note, rows, editableKeys, canEdit, editing, onStartEdit, onCancel, values, onChange, disabled, idPrefix, testId, editLabel = '修改本次申請', footer,
}: {
  title: string; note?: React.ReactNode; rows: TierRow[]; editableKeys: readonly string[]; canEdit: boolean; editing: FieldEditScope;
  onStartEdit: () => void; onCancel: () => void; values: Record<string, string>; onChange: (key: string, value: string) => void;
  disabled?: boolean; idPrefix: string; testId?: string; editLabel?: string; footer?: React.ReactNode;
}) {
  const active = new Set(editingFieldKeys(rows, editableKeys, canEdit ? editing : null));
  const inputs = rows.filter(row => active.has(row.key)).sort((a, b) => Number(b.state === 'missing') - Number(a.state === 'missing'));
  const summary = rows.filter(row => !active.has(row.key) && row.state !== 'missing');
  return (
    <Box component="section" data-testid={testId} aria-label={title} sx={{ mb: 2.5 }}>
      <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1} sx={{ mb: 1, flexWrap: 'wrap' }}>
        <Typography component="h3" fontWeight={700} sx={{ fontSize: 16 }}>{title}</Typography>
        {canEdit && !editing && <Button size="small" variant="outlined" onClick={onStartEdit} disabled={disabled}>{editLabel}</Button>}
        {canEdit && Array.isArray(editing) && <Button size="small" onClick={onStartEdit} disabled={disabled}>修改其他欄位</Button>}
        {canEdit && editing && <Button size="small" onClick={onCancel} disabled={disabled}>取消修改</Button>}
      </Stack>
      {note && <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>{note}</Typography>}
      {editing && (
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, columnGap: 3, rowGap: 2 }}>
          {inputs.map(row => (
            <TextField key={row.key} variant="standard" select={row.key === 'contractOption'} id={fieldDomId(idPrefix, row.key)} size="small" fullWidth disabled={disabled}
              label={row.label} type={row.input === 'date' ? 'date' : 'text'} multiline={row.input === 'multiline'} minRows={row.input === 'multiline' ? 2 : undefined}
              slotProps={{ inputLabel: { shrink: true }, select: { native: true }, htmlInput: { 'aria-required': row.state === 'missing' || undefined } }}
              value={values[row.key] ?? ''} onChange={(e) => onChange(row.key, e.target.value)}
              error={row.state === 'missing' && !(values[row.key] ?? '').trim()}
              helperText={row.state === 'missing' ? '本次待補' : row.source ? `目前來源：${sourceLabels[row.source]}${row.source === 'stationDefault' ? '（在這裡改只影響本次）' : row.source === 'draft' ? '（清空後恢復案場預設或系統值）' : row.source === 'pinned' ? '（已存在本期，不跟隨之後的預設變動；清空即恢復跟隨）' : ''}` : undefined}
              sx={{ gridColumn: row.wide ? '1 / -1' : undefined }}>
              {row.key === 'contractOption' && [
                <option key="" value="">—</option>,
                ...contractOptions(row.value).map(value => <option key={value} value={value}>{value}</option>),
              ]}
            </TextField>
          ))}
        </Box>
      )}
      {summary.length > 0 && (Array.isArray(editing) ? (
        <Box component="details" sx={{ mt: 2 }}>
          <Box component="summary" sx={{ cursor: 'pointer', mb: 1 }}>查看其他申請資料（{summary.length}）</Box>
          <FieldList rows={summary} />
        </Box>
      ) : <Box sx={{ mt: editing ? 2 : 0 }}><FieldList rows={summary} /></Box>)}
      {footer}
    </Box>
  );
}
