import * as React from 'react';
import { Alert, Box, MenuItem, TextField, Typography } from '@mui/material';
import { GROUPS, needsEvidence, totalMissing } from '../rentRule/groups';
import { GroupPanel, ReviewList, WARN, canSaveDraft, checkGroup, confirmLimit, focusField, saveRule, useRentRuleSource, useSessionAnswers } from '../rentRule/RentRuleParts';
import { RENT_STAGES } from '../rentRule/routes';
import { energyHttp } from '@/api/energy';
import { confirmBlockers } from '../StationRentRules';
import { TaskShell, apiMessage, known } from './TaskShell';
import type { SiteReadiness } from '../SiteLanes';

/** 合約租金代號 → 可選的規則計算類型（只列這個代號說得通的；R-D 目前沒有可確認的類型）。 */
const TYPES_BY_CODE: Record<string, string[]> = {
  'R-A': ['fixed', 'areaRate'],
  'R-B': ['percentage', 'percentageFloor'],
  'R-C': ['annualReference'],
  'R-D': ['generationTariff'],
};
const TYPE_LABEL: Record<string, string> = {
  fixed: '固定租金', areaRate: '面積計租', percentage: '售電收入比例', percentageFloor: '收入比例與保底比較', annualReference: '年租金參考比較', generationTariff: '度數 × 躉購費率 × 比例',
};
const CODE_LABEL: Record<string, string> = { 'R-0': '不付租金', 'R-A': '固定金額', 'R-B': '售電收入比例', 'R-C': '級距', 'R-D': '度數×躉購費率' };
const UNIT = [['month', '每月'], ['year', '每年'], ['cycle', '每付款週期']] as const;

type Form = Record<string, any>;

/**
 * 從列表直接建立或續作案場租金規則。已知的案場、合約、算法、受款對象（無歧義時）都帶入，不必重選。
 * 受款人有歧義（合約出租方≠土地所有權人）時不預填：列出兩邊名單供參考，要人填（研究 Q11）。
 * 「先存待確認」＝草稿；下次從同一格點進來會打開同一條規則接著做。
 *
 * 卡 20261216-0630：Wizard 第 4 步「租金規則」就地填寫（不再跳到另一頁），直接承接第 3 步選好的合約租金類型；
 * 參數欄改成兩欄格線。R-0 由 Wizard 控制器顯示「不需設定」，不會進到這裡。
 */
export const RentRuleTask: React.FC<{ base: string; item: SiteReadiness; open: boolean; onClose: () => void; onDone: () => void }> = ({ base, item, open, onClose, onDone }) => {
  const ctx = item.context ?? {};
  const contract = ctx.contract as any;
  const code: string = contract?.rentCalcCode ?? '';
  const allowed = code in TYPES_BY_CODE ? TYPES_BY_CODE[code] : Object.keys(TYPE_LABEL);
  const owners: Array<{ id: number; name: string }> = ctx.owners ?? [];
  const ambiguous = !!ctx.payeeUnverified;
  const contractOwners = owners.filter((o) => contract?.landownerIds?.includes(o.id));
  const allocOwners = owners.filter((o) => (ctx.allocationOwnerIds ?? []).includes(o.id));
  const defaultPayee = !ambiguous && contractOwners.length === 1 ? contractOwners[0].name : '';
  const endpoint = `${base}/stations/${item.stationId}/rent-rules`;

  const [form, setForm] = React.useState<Form>({});
  const [editing, setEditing] = React.useState<{ id: number; version: number } | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setError(null);
    const fresh: Form = {
      status: 'pending', payee: defaultPayee, ruleSource: '', calculationType: allowed.length === 1 ? allowed[0] : (allowed[0] ?? ''),
      validFrom: contract?.validFrom ?? '', validTo: null, cycleAnchor: '', cycleMonths: '', taxPercent: '', rounding: '',
      basis: '', percent: '', transfer: null, fixedAmount: '', fixedUnit: '', invoiceTiming: 'unknown',
      leaseEvidence: { status: 'missing', attachmentIds: [] },
    };
    if (!ctx.ruleId) { setForm(fresh); setEditing(null); return; }
    // 續作：打開同一條規則（版本號用來防止覆蓋別人剛改過的版本）。
    energyHttp.get(endpoint).then(({ data }) => {
      const entry = (data.items ?? []).find((e: any) => e.id === ctx.ruleId);
      if (entry) { setForm({ ...fresh, ...entry.rule, leaseEvidence: { ...entry.rule.leaseEvidence } }); setEditing({ id: entry.id, version: entry.version }); }
      else { setForm(fresh); setEditing(null); }
    }).catch(() => { setForm(fresh); setEditing(null); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, item.stationId, ctx.ruleId]);

  const set = (k: string, v: any) => setForm((f) => ({ ...f, [k]: v }));
  const kind = form.calculationType;
  const isPct = ['percentage', 'percentageFloor', 'annualReference', 'generationTariff'].includes(kind);
  const blockers = confirmBlockers({ ...form, status: 'confirmed' } as any, isPct, !allowed.includes(kind));

  const save = async (status: 'pending' | 'confirmed') => {
    setSaving(true); setError(null);
    const num = (v: any) => (v === '' || v == null ? null : v);
    try {
      await energyHttp.post(endpoint, {
        ...form, status,
        cycleMonths: form.cycleMonths === '' ? null : Number(form.cycleMonths),
        validFrom: num(form.validFrom), validTo: num(form.validTo), cycleAnchor: num(form.cycleAnchor),
        ...(editing ? { id: editing.id, expectedVersion: editing.version } : {}),
      });
      onDone();
    } catch (e: any) {
      setError(e?.response?.data?.details?.message ?? apiMessage(e, '規則沒有存進去，請核對欄位後再試'));
    } finally { setSaving(false); }
  };

  const tf = (k: string, label: string, extra: any = {}) => (
    <TextField key={k} size="small" fullWidth label={label} value={form[k] ?? ''} onChange={(e) => set(k, e.target.value)} disabled={saving}
      inputProps={{ 'data-testid': `rule-${k}` }} {...extra} />
  );
  const unit = (k: string, label: string) => (
    <TextField key={k} select size="small" fullWidth label={label} value={form[k] ?? ''} onChange={(e) => set(k, e.target.value || null)} SelectProps={{ native: false }} inputProps={{ 'data-testid': `rule-${k}` }}>
      <MenuItem value="">待確認</MenuItem>{UNIT.map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}
    </TextField>
  );

  const knownRows = [
    known('site', '案場', `${item.name}${item.projectCode ? `（${item.projectCode}）` : ''}`),
    known('contract', '合約', contract ? `${contract.contractNo}（${contract.validFrom ?? '?'}～${contract.validTo ?? '未設迄日'}）` : null, true),
    known('code', '合約租金代號', code ? `${code} ${CODE_LABEL[code] ?? ''}` : null),
    ...(ambiguous ? [] : [known('payee', '受款對象', defaultPayee || null)]),
  ];

  return (
    <TaskShell
      open={open} onClose={onClose} testId="task-rent-rule"
      title={editing ? '續作租金規則' : '租金規則'} site={item.name}
      purpose="系統只替「已確認」的案場租金規則排出租金期；固定型週期結束就產生「租金待核對」，比例型要等本期電費單。"
      known={knownRows}
      knownNote={editing ? `接著做規則 #${editing.id}（第 ${editing.version} 版，目前是待確認）。` : undefined}
      required={<>
        {ambiguous && (
          <Typography variant="body2" sx={{ fontWeight: 700 }} data-testid="rule-payee-ambiguous">
            受款人待核實：合約出租方是「{contractOwners.map((o) => o.name).join('、') || '（無）'}」，分配表土地所有權人是「{allocOwners.map((o) => o.name).join('、') || '（無）'}」。系統不代選，請依資產管理核實結果填寫；還沒核實就先存待確認。
          </Typography>
        )}
        {ambiguous && tf('payee', '受款對象（核實後填寫）')}
        {allowed.length > 1 ? (
          <TextField select size="small" fullWidth label="租金類型" value={kind ?? ''} onChange={(e) => set('calculationType', e.target.value)} inputProps={{ 'data-testid': 'rule-calculationType' }}>
            {allowed.map((t) => <MenuItem key={t} value={t}>{TYPE_LABEL[t]}</MenuItem>)}
          </TextField>
        ) : allowed.length === 0 ? (
          <Typography variant="body2" data-testid="rule-type-unsupported">合約代號 {code}（{CODE_LABEL[code]}）目前沒有可確認的計算方式；可以先存待確認，記下已知條件。</Typography>
        ) : (
          <Typography variant="body2">租金類型：<b>{TYPE_LABEL[allowed[0]]}</b>（依合約 {code}）{code === 'R-C' ? '；級距端點仍待資產管理提供時，先存待確認。' : ''}</Typography>
        )}
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))' }, gap: 2, alignItems: 'start' }} data-testid="rule-params">
        {kind === 'fixed' && <>{tf('fixedAmount', '固定租金金額（元）')}{unit('fixedUnit', '金額是每')}</>}
        {kind === 'areaRate' && <>{tf('area', '面積')}{tf('areaUnit', '面積單位')}{tf('unitRate', '每單位面積租金（元）')}{tf('rateAreaUnit', '單價對應面積單位')}{unit('ratePeriod', '單價是每')}</>}
        {isPct && <>
          {tf('percent', '租金比例（%）')}{kind==='generationTariff'&&tf('feedInTariff','躉購費率（元／度）')}
          <TextField select size="small" fullWidth label="收入基底" value={form.basis ?? ''} onChange={(e) => set('basis', e.target.value || null)} inputProps={{ 'data-testid': 'rule-basis' }}>
            <MenuItem value="">待確認</MenuItem><MenuItem value="untaxed">未稅售電收入</MenuItem><MenuItem value="gross">含稅售電收入</MenuItem>
          </TextField>
          <TextField select size="small" fullWidth label="收入來源" value={form.transfer == null ? '' : String(form.transfer)} onChange={(e) => set('transfer', e.target.value === '' ? null : e.target.value === 'true')} inputProps={{ 'data-testid': 'rule-transfer' }}>
            <MenuItem value="">待確認</MenuItem><MenuItem value="false">只有台電單</MenuItem><MenuItem value="true">台電單＋轉供單</MenuItem>
          </TextField>
        </>}
        {kind === 'percentageFloor' && <>{tf('minimumRent', '保底租金（元）')}{unit('minimumUnit', '保底金額是每')}</>}
        {kind === 'annualReference' && <>{tf('annualRent', '契約年租金（元）')}{tf('tolerancePercent', '年租金比較門檻（%）')}</>}
        {tf('cycleMonths', '付款週期（月，1～12）', { type: 'number' })}
        {tf('cycleAnchor', '週期起算日（1～28 日）', { type: 'date', InputLabelProps: { shrink: true } })}
        {tf('taxPercent', '租金稅率（%）')}
        <TextField select size="small" fullWidth label="進位方式" value={form.rounding ?? ''} onChange={(e) => set('rounding', e.target.value)} inputProps={{ 'data-testid': 'rule-rounding' }}>
          <MenuItem value="">待確認</MenuItem><MenuItem value="total">收入合計後計算並四捨五入</MenuItem><MenuItem value="perReceipt">逐筆四捨五入後加總</MenuItem>
        </TextField>
        </Box>
        {tf('ruleSource', '確認依據（例如：合約第幾條、付款紀錄）')}
        {blockers.length > 0 && <Typography variant="body2" color="warning.dark" data-testid="rule-blockers">確認前還缺：{blockers.join('、')}</Typography>}
      </>}
      more={<>
        {tf('validFrom', '規則生效日', { type: 'date', InputLabelProps: { shrink: true } })}
        {tf('validTo', '規則迄日（可留空）', { type: 'date', InputLabelProps: { shrink: true } })}
        <TextField select size="small" fullWidth label="憑證提供方式" value={form.invoiceTiming ?? 'unknown'} onChange={(e) => set('invoiceTiming', e.target.value)}>
          <MenuItem value="unknown">待確認</MenuItem><MenuItem value="before">先附發票／收據</MenuItem><MenuItem value="later">後補發票／收據</MenuItem>
        </TextField>
        {tf('paymentDeadline', '付款條件（照合約原文，例如次月 15 日前）')}
        <Typography variant="body2" color="text.secondary">租約影本：沒有也能存、也能試算與排期；付款交接時會列出缺租約的受款人。有影本時到合約頁上傳，再回到這裡把備件狀態改成「完整合約已備」。</Typography>
      </>}
      moreSummary={[form.validFrom && `生效 ${form.validFrom}`, form.validTo && `迄 ${form.validTo}`, '租約影本：' + (form.leaseEvidence?.status === 'missing' ? '未附' : '已附')].filter(Boolean).join('・')}
      after={kind === 'fixed' || kind === 'areaRate' ? '確認後，列表租金格變「可排期」；週期結束自動產生「租金待核對」給租金審核組。' : '確認後，列表租金格變「等單」：本期電費單到齊才能試算。只存待確認時，列表顯示「續作租金規則」。'}
      error={error}
      buttons={[
        { label: '先存待確認', variant: 'outlined', onClick: () => save('pending'), disabled: saving, testId: 'rule-save-pending', wizardLabel: '先存待確認 →' },
        { label: '確認規則', onClick: () => save('confirmed'), disabled: saving || blockers.length > 0, testId: 'rule-save-confirmed', wizardLabel: '確認規則並下一步 →' },
      ]}
    />
  );
};

/**
 * 卡 20261216-0630 審查第 1 次：Wizard 第 4 步改用「租金規則頁同一套表單」，不用上面的精簡版。
 *
 * 和交辦任務頁（`rentRule/RentRuleTaskPage.tsx`）共用：
 * - 讀取 `useRentRuleSource`、草稿暫存 `useSessionAnswers`；
 * - 欄位與分組 `GROUPS`／`GroupPanel`／`ReviewList`；
 * - 分階段擋關 `checkGroup`、確認限制 `confirmLimit`、租約備件與附件擋關 `needsEvidence`；
 * - 寫入 `saveRule`。
 * 因此稅額處理 taxMode、租約備件狀態、租約附件與合約帶入、分階段擋關都和原頁面一致。
 * 差別只有：階段切換用元件狀態（不寫網址），存完交給 Wizard 接下一步。
 * 上面精簡版 `RentRuleTask` 留著（既有單元測試仍覆蓋它），Wizard 不再使用。
 */
export const RentRuleWizardStep: React.FC<{ item: SiteReadiness; onDone: () => void; onClose: () => void }> = ({ item, onDone, onClose }) => {
  const stationId = item.stationId;
  const { loading, error, denied, src } = useRentRuleSource(stationId, null);
  const { answers: a, set, clear } = useSessionAnswers(stationId, src);
  const [stage, setStage] = React.useState<number | 'review'>(1);
  const [msg, setMsg] = React.useState<string | null>(null);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [saving, setSaving] = React.useState(false);
  React.useEffect(() => { setMsg(null); setErrors({}); }, [stage]);

  if (denied || (src && !src.canManage)) {
    return <TaskShell open onClose={onClose} testId="task-rent-rule" title="租金規則" site={item.name} purpose="設定租金規則要有主檔維護權限（目前是系統管理員）。" buttons={[]} />;
  }
  if (loading || !a || !src) {
    return <TaskShell open onClose={onClose} testId="task-rent-rule" title="租金規則" site={item.name} purpose={error ?? '載入中…'} buttons={[]} />;
  }
  const ctx = src.ctx;
  const review = stage === 'review';
  const s = review ? RENT_STAGES : (stage as number);
  const g = GROUPS[s - 1];
  const missing = totalMissing(a, ctx);
  const limit = confirmLimit(src, a);
  const unsupported = !!limit;
  const draftOk = canSaveDraft(src);
  const onChange = (k: string, v: any) => { set(k, v); setErrors((e) => { const n = { ...e }; delete n[k]; return n; }); setMsg(null); };
  const next = () => {
    const c = checkGroup(g, a, ctx);
    if (c) { setErrors(c.errors); setMsg(c.message); focusField(c.first); return; }
    setStage(s >= RENT_STAGES ? 'review' : s + 1);
  };
  const prev = () => setStage(review ? RENT_STAGES : Math.max(1, s - 1));
  const save = async (status: 'pending' | 'confirmed') => {
    // 與交辦任務頁相同：後端連草稿都不收「有備件狀態、沒附件」，先說明並定位。
    if (needsEvidence(a)) { setStage(RENT_STAGES); setMsg('租約備件選了「摘錄」或「完整合約」，要勾選至少一個附件；還沒有附件就把狀態改回「合約尚缺」。這次沒有存。'); setTimeout(() => focusField('leaseAttachmentIds'), 300); return; }
    if (status === 'confirmed' && (missing > 0 || unsupported)) return;
    if (status === 'pending' && !draftOk) return;
    setSaving(true); setMsg(null);
    const err = await saveRule(src, a, status);
    setSaving(false);
    if (err) { setMsg(err); return; }
    clear();
    onDone();
  };
  return (
    <TaskShell
      open onClose={onClose} testId="task-rent-rule" title={src.entry ? '續作租金規則' : '租金規則'} site={item.name}
      purpose="承接上一步合約的租金類型；和「租金規則頁」是同一套表單（稅額處理、租約備件與附件、分階段檢查）。條款還沒核對完就先存待確認；確認後系統才排租金期。"
      required={(
        <Box data-testid="rr-wizard">
          <Typography variant="body2" color="text.secondary" data-testid="rr-progress" sx={{ mb: 1 }}>{review ? '最後核對' : `第 ${s} 階段，共 ${RENT_STAGES} 階段：${g.title}`}</Typography>
          {limit && !msg && <Alert severity="info" sx={{ mb: 1.25 }} data-testid="rr-limit">{limit}</Alert>}
          {msg && <Alert severity="warning" role="alert" sx={{ mb: 1.25 }} data-testid="rr-msg">{msg}</Alert>}
          {review ? (
            <>
              <ReviewList a={a} ctx={ctx} src={src} onChangeGroup={(gr) => setStage(GROUPS.indexOf(gr) + 1)} />
              {(missing > 0 || unsupported) && (
                <Typography variant="body2" sx={{ color: WARN, fontWeight: 600, mt: 1 }} data-testid="rr-confirm-blocked">
                  {limit ?? `還有 ${missing} 項待填，補齊後才能確認${draftOk ? '；也可以先存待確認' : ''}。`}
                </Typography>
              )}
            </>
          ) : (
            <GroupPanel g={g} a={a} ctx={ctx} open onChange={onChange} errors={errors} />
          )}
        </Box>
      )}
      error={null}
      buttons={[
        ...(s > 1 || review ? [{ label: '上一階段', variant: 'outlined' as const, onClick: prev, testId: 'rr-prev', saves: false }] : []),
        ...(draftOk ? [{ label: '存草稿', variant: 'outlined' as const, onClick: () => save('pending'), disabled: saving, testId: 'rr-save-draft', wizardLabel: '先存待確認 →' }] : []),
        review
          ? { label: '確認規則並儲存', onClick: () => save('confirmed'), disabled: saving || missing > 0 || unsupported, testId: 'rr-save-confirmed', wizardLabel: '確認規則並下一步 →' }
          : { label: '下一階段', onClick: next, testId: 'rr-next', wizardLabel: s < RENT_STAGES ? '下一階段' : '核對設定', saves: false },
      ]}
    />
  );
};
