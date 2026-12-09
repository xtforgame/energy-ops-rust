import * as React from 'react';
import { Box, Button, Link, MenuItem, Stack, TextField, Typography, useMediaQuery, useTheme } from '@mui/material';
import { useNavigate } from 'react-router-dom';
import { energyHttp, energyBase } from '@/api/energy';
import { useSelection } from '@/platform/selection/store';
import { jvTokens } from '../shared';
import type { SiteReadiness } from '../SiteLanes';
import { stationRoute } from '../routes';
import { TypePicker } from './TypePicker';
import RentRuleContract from '../RentRuleContract';
import { CODE_LABEL, GROUPS, TYPES_BY_CODE, TYPE_LABEL, buildPayload, invalidIn, isEmpty, isRequiredField, missingIn, visibleFields, type Answers, type Ctx, type FieldDef, type GroupDef } from './groups';

/**
 * 卡 20261209-1202：租金規則「案場管理頁」與「交辦任務頁」共用的部件。版面照使用者確認的示意：
 * 頁首（返回＋h1）→ 淡色「合約已帶入」條 → 左邊分組表單、右邊淡色唯讀合約資料（手機移到表單下方）。
 * 可修改的欄位一律完整外框；必填未填＝橘框淡橘底＋「待填」（aria-invalid／aria-describedby）。
 */
export const WARN = jvTokens.warn;
const WARN_BG = '#FDF1EA';

/* ---------------- 資料：案場兩條線 context ＋ 規則 ---------------- */

export interface RuleEntry { id: number; version: number; rule: Answers }
export interface Source {
  base: string; item: SiteReadiness; entry: RuleEntry | null; canManage: boolean; ctx: Ctx;
  contract: any; defaultPayee: string; code: string;
}

/** 讀這個案場的兩條線（合約、受款歧義、規則 id）與規則清單。ruleParam：'new'＝新增；數字＝那一條；空＝目前那條（沒有就新增）。 */
export function useRentRuleSource(stationId: number, ruleParam: string | null) {
  const orgId = useSelection()?.organizationId;
  const base = energyBase(orgId);
  const [state, setState] = React.useState<{ loading: boolean; error: string | null; denied: boolean; src: Source | null }>({ loading: true, error: null, denied: false, src: null });
  React.useEffect(() => {
    if (!orgId) return;
    let live = true;
    (async () => {
      try {
        const [{ data: r }, { data: rules }] = await Promise.all([
          energyHttp.get(`${base}/station-readiness`, { params: { stationId } }),
          energyHttp.get(`${base}/stations/${stationId}/rent-rules`),
        ]);
        const item: SiteReadiness | undefined = r?.items?.[0];
        if (!item) throw new Error('not found');
        const c = item.context ?? {};
        const contract = c.contract ?? null;
        const code: string = contract?.rentCalcCode ?? '';
        const allowedTypes = code in TYPES_BY_CODE ? TYPES_BY_CODE[code] : Object.keys(TYPE_LABEL);
        const owners: Array<{ id: number; name: string }> = c.owners ?? [];
        const contractOwners = owners.filter((o) => contract?.landownerIds?.includes(o.id));
        const ambiguous = !!c.payeeUnverified;
        const defaultPayee = !ambiguous && contractOwners.length === 1 ? contractOwners[0].name : '';
        const wantId = ruleParam === 'new' ? null : ruleParam ? Number(ruleParam) : (c.ruleId ?? null);
        const found = wantId ? (rules.items ?? []).find((e: any) => e.id === wantId) : null;
        const entry: RuleEntry | null = found ? { id: found.id, version: found.version, rule: found.rule } : null;
        // 受款對象：新規則且合約出租方唯一、無歧義時帶入唯讀；有歧義、帶不出來、或編輯既有規則（資產管理核實後可能要改）時可填。
        const payeeEditable = ambiguous || !defaultPayee || !!entry;
        if (live) setState({ loading: false, error: null, denied: false, src: { base, item, entry, canManage: rules.canManage === true && r.canManage === true, ctx: { allowedTypes, payeeEditable, code, contractNo: contract?.contractNo ?? null, base, stationId }, contract, defaultPayee, code } });
      } catch (e: any) {
        if (live) setState({ loading: false, error: e?.response?.status === 403 ? null : '讀不到這個案場的資料，請重新整理。', denied: e?.response?.status === 403, src: null });
      }
    })();
    return () => { live = false; };
  }, [orgId, base, stationId, ruleParam]);
  return state;
}

/** 新規則的起始答案：只帶已知且不必再確認的（受款對象無歧義時、合約限定的唯一類型、合約起日當規則生效日）。 */
export function initialAnswers(src: Source): Answers {
  if (src.entry) {
    const r = src.entry.rule;
    return { ...r, cycleMonths: r.cycleMonths == null ? '' : String(r.cycleMonths), transfer: r.transfer == null ? '' : String(r.transfer),
      leaseStatus: r.leaseEvidence?.status ?? 'missing', leaseAttachmentIds: r.leaseEvidence?.attachmentIds ?? [] };
  }
  return {
    payee: src.defaultPayee, calculationType: src.ctx.allowedTypes[0] ?? '', validFrom: src.contract?.validFrom ?? '',
    percent: '', basis: '', transfer: '', rounding: '', taxPercent: '', taxMode: '', cycleMonths: '', cycleAnchor: '', ruleSource: '', paymentDeadline: '', invoiceTiming: '',
    leaseStatus: 'missing', leaseAttachmentIds: [],
  };
}

/* ---------------- 本分頁暫存：換階段、重整、瀏覽器返回都不掉；取消時清掉 ---------------- */

const draftKey = (stationId: number, entry: RuleEntry | null) => `eo.rentRuleDraft.${stationId}.${entry ? `${entry.id}.v${entry.version}` : 'new'}`;

export function useSessionAnswers(stationId: number, src: Source | null) {
  const key = src ? draftKey(stationId, src.entry) : null;
  const [answers, setAnswers] = React.useState<Answers | null>(null);
  React.useEffect(() => {
    if (!src || !key) return;
    let saved: Answers | null = null;
    try { saved = JSON.parse(sessionStorage.getItem(key) ?? 'null'); } catch { saved = null; }
    setAnswers(saved ?? initialAnswers(src));
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = React.useCallback((k: string, v: any) => setAnswers((a) => {
    const n = { ...(a ?? {}), [k]: v };
    if (key) try { sessionStorage.setItem(key, JSON.stringify(n)); } catch { /* ignore */ }
    return n;
  }), [key]);
  const clear = React.useCallback(() => { if (key) try { sessionStorage.removeItem(key); } catch { /* ignore */ } }, [key]);
  return { answers, set, clear };
}

/* ---------------- 版面 ---------------- */

export const RentRuleLayout: React.FC<{
  src: Source; title: string; backHref: string; backLabel: string; children: React.ReactNode;
}> = ({ src, title, backHref, backLabel, children }) => {
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down('md'));
  const c = src.contract;
  const strip = [
    src.item.name,
    c ? `合約 ${c.contractNo}` : '沒有生效合約',
    src.code ? `${src.code} ${CODE_LABEL[src.code] ?? ''}` : (c ? '租金代號未填' : null),
  ].filter(Boolean) as string[];
  const aside = (
    <Box component="aside" aria-label="合約資料・唯讀" data-testid="rr-aside" sx={{ bgcolor: jvTokens.hoverBg, borderRadius: 1, px: 2.5, py: 2, color: jvTokens.textSecondary }}>
      <Typography component="h2" sx={{ fontSize: 15, fontWeight: 700, mb: 1 }}>合約資料・唯讀</Typography>
      <Box component="dl" sx={{ m: 0, display: phone ? 'grid' : 'block', gridTemplateColumns: '7em 1fr', '& dt': { fontSize: 13, color: jvTokens.caption }, '& dd': { m: 0, mb: phone ? 0.5 : 1.5, fontSize: 15 } }}>
        {!src.ctx.payeeEditable && <><dt>受款對象</dt><dd data-testid="rr-aside-payee">{src.entry?.rule?.payee || src.defaultPayee || '—'}</dd></>}
        <dt>合約期間</dt><dd>{c ? `${c.validFrom ?? '?'} – ${c.validTo ?? '未設迄日'}` : '—'}</dd>
        {src.entry && <><dt>目前狀態</dt><dd>{src.entry.rule.status === 'confirmed' ? `已確認（第 ${src.entry.version} 版）` : `草稿（第 ${src.entry.version} 版，尚未生效）`}</dd></>}
      </Box>
    </Box>
  );
  return (
    <Box sx={{ width: '100%', maxWidth: 1080, mx: 'auto', px: { xs: 0, md: 1 }, pt: { xs: 0.5, md: 1 }, pb: 6 }} data-testid="rr-page">
      <Link href={`#${backHref}`} underline="hover" sx={{ display: 'inline-block', mt: { xs: 0.5, md: 1 }, fontSize: 15 }} data-testid="rr-back">← {backLabel}</Link>
      <Typography component="h1" sx={{ fontSize: { xs: 22, md: 28 }, fontWeight: 700, mt: 1, mb: { xs: 1, md: 2 } }} data-testid="rr-title" tabIndex={-1}>{title}</Typography>
      <Stack direction="row" flexWrap="wrap" columnGap={3} rowGap={0.25} sx={{ bgcolor: jvTokens.hoverBg, borderRadius: 1, px: { xs: 1.5, md: 2.5 }, py: { xs: 1, md: 1.5 }, mb: { xs: 1.5, md: 2.5 }, fontSize: { xs: 14, md: 15 } }} data-testid="rr-strip">
        <Box component="span" sx={{ color: jvTokens.primary, fontWeight: 700 }}>合約已帶入</Box>
        {strip.map((s) => <Box component="span" key={s}>{s}</Box>)}
      </Stack>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'minmax(0,1fr) 260px' }, gap: { xs: 2, md: 2.5 }, alignItems: 'start' }}>
        <Box sx={{ minWidth: 0 }}>{children}</Box>
        {aside}
      </Box>
    </Box>
  );
};

/* ---------------- 欄位 ---------------- */

export const fieldId = (k: string) => `rr-${k}`;

export const FieldControl: React.FC<{ f: FieldDef; a: Answers; ctx: Ctx; onChange: (k: string, v: any) => void; error?: string | null }> = ({ f, a, ctx, onChange, error }) => {
  const v = a[f.key];
  const missing = isRequiredField(f, a) && isEmpty(v);
  const id = fieldId(f.key);
  const noteId = `${id}-note`;
  const options: Array<[string, string]> = f.key === 'calculationType'
    ? [...ctx.allowedTypes.map((t): [string, string] => [t, TYPE_LABEL[t] ?? t]), ...(v && !ctx.allowedTypes.includes(v) ? [[String(v), `${TYPE_LABEL[v] ?? v}（尚未支援確認）`] as [string, string]] : [])]
    : (f.options ?? []);
  const select = f.kind === 'select' || f.kind === 'bool';
  return (
    <Box sx={{ gridColumn: f.wide ? '1 / -1' : undefined, minWidth: 0 }} data-testid={`rr-field-${f.key}`} data-missing={missing ? '1' : '0'}>
      <Box component="label" htmlFor={id} id={`${id}-label`} sx={{ display: 'flex', alignItems: 'center', gap: 0.75, fontSize: 14, fontWeight: 600, color: jvTokens.textSecondary, mb: 0.75 }}>
        {f.label}
        {missing && <Box component="span" id={noteId} data-testid="rr-needed" sx={{ fontSize: 12, fontWeight: 700, color: WARN, bgcolor: WARN_BG, px: 0.75, py: 0.125, borderRadius: 0.5 }}>待填</Box>}
      </Box>
      {f.kind === 'attachments' ? (
        // 審查 1：原本案場頁 modal 的「合約帶入與租約備件」——選本案場合約、勾附件、上傳；帶入合約來源／效期／付款條件（只補空白）。
        <Box id={id} tabIndex={-1} data-testid="rr-input-leaseAttachmentIds" aria-labelledby={`${id}-label`} aria-invalid={missing || undefined} aria-describedby={missing ? noteId : undefined}
          sx={{ border: `${missing ? 2 : 1}px solid ${missing ? WARN : '#8E8A9C'}`, bgcolor: missing ? WARN_BG : '#fff', borderRadius: 1, px: 1.5, py: 1, outline: 'none' }}>
          <Typography variant="body2" sx={{ mb: 0.5 }} data-testid="rr-lease-selected">已關聯附件：{isEmpty(v) ? '無' : (v as number[]).map((x) => `#${x}`).join('、')}</Typography>
          {ctx.base && ctx.stationId && (
            <RentRuleContract base={ctx.base} stationId={ctx.stationId} ids={Array.isArray(v) ? v : []} onIds={(ids) => onChange(f.key, ids)}
              onUse={(vals) => Object.entries(vals).forEach(([k, x]) => { if (x != null && x !== '' && (k === 'payee' || isEmpty(a[k]))) onChange(k, x); })} />
          )}
        </Box>
      ) : f.key === 'calculationType' ? (
        <TypePicker id={id} labelId={`${id}-label`} noteId={noteId} missing={missing} value={v ?? ''} types={ctx.allowedTypes} code={ctx.code ?? ''} contractNo={ctx.contractNo}
          answers={a} onChange={(x) => onChange(f.key, x)} />
      ) : (
      <TextField
        id={id} fullWidth size="small" variant="outlined" select={select} type={select ? undefined : f.kind === 'date' ? 'date' : 'text'}
        value={v == null ? '' : String(v)} onChange={(e) => onChange(f.key, e.target.value)}
        placeholder={f.kind === 'number' ? '輸入數字' : undefined}
        error={!!error} helperText={error ?? f.hint}
        inputProps={{ inputMode: f.kind === 'number' ? 'decimal' : undefined, 'aria-invalid': missing || !!error ? true : undefined, 'aria-describedby': missing ? noteId : undefined, 'data-testid': `rr-input-${f.key}` }}
        SelectProps={select ? { displayEmpty: true, SelectDisplayProps: { 'aria-invalid': missing || !!error || undefined, 'aria-describedby': missing ? noteId : undefined, 'aria-labelledby': `${id}-label` } as any } : undefined}
        sx={{
          '& .MuiOutlinedInput-root': { bgcolor: missing ? WARN_BG : '#fff', minHeight: 42 },
          '& .MuiOutlinedInput-notchedOutline': { borderColor: missing ? WARN : '#8E8A9C', borderWidth: missing ? 2 : 1 },
        }}
      >
        {select && [<MenuItem key="" value=""><Box component="span" sx={{ color: jvTokens.muted }}>請選擇</Box></MenuItem>, ...options.map(([k, l]) => <MenuItem key={k} value={k}>{l}</MenuItem>)]}
      </TextField>
      )}
    </Box>
  );
};

/* ---------------- 群組 ---------------- */

export const GroupPanel: React.FC<{
  g: GroupDef; a: Answers; ctx: Ctx; open: boolean; onToggle?: () => void; onChange: (k: string, v: any) => void; errors?: Record<string, string>;
}> = ({ g, a, ctx, open, onToggle, onChange, errors = {} }) => {
  const n = missingIn(g, a, ctx).length;
  const bodyId = `rr-group-${g.id}`;
  const head = (
    <>
      <Typography component="span" sx={{ fontSize: 17, fontWeight: 700 }}>{g.title}</Typography>
      <Box component="span" sx={{ ml: 'auto', display: 'inline-flex', gap: 2, alignItems: 'center', fontSize: 14 }}>
        {n > 0 && <Box component="span" data-testid="rr-group-missing" sx={{ color: WARN, fontWeight: 700 }}>{n} 項待填</Box>}
        {onToggle && <Box component="span" sx={{ color: jvTokens.caption }}>{open ? '收合 ▴' : '展開 ▾'}</Box>}
      </Box>
    </>
  );
  const barSx = { display: 'flex', alignItems: 'center', gap: 1.5, width: '100%', textAlign: 'left' as const, px: 2.5, py: 1.75, border: 0, bgcolor: 'transparent', color: 'inherit', font: 'inherit',
    borderLeft: open ? `4px solid ${jvTokens.primary}` : '4px solid transparent' };
  return (
    <Box component="section" aria-labelledby={`${bodyId}-h`} data-testid={`rr-group-${g.id}`} data-missing-count={n}
      sx={{ bgcolor: '#fff', border: `1px solid ${jvTokens.border}`, borderRadius: 1.25, mb: 1.25, overflow: 'hidden' }}>
      <Typography component="h2" id={`${bodyId}-h`} sx={{ m: 0, fontSize: 'inherit' }}>
        {onToggle ? (
          <Box component="button" type="button" onClick={onToggle} aria-expanded={open} aria-controls={bodyId} data-testid={`rr-toggle-${g.id}`}
            sx={{ ...barSx, cursor: 'pointer', '&:focus-visible': { outline: `3px solid ${jvTokens.primaryLight}`, outlineOffset: -3 } }}>{head}</Box>
        ) : <Box sx={barSx}>{head}</Box>}
      </Typography>
      <Box id={bodyId} hidden={!open} sx={{ borderTop: `1px solid ${jvTokens.hairline}`, px: 2.5, pt: 2, pb: 2.5, display: open ? 'grid' : 'none', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: '16px 18px' }}>
        {visibleFields(g, a, ctx).map((f) => <FieldControl key={f.key} f={f} a={a} ctx={ctx} onChange={onChange} error={errors[f.key]} />)}
      </Box>
    </Box>
  );
};

/** 一組的檢查結果：先缺項、後格式；回傳第一個要處理的欄位與一句說明。 */
export function checkGroup(g: GroupDef, a: Answers, ctx: Ctx): { first: string; message: string; errors: Record<string, string> } | null {
  const miss = missingIn(g, a, ctx);
  const bad = invalidIn(g, a, ctx);
  if (!miss.length && !bad.length) return null;
  const errors = Object.fromEntries(bad.map((b) => [b.field.key, b.message]));
  if (miss.length) return { first: miss[0].key, errors, message: `「${g.title}」還有 ${miss.length} 項待填：${miss.map((f) => f.label).join('、')}。` };
  return { first: bad[0].field.key, errors, message: bad[0].message + '。' };
}
export function focusField(key: string) {
  requestAnimationFrame(() => {
    const el = document.getElementById(fieldId(key));
    el?.scrollIntoView?.({ block: 'center' });
    (el as HTMLElement | null)?.focus();
  });
}

/* ---------------- 核對清單 ---------------- */

const display = (f: FieldDef, v: any, ctx: Ctx) => {
  if (isEmpty(v)) return null;
  if (f.key === 'calculationType') return TYPE_LABEL[v] ?? v;
  if (f.kind === 'attachments') return (v as number[]).map((x) => `附件 #${x}`).join('、');
  const o = (f.options ?? []).find(([k]) => k === String(v));
  return o ? o[1] : String(v);
};

export const ReviewList: React.FC<{ a: Answers; ctx: Ctx; onChangeGroup: (g: GroupDef) => void; src: Source }> = ({ a, ctx, onChangeGroup, src }) => (
  <Box data-testid="rr-review">
    {GROUPS.map((g) => {
      const fields = visibleFields(g, a, ctx);
      const extra: Array<[string, string]> = g.id === 'calc' ? [
        ...(!ctx.payeeEditable ? [['受款對象', a.payee || src.defaultPayee || '—'] as [string, string]] : []),
        ...(ctx.allowedTypes.length <= 1 ? [['租金類型', TYPE_LABEL[a.calculationType] ?? '目前沒有可確認的計算方式'] as [string, string]] : []),
      ] : [];
      return (
        <Box key={g.id} component="section" aria-labelledby={`rv-${g.id}`} sx={{ bgcolor: '#fff', border: `1px solid ${jvTokens.border}`, borderRadius: 1.25, mb: 1.25 }}>
          <Stack direction="row" alignItems="center" sx={{ px: 2.5, py: 1.5, borderBottom: `1px solid ${jvTokens.hairline}` }}>
            <Typography component="h2" id={`rv-${g.id}`} sx={{ fontSize: 17, fontWeight: 700 }}>{g.title}</Typography>
            <Button size="small" onClick={() => onChangeGroup(g)} sx={{ ml: 'auto' }} data-testid={`rr-change-${g.id}`}>
              更改<Box component="span" sx={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>{g.title}</Box>
            </Button>
          </Stack>
          <Box component="dl" sx={{ m: 0, px: 2.5, py: 1.5, display: 'grid', gridTemplateColumns: { xs: '8.5em 1fr', sm: '11em 1fr' }, rowGap: 0.75, '& dt': { color: jvTokens.caption, fontSize: 14 }, '& dd': { m: 0 } }}>
            {extra.map(([l, v]) => <React.Fragment key={l}><dt>{l}</dt><dd>{v}</dd></React.Fragment>)}
            {fields.filter((f) => f.key !== 'payee' || ctx.payeeEditable).map((f) => {
              const v = display(f, a[f.key], ctx);
              const need = isRequiredField(f, a) && v == null;
              return (
                <React.Fragment key={f.key}>
                  <dt>{f.label.replace('（選填）', '')}</dt>
                  <dd data-testid={`rr-review-${f.key}`} style={need ? { color: WARN, fontWeight: 700 } : undefined}>{v ?? (need ? '待填' : '未填')}</dd>
                </React.Fragment>
              );
            })}
          </Box>
        </Box>
      );
    })}
  </Box>
);

/** 沒有主檔維護權：只說明與返回，不給表單（後端授權不變）。 */
/** 確認的限制：合約代號沒有可確認的類型，或既有規則是尚未支援的類型（只能存草稿，原類型與來源資料保留）。 */
export function confirmLimit(src: Source, a: Answers): string | null {
  if (src.ctx.allowedTypes.length === 0) return `合約代號 ${src.code} 目前沒有可確認的計算方式，只能存草稿。`;
  if (a.calculationType && !TYPE_LABEL[a.calculationType]) return `此規則類型（${a.calculationType}）尚未支援確認；可以補資料並存草稿，不會轉換為比例租金。`;
  return null;
}
/** 已確認的規則不給「存草稿」：存草稿會把它改回待確認、停止排期。 */
export const canSaveDraft = (src: Source) => src.entry?.rule?.status !== 'confirmed';

export const NoPermission: React.FC<{ backHref: string }> = ({ backHref }) => (
  <Box sx={{ maxWidth: 720, mx: 'auto', py: 3 }} data-testid="rr-denied">
    <Link href={`#${backHref}`}>← 返回</Link>
    <Typography component="h1" sx={{ fontSize: 24, fontWeight: 700, my: 2 }}>需要主檔維護權限</Typography>
    <Typography>設定租金規則要有主檔維護權限（目前是系統管理員）。你仍可在案場頁看規則內容。</Typography>
  </Box>
);

export const useBack = (stationId: number, from: string | null) => {
  const navigate = useNavigate();
  const target = from && from.startsWith('/') && !from.startsWith('//') ? from : stationRoute(stationId);
  return { target, go: () => navigate(target) };
};

/* ---------------- 儲存 ---------------- */

/**
 * 存草稿（pending，不擋缺項）或確認（confirmed，要零缺項）。編輯既有規則時帶版本號，被別人改過回 409，不覆蓋。
 * 後端核准規則不變：確認時後端照樣再驗一次。
 */
export async function saveRule(src: Source, a: Answers, status: 'pending' | 'confirmed'): Promise<string | null> {
  const body = buildPayload(src.entry?.rule ?? null, a, src.ctx, status);
  try {
    await energyHttp.post(`${src.base}/stations/${src.item.stationId}/rent-rules`, {
      ...body, ...(src.entry ? { id: src.entry.id, expectedVersion: src.entry.version } : {}),
    });
    return null;
  } catch (e: any) {
    if (e?.response?.status === 409) return '這條規則剛被別人更新，這次沒有存。請返回後重新開啟，看過最新內容再改。';
    if (e?.response?.status === 403) return '沒有權限：設定租金規則要有主檔維護權限。';
    return e?.response?.data?.details?.message ?? e?.response?.data?.message ?? '沒有存進去，請核對欄位後再試。';
  }
}
