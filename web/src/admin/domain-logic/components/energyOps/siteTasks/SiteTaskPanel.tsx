import * as React from 'react';
import { Box, Stack, Typography } from '@mui/material';
import { useLocation, useNavigate } from 'react-router-dom';
import { energyHttp } from '@/api/energy';
import type { Lane, SiteAction, SiteReadiness } from '../SiteLanes';
import { RentRuleWizardStep } from './RentRuleTask';
import { ContractTask } from './ContractTask';
import { BillCodeTask } from './BillCodeTask';
import { LandownerTask } from './LandownerTask';
import { EasyFlowTask } from './EasyFlowTask';
import { NewSiteTask } from './NewSiteTask';
import { StepDoneSummary, TaskShell, WizardContext, WizardShell, known, type WizardCtx } from './TaskShell';
import { STEP_COUNT, WIZARD_STEPS, isR0, progressCount, rentNotApplicable, stepForTask, stepsDone } from './wizardSteps';
import { LANE_TONE, ReadinessPill, StepProgressChip } from '../uiKit';
import { stationRoute } from '../routes';
import { jvTokens } from '../../../../themes/jvTheme';

/** 第 6「步」＝收尾畫面（不在 Stepper 上）。 */
const FINISH = STEP_COUNT + 1;

/** 一條線的摘要卡（收尾與 Step 5 共用）。 */
export const LaneBrief: React.FC<{ kind: 'bill' | 'rent'; lane: Lane }> = ({ kind, lane }) => (
  <Box data-testid={`wizard-lane-${kind}`} data-state={lane.state}
    sx={{ flex: '1 1 260px', minWidth: 0, border: `1px solid ${jvTokens.cardBorder}`, borderRadius: 2, p: 1.75, bgcolor: '#fff' }}>
    <Stack direction="row" alignItems="center" gap={1} sx={{ mb: 0.75 }}>
      <Typography sx={{ fontSize: 13, fontWeight: 700, color: jvTokens.caption, whiteSpace: 'nowrap' }}>{kind === 'bill' ? '電費線' : '租金線'}</Typography>
      <ReadinessPill tone={LANE_TONE[lane.state] ?? 'muted'} label={lane.label} state={lane.state} />
    </Stack>
    <Typography variant="body2">{lane.text}</Typography>
  </Box>
);

/**
 * 列表／建檔首頁／案場詳情共用的任務入口。
 *
 * 卡 20261216-0630：改成 **5 步直線 Wizard** 控制器（案場與電號 → 地主與分配 → 合約與類型範本 → 租金規則 → EasyFlow 與總覽）。
 * - 「新增案場」從第 1 步開始；從列表或詳情點單一補件任務，直接開到那一步（已完成的步驟打勾、目前步驟高亮）。
 * - 每一步「儲存並下一步」存完就落庫並重撈這個案場的兩條線；「先存檔離開」存完就關；「跳過此步」不寫資料。
 * - 回到已完成的步驟只看摘要（不重建資料）；要再加地主或另建一份合約才展開表單。
 * - 補電費代號不屬於 5 步，照舊是獨立面板。
 */
export const SiteTaskPanel: React.FC<{
  base: string; task: { item: SiteReadiness; action: SiteAction } | null; newSite?: boolean;
  onClose: () => void; onChanged: () => void; subsidiaries?: Array<{ id: number; name: string }>;
}> = ({ base, task, newSite, onClose, onChanged, subsidiaries = [] }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const [open, setOpen] = React.useState(false);
  const [item, setItem] = React.useState<SiteReadiness | null>(null);
  const [step, setStep] = React.useState(1);
  const [skipped, setSkipped] = React.useState<Set<number>>(new Set());
  const [allocation, setAllocation] = React.useState(false);
  const [forceForm, setForceForm] = React.useState(false);
  const [billCode, setBillCode] = React.useState(false);
  const exitAfterSave = React.useRef(false);
  const primaryRef = React.useRef<HTMLDivElement | null>(null);
  /** 卡 20261216-0757（MPW76 審查建議 1）：「先存檔離開」代按本步儲存鈕的那一下，與使用者自己的點擊分開。 */
  const savingForExit = React.useRef(false);

  React.useEffect(() => {
    exitAfterSave.current = false;
    setSkipped(new Set()); setForceForm(false); setAllocation(false); setBillCode(false);
    if (task) {
      setItem(task.item);
      if (task.action.task === 'billCode') { setBillCode(true); setOpen(true); return; }
      setAllocation(task.action.task === 'allocation');
      setStep(stepForTask(task.action.task) ?? 2);
      setOpen(true);
    } else if (newSite) {
      setItem(null); setStep(1); setOpen(true);
    } else {
      setOpen(false);
    }
  }, [task, newSite]);

  const fetchItem = async (stationId: number): Promise<SiteReadiness | null> => {
    const { data } = await energyHttp.get(`${base}/station-readiness`, { params: { stationId } });
    return data?.items?.[0] ?? null;
  };
  const close = () => { setOpen(false); exitAfterSave.current = false; onClose(); };
  const goto = (s: number) => { setStep(s); setForceForm(false); setAllocation(false); exitAfterSave.current = false; };

  /** 一步存完：重撈兩條線，接下一步（或「先存檔離開」就關）。 */
  const done = async () => {
    onChanged();
    const fresh = item ? await fetchItem(item.stationId).catch(() => null) : null;
    if (fresh) setItem(fresh);
    if (exitAfterSave.current) { close(); return; }
    goto(Math.min(step + 1, FINISH));
  };
  const onCreated = async (stationId: number) => {
    onChanged();
    const fresh = await fetchItem(stationId).catch(() => null);
    if (!fresh) { close(); return; }
    setItem(fresh);
    if (exitAfterSave.current) { close(); return; }
    goto(2);
  };

  if (!open) return null;
  if (billCode && item) return <BillCodeTask base={base} item={item} open onClose={close} onDone={onChanged} />;

  const doneArr = stepsDone(item);
  const skip = () => { setSkipped((s) => new Set(s).add(step)); goto(Math.min(step + 1, FINISH)); };
  const ctx: WizardCtx = {
    step, done: doneArr, skipped,
    canBack: step > 1 && !!item,
    onBack: () => goto(step - 1),
    canSkip: !!item && step >= 2 && step <= STEP_COUNT,
    skipLabel: step === 2 ? '業主自建／無地主，跳過此步 →' : step === STEP_COUNT ? '略過，直接完成' : '跳過此步',
    onSkip: skip,
    onExit: close,
    requestSaveExit: () => {
      exitAfterSave.current = true;
      // 觸發本步主按鈕（各任務自己的儲存邏輯與驗證）。
      // 卡 20261216-0757：存檔失敗時旗標不能留著——使用者接著自己按任何一顆（主按鈕、表單內的鈕）都先清掉旗標
      // （見下方 onClickCapture），否則改按主按鈕存成功時 Wizard 會被誤關、不接下一步。
      const btns = primaryRef.current?.querySelectorAll<HTMLButtonElement>('[data-testid="wizard-footer"] [data-wizard-task="1"]:not([disabled])');
      const last = btns && btns.length ? btns[btns.length - 1] : null;
      if (!last) { close(); return; }
      savingForExit.current = true;
      try { last.click(); } finally { savingForExit.current = false; }
    },
    primaryLabel: step === STEP_COUNT ? '儲存並完成' : '儲存並下一步 →',
    hideExit: step === FINISH,
  };

  const siteRows = item ? [
    known('site', '案場', `${item.name}${item.projectCode ? `（${item.projectCode}）` : ''}`),
    known('meters', '電號', item.context?.meterCount ? `${item.context.meterCount} 個${item.context?.hasMainMeter ? '（含主電號）' : ''}` : null),
  ] : [];
  const owners: Array<{ id: number; name: string }> = item?.context?.owners ?? [];
  const allocOwners = owners.filter((o) => (item?.context?.allocationOwnerIds ?? []).includes(o.id));
  const contract = item?.context?.contract as any;
  const common = item ? { base, item, open: true, onClose: close, onDone: done } : null;

  let body: React.ReactNode = null;
  if (step === 1) {
    body = !item
      ? <NewSiteTask base={base} open onClose={close} onCreated={onCreated} subsidiaries={subsidiaries} />
      : <StepDoneSummary testId="wizard-site-done" title="案場與電號（已建立）" purpose="案場已建立。要改名稱、電號或補充基本資料，請到案場詳情「編輯基本資料」。" rows={siteRows} onNext={() => goto(2)} />;
  } else if (step === 2 && common) {
    if (allocation) body = <LandownerTask {...common} mode="allocation" />;
    else if (doneArr[1] && !forceForm && allocOwners.length > 0) {
      body = <StepDoneSummary testId="wizard-landowner-done" title="地主與分配（已完成）" purpose="這個案場已有地主分配；多位地主的比例可在詳情頁「地主與合約」調整。"
        rows={[known('owners', '地主', allocOwners.map((o) => o.name).join('、'))]} onNext={() => goto(3)}
        action={{ label: '再加一位地主', onClick: () => setForceForm(true), testId: 'wizard-add-landowner' }} />;
    } else body = <LandownerTask {...common} mode="landowner" />;
  } else if (step === 3 && common) {
    if (doneArr[2] && !forceForm && contract) {
      body = <StepDoneSummary testId="wizard-contract-done" title="合約與類型範本（已完成）"
        purpose="這個案場已有合約。合約到期要接續、或換約時，另建一份新合約（舊約照效期保留）。"
        rows={[known('contract', '合約', `${contract.contractNo}（${contract.validFrom ?? '?'}～${contract.validTo ?? '未設迄日'}）`, true), known('code', '租金類型', contract.rentCalcCode ?? '還不知道')]}
        onNext={() => goto(4)}
        action={{ label: '另建一份合約', onClick: () => setForceForm(true), testId: 'wizard-add-contract' }} />;
    } else {
      body = <ContractTask {...common} renewal={(item?.context?.latestExpiredTo ?? null) !== null && !item?.context?.contract} />;
    }
  } else if (step === 4 && common) {
    if (isR0(item) || (rentNotApplicable(item) && !contract)) {
      body = <StepDoneSummary testId="wizard-rule-na" title="租金規則：不需設定"
        purpose={isR0(item) ? '合約租金類型是 R-0（不付租金／自建），這個案場不排租金期，也不需要租金規則。' : '這個案場標為不需付租金（業主自建案），不需要租金規則。'}
        rows={[known('code', '合約租金類型', contract?.rentCalcCode ?? '業主自建案')]} onNext={() => goto(5)} />;
    } else if (!contract) {
      body = <StepDoneSummary testId="wizard-rule-need-contract" title="租金規則：要先有合約"
        purpose="租金規則依合約的租金類型建立；這個案場還沒有合約。可以回上一步補合約，或先跳過，之後從列表「建立租金規則」接著做。"
        rows={siteRows.slice(0, 1)} onNext={() => goto(3)} nextLabel="← 回去補合約" />;
    } else if (item?.context?.ruleStatus === 'confirmed' && !forceForm) {
      body = <StepDoneSummary testId="wizard-rule-done" title="租金規則（已確認）" purpose="這個案場的租金規則已確認，系統會依規則排出租金期。要修改請到詳情頁「租金規則與付款」。"
        rows={[known('lane', '租金線', item.rent.label), known('text', '說明', item.rent.text, true)]} onNext={() => goto(5)} />;
    } else body = <RentRuleWizardStep item={item!} onDone={done} onClose={close} />;
  } else if (step === 5 && common && item) {
    body = <EasyFlowTask {...common} summary={(
      <Box data-testid="wizard-readiness">
        <Typography component="h3" fontWeight={700} sx={{ fontSize: 15, mb: 1 }}>本案場現況</Typography>
        <Stack direction="row" gap={1.5} sx={{ flexWrap: 'wrap' }}>
          <LaneBrief kind="bill" lane={item.bill} />
          <LaneBrief kind="rent" lane={item.rent} />
        </Stack>
      </Box>
    )} />;
  } else if (step === FINISH && item) {
    const n = progressCount(item);
    const backToList = () => {
      close();
      if (!/^\/(energyStationConsole|energyOnboardingConsole)\/?$/.test(location.pathname)) navigate('/energyStationConsole');
    };
    body = (
      <TaskShell open onClose={close} testId="wizard-finish" title={n >= STEP_COUNT ? '建檔完成' : '這次先做到這裡'}
        purpose={n >= STEP_COUNT ? '五步都齊了。兩條線的最新狀態如下；之後的電費單與租金期由系統依這些資料跑。' : '已存的資料都算數；沒完成的步驟在列表會顯示進度與下一步，點了就回到這套 Wizard 接著做。'}
        required={(
          <Stack gap={1.5}>
            <Stack direction="row" gap={1} alignItems="center"><StepProgressChip done={n} /><Typography variant="body2" color="text.secondary">{WIZARD_STEPS.filter((_, i) => !doneArr[i]).map((s) => s.label).join('、') || '全部完成'}</Typography></Stack>
            <Stack direction="row" gap={1.5} sx={{ flexWrap: 'wrap' }}>
              <LaneBrief kind="bill" lane={item.bill} />
              <LaneBrief kind="rent" lane={item.rent} />
            </Stack>
          </Stack>
        )}
        buttons={[
          { label: '返回清單', variant: 'outlined', onClick: backToList, testId: 'wizard-back-to-list' },
          { label: '完成並查看案場', onClick: () => { const id = item.stationId; close(); navigate(stationRoute(id)); }, testId: 'wizard-open-station' },
        ]}
      />
    );
  }

  const ctxFinal: WizardCtx = step === FINISH ? { ...ctx, canSkip: false, primaryLabel: '完成並查看案場' } : ctx;
  return (
    <WizardShell
      open onClose={close} step={Math.min(step, STEP_COUNT)} done={doneArr} skipped={skipped}
      title={newSite ? '新增案場' : '補齊案場建檔'} site={item ? item.name : '5 步完成：每一步存完就算數，可隨時先存檔離開'}
      onJump={item ? goto : undefined}
    >
      <div
        ref={primaryRef} style={{ display: 'contents' }}
        // 使用者自己的每一次點擊（不是「先存檔離開」代按的那一下）都代表他改做別的事：清掉「存完就關」。
        onClickCapture={() => { if (!savingForExit.current) exitAfterSave.current = false; }}
      >
        <WizardContext.Provider value={ctxFinal}>{body}</WizardContext.Provider>
      </div>
    </WizardShell>
  );
};
