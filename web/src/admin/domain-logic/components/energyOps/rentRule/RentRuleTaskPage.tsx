import {PaymentScope} from './PaymentScope';
import * as React from 'react';
import { Alert, Box, Button, Stack, Typography } from '@mui/material';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { GROUPS, needsEvidence, totalMissing } from './groups';
import { GroupPanel, NoPermission, canSaveDraft, confirmLimit, RentRuleLayout, ReviewList, WARN, checkGroup, focusField, saveRule, useBack, useRentRuleSource, useSessionAnswers } from './RentRuleParts';
import { RENT_STAGES, rentRuleTaskRoute } from './routes';

/**
 * 卡 20261209-1202：交辦任務頁（#/energyStationConsole/:id/rent-rule/task?stage=1..3|review&from=）。
 * 從列表、建檔工作的「設定租金」進來。一次一個工作階段（＝一組相關欄位一起出現），不是一欄一步。
 * 「下一步」先驗本階段：過不了就定位到第一個要處理的欄位並說明；每個階段都能存草稿。
 * 每個階段是一筆瀏覽紀錄：瀏覽器返回＝上一階段，答案存在本分頁不會掉。
 */
const RentRuleTaskPage: React.FC = () => {
  const stationId = Number(useParams().id);
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const from = params.get('from');
  const stageParam = params.get('stage');
  const review = stageParam === 'review';
  const stage = review ? RENT_STAGES : Math.min(Math.max(Number(stageParam) || 1, 1), RENT_STAGES);
  const back = useBack(stationId, from);
  const { loading, error, denied, src } = useRentRuleSource(stationId, null);
  const { answers: a, set, clear } = useSessionAnswers(stationId, src);
  const [msg, setMsg] = React.useState<string | null>(null);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [saving, setSaving] = React.useState(false);

  // 換階段：清掉上一階段的提示，焦點移到本階段標題（輔助技術從這裡開始讀）。
  React.useEffect(() => { setMsg(null); setErrors({}); window.scrollTo(0, 0); document.getElementById('rr-section')?.focus({ preventScroll: true }); }, [stageParam]);

  if (denied) return <NoPermission backHref={back.target} />;
  if (loading || !a || !src) return <Box p={3}>{error ? <Alert severity="error">{error}</Alert> : '載入中…'}</Box>;
  if (!src.canManage) return <NoPermission backHref={back.target} />;

  const ctx = src.ctx;
  const g = GROUPS[stage - 1];
  // 從核對頁按「更改」來的（ret=review）：改完直接回核對頁，不必重走後面的階段。
  const fromReview = params.get('ret') === 'review';
  const go = (s: number | 'review', ret = false) => navigate(rentRuleTaskRoute(stationId, from, s) + (ret ? '&ret=review' : ''), { state: { prevStage: stageParam ?? '1' } });
  const prev = () => {
    // 從上一階段走過來的，就用瀏覽器返回（不另疊紀錄）；直接打開網址的，換成上一階段。
    if ((location.state as any)?.prevStage) navigate(-1);
    else navigate(rentRuleTaskRoute(stationId, from, review ? RENT_STAGES : stage - 1), { replace: true });
  };
  const next = () => {
    const c = checkGroup(g, a, ctx);
    if (c) { setErrors(c.errors); setMsg(c.message); focusField(c.first); return; }
    go(fromReview || stage >= RENT_STAGES ? 'review' : stage + 1);
  };
  const onChange = (k: string, v: any) => { set(k, v); setErrors((e) => { const n = { ...e }; delete n[k]; return n; }); setMsg(null); };
  const missing = totalMissing(a, ctx);
  const limit = confirmLimit(src, a);
  const unsupported = !!limit;
  const draftOk = canSaveDraft(src);
  const save = async (status: 'pending' | 'confirmed') => {
    // 審查 1：後端連草稿都不收「有備件狀態、沒附件」（rent_rules.rs:10）；先在這裡說明並定位。
    if (needsEvidence(a)) { if (stage !== RENT_STAGES || review) go(RENT_STAGES); setMsg('租約備件選了「摘錄」或「完整合約」，要勾選至少一個附件；還沒有附件就把狀態改回「合約尚缺」。這次沒有存。'); setTimeout(() => focusField('leaseAttachmentIds'), 300); return; }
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
    <RentRuleLayout src={src} title={`設定${src.item.name}的租金`} backHref={back.target} backLabel="返回列表">
      <Stack direction="row" alignItems="baseline" justifyContent="space-between" mb={1.25} gap={1}>
        <Typography component="h2" id="rr-section" tabIndex={-1} sx={{ fontSize: 20, fontWeight: 700, outline: 'none' }}>{review ? '核對租金規則' : '填寫租金規則'}</Typography>
        <Typography variant="body2" color="text.secondary" data-testid="rr-progress">{review ? '最後核對' : `第 ${stage} 階段，共 ${RENT_STAGES} 階段`}</Typography>
      </Stack>
      {limit && !msg && <Alert severity="info" sx={{ mb: 1.25 }} data-testid="rr-limit">{limit}</Alert>}
      {msg && <Alert severity="warning" role="alert" sx={{ mb: 1.25 }} data-testid="rr-msg">{msg}</Alert>}
      {review ? (
        <>
          <ReviewList a={a} ctx={ctx} src={src} onChangeGroup={(gr) => go(GROUPS.indexOf(gr) + 1, true)} />
          {(missing > 0 || unsupported) && (
            <Typography variant="body2" sx={{ color: WARN, fontWeight: 600, mb: 1 }} data-testid="rr-confirm-blocked">
              {limit ?? `還有 ${missing} 項待填，補齊後才能確認${draftOk ? '；也可以先存草稿' : ''}。`}
            </Typography>
          )}
        </>
      ) : (
        <>{stage===RENT_STAGES&&<PaymentScope a={a} onChange={onChange}/>}<GroupPanel g={g} a={a} ctx={ctx} open onChange={onChange} errors={errors} /></>
      )}
      <Stack direction="row" justifyContent="space-between" gap={1.25} flexWrap="wrap" mt={1.5}>
        <Stack direction="row" gap={1}>
          <Button onClick={cancel} data-testid="rr-cancel">取消</Button>
          {draftOk && <Button onClick={() => save('pending')} disabled={saving} data-testid="rr-save-draft">存草稿</Button>}
        </Stack>
        <Stack direction="row" gap={1.25}>
          {(stage > 1 || review) && <Button variant="outlined" onClick={prev} data-testid="rr-prev">上一步</Button>}
          {review
            ? <Button variant="contained" onClick={() => save('confirmed')} disabled={saving || missing > 0 || unsupported} data-testid="rr-save-confirmed">確認規則並儲存</Button>
            : <Button variant="contained" onClick={next} data-testid="rr-next">{fromReview ? '回到核對' : stage < RENT_STAGES ? '下一步' : '核對設定'}</Button>}
        </Stack>
      </Stack>
    </RentRuleLayout>
  );
};

export default RentRuleTaskPage;
