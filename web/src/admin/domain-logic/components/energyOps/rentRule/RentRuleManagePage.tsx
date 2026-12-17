import {PaymentScope} from './PaymentScope';
import * as React from 'react';
import { Alert, Box, Button, Stack, Typography } from '@mui/material';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { GROUPS, needsEvidence, invalidIn, missingIn, totalMissing } from './groups';
import { GroupPanel, NoPermission, canSaveDraft, confirmLimit, RentRuleLayout, ReviewList, WARN, checkGroup, focusField, saveRule, useBack, useRentRuleSource, useSessionAnswers } from './RentRuleParts';

/**
 * 卡 20261209-1202：案場管理頁（#/energyStationConsole/:id/rent-rule[?rule=<id>|new][&view=review][&from=]）。
 * 從案場內頁進來。三組可收合，「全部展開」後一次填好；群組標頭顯示「N 項待填」。
 * 「核對設定」→ 核對頁（view=review，瀏覽器返回就回到表單）→「確認規則並儲存」。草稿隨時可存。
 */
const RentRuleManagePage: React.FC = () => {
  const stationId = Number(useParams().id);
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const from = params.get('from');
  const review = params.get('view') === 'review';
  const back = useBack(stationId, from);
  const { loading, error, denied, src } = useRentRuleSource(stationId, params.get('rule'));
  const { answers: a, set, clear } = useSessionAnswers(stationId, src);
  const [open, setOpen] = React.useState<Record<string, boolean> | null>(null);
  const [msg, setMsg] = React.useState<string | null>(null);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [saving, setSaving] = React.useState(false);

  // 預設展開第一個有缺項的群組（沒有缺項就展開第一組）。
  React.useEffect(() => {
    if (!src || !a || open) return;
    const first = GROUPS.find((g) => missingIn(g, a, src.ctx).length) ?? GROUPS[0];
    setOpen(Object.fromEntries(GROUPS.map((g) => [g.id, g.id === first.id])));
  }, [src, a, open]);
  React.useEffect(() => { window.scrollTo(0, 0); document.getElementById('rr-section')?.focus({ preventScroll: true }); }, [review]);

  if (denied) return <NoPermission backHref={back.target} />;
  if (loading || !a || !src || !open) return <Box p={3}>{error ? <Alert severity="error">{error}</Alert> : '載入中…'}</Box>;
  if (!src.canManage) return <NoPermission backHref={back.target} />;

  const ctx = src.ctx;
  const allOpen = GROUPS.every((g) => open[g.id]);
  const onChange = (k: string, v: any) => { set(k, v); setErrors((e) => { const n = { ...e }; delete n[k]; return n; }); setMsg(null); };
  const missing = totalMissing(a, ctx);
  const limit = confirmLimit(src, a);
  const unsupported = !!limit;
  const draftOk = canSaveDraft(src);
  const toReview = () => {
    // 格式不合（例如比例 120）先擋下並定位；缺項不擋核對，核對頁會標「待填」。
    for (const g of GROUPS) {
      if (invalidIn(g, a, ctx).length) {
        const c = checkGroup(g, a, ctx)!;
        setOpen((o) => ({ ...o!, [g.id]: true })); setErrors(c.errors); setMsg(c.message);
        const bad = invalidIn(g, a, ctx)[0].field.key; focusField(bad); return;
      }
    }
    setMsg(null);
    setParams((p) => { const n = new URLSearchParams(p); n.set('view', 'review'); return n; });
  };
  const save = async (status: 'pending' | 'confirmed') => {
    // 審查 1：後端連草稿都不收「有備件狀態、沒附件」（rent_rules.rs:10）；先在這裡說明並定位。
    if (needsEvidence(a)) { setOpen((o) => ({ ...o!, basis: true })); if (review) navigate(-1); setMsg('租約備件選了「摘錄」或「完整合約」，要勾選至少一個附件；還沒有附件就把狀態改回「合約尚缺」。這次沒有存。'); setTimeout(() => focusField('leaseAttachmentIds'), 300); return; }
    if (status === 'confirmed' && (missing > 0 || unsupported)) return;
    if (status === 'pending' && !draftOk) return;
    setSaving(true); setMsg(null);
    const err = await saveRule(src, a, status);
    setSaving(false);
    if (err) { setMsg(err); return; }
    clear();
    navigate(back.target);
  };
  const cancel = () => { clear(); navigate(back.target); };

  return (
    <RentRuleLayout src={src} title={`${src.item.name}／租金規則`} backHref={back.target} backLabel="返回">
      <Stack direction="row" alignItems="center" justifyContent="space-between" mb={1.25}>
        <Typography component="h2" id="rr-section" tabIndex={-1} sx={{ fontSize: 20, fontWeight: 700, outline: 'none' }}>{review ? '核對租金規則' : '規則設定'}</Typography>
        {!review && (
          <Button size="small" onClick={() => setOpen(Object.fromEntries(GROUPS.map((g) => [g.id, !allOpen])))} data-testid="rr-toggle-all" sx={{ textDecoration: 'underline' }}>
            {allOpen ? '全部收合' : '全部展開'}
          </Button>
        )}
      </Stack>
      {limit && !msg && <Alert severity="info" sx={{ mb: 1.25 }} data-testid="rr-limit">{limit}</Alert>}
      {msg && <Alert severity="warning" role="alert" sx={{ mb: 1.25 }} data-testid="rr-msg">{msg}</Alert>}
      {review ? (
        <>
          <ReviewList a={a} ctx={ctx} src={src} onChangeGroup={(g) => { setOpen((o) => ({ ...o!, [g.id]: true })); navigate(-1); requestAnimationFrame(() => document.getElementById(`rr-group-${g.id}`)?.scrollIntoView?.({ block: 'start' })); }} />
          {(missing > 0 || unsupported) && (
            <Typography variant="body2" sx={{ color: WARN, fontWeight: 600, mb: 1 }} data-testid="rr-confirm-blocked">
              {limit ?? `還有 ${missing} 項待填，補齊後才能確認${draftOk ? '；也可以先存草稿' : ''}。`}
            </Typography>
          )}
          <Stack direction="row" justifyContent="flex-end" gap={1.25} flexWrap="wrap" mt={1.5}>
            <Button variant="outlined" onClick={() => navigate(-1)} data-testid="rr-prev">上一步</Button>
            {draftOk && <Button variant="outlined" onClick={() => save('pending')} disabled={saving} data-testid="rr-save-draft">存草稿</Button>}
            <Button variant="contained" onClick={() => save('confirmed')} disabled={saving || missing > 0 || unsupported} data-testid="rr-save-confirmed">確認規則並儲存</Button>
          </Stack>
        </>
      ) : (
        <>
          <PaymentScope a={a} onChange={onChange}/>
          {GROUPS.map((g) => (
            <GroupPanel key={g.id} g={g} a={a} ctx={ctx} open={!!open[g.id]} onToggle={() => setOpen((o) => ({ ...o!, [g.id]: !o![g.id] }))} onChange={onChange} errors={errors} />
          ))}
          <Stack direction="row" justifyContent="flex-end" gap={1.25} flexWrap="wrap" mt={1.5}>
            <Button onClick={cancel} data-testid="rr-cancel">取消</Button>
            {draftOk && <Button variant="outlined" onClick={() => save('pending')} disabled={saving} data-testid="rr-save-draft">存草稿</Button>}
            <Button variant="contained" onClick={toReview} data-testid="rr-to-review">核對設定</Button>
          </Stack>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1, textAlign: 'right' }}>草稿不會排期；確認後才生效。</Typography>
        </>
      )}
    </RentRuleLayout>
  );
};

export default RentRuleManagePage;
