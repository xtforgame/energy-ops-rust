import * as React from 'react';
import { Checkbox, FormControlLabel, Stack, Typography } from '@mui/material';
import { energyHttp } from '@/api/energy';
import { BILL_CODE_NAMES } from '../contractCodes';
import { TaskShell, apiMessage, known } from './TaskShell';
import type { SiteReadiness } from '../SiteLanes';

/** 合約 GET 回來的形狀 → PATCH 要的整包（後端是整包覆寫；案場、地主要轉成 id 陣列，不然關聯會被軟刪）。 */
export function contractPatchBody(view: any, override: Record<string, unknown>) {
  return {
    contractNo: view.contractNo, contractType: view.contractType ?? undefined,
    landownerIds: view.landowners?.length ? view.landowners.map((l: any) => l.id) : (view.landownerId ? [view.landownerId] : []),
    stationIds: (view.stations ?? []).map((s: any) => s.id),
    signedOn: view.signedOn ?? undefined, validFrom: view.validFrom, validTo: view.validTo ?? undefined,
    renewalRemindOn: view.renewalRemindOn ?? undefined, termsVersion: view.termsVersion ?? undefined,
    paymentFrequency: view.paymentFrequency ?? undefined, paymentTerms: view.paymentTerms ?? undefined, stage: view.stage ?? undefined,
    billCodes: view.billCodes ?? [], rentCalcCode: view.rentCalcCode ?? undefined, rentPayCode: view.rentPayCode ?? undefined,
    ...override,
  };
}

/**
 * 既有合約補電費代號（研究 Q1）。現行電費送審不看代號；代號決定「存合約時自動建立哪種工作流綁定」，案場有主電號才綁得上。
 * 只改代號，其他合約欄位原樣帶回。
 */
export const BillCodeTask: React.FC<{ base: string; item: SiteReadiness; open: boolean; onClose: () => void; onDone: () => void }> = ({ base, item, open, onClose, onDone }) => {
  const contractId = item.context?.contract?.id;
  const [view, setView] = React.useState<any>(null);
  const [codes, setCodes] = React.useState<string[]>([]);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [result, setResult] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open || !contractId) return;
    setError(null); setResult(null);
    energyHttp.get(`${base}/contracts/${contractId}`).then(({ data }) => { setView(data); setCodes(data.billCodes ?? []); })
      .catch((e) => setError(apiMessage(e, '合約讀取失敗')));
  }, [open, base, contractId]);

  const save = async () => {
    setSaving(true); setError(null);
    try {
      const { data } = await energyHttp.patch(`${base}/contracts/${contractId}`, contractPatchBody(view, { billCodes: codes }));
      const b = Array.isArray(data?.workflowBindings) ? data.workflowBindings : [];
      const created = b.filter((x: any) => x.result === 'created').length;
      const noMeter = b.some((x: any) => x.result === 'noMeter');
      setResult(created ? `已建立 ${created} 條工作流綁定。` : noMeter ? '代號已存；案場沒有主電號，工作流綁定等主電號補上後再綁。' : '代號已存。');
      onDone();
    } catch (e: any) {
      setError(apiMessage(e, '代號沒有存進去'));
    } finally { setSaving(false); }
  };

  return (
    <TaskShell
      open={open} onClose={onClose} testId="task-bill-code" title="補電費代號" site={item.name}
      purpose="電費代號記下這份合約的電費怎麼跑（開票或付款）。現行電費單送審不需要它；存了之後，案場有主電號時系統會自動建立對應的工作流綁定。"
      known={view ? [
        known('contract', '合約', `${view.contractNo}（${view.validFrom}～${view.validTo ?? '未設迄日'}）`, true),
        known('rent', '租金代號', view.rentCalcCode), known('mainMeter', '主電號', item.context?.hasMainMeter ? '有' : null),
      ] : []}
      required={<Stack>
        {Object.entries(BILL_CODE_NAMES).map(([k, v]) => (
          <FormControlLabel key={k} label={`${k} ${v}`} control={<Checkbox checked={codes.includes(k)} onChange={(e) => setCodes((c) => (e.target.checked ? [...c, k] : c.filter((x) => x !== k)))} inputProps={{ 'data-testid': `bill-code-${k}` } as any} />} />
        ))}
        <Typography variant="body2" color="text.secondary">一個案場可以同時有開票與付款（例如 E-A＋E-B）。合約的其他欄位不會被改動。</Typography>
      </Stack>}
      after={result ?? '列表電費格的「自動流程綁定缺電費代號」會消失；送審狀態不變。'}
      error={error}
      buttons={result ? [{ label: '完成', onClick: onClose, testId: 'bill-code-done' }] : [{ label: '存電費代號', onClick: save, disabled: saving || !view || codes.length === 0, testId: 'bill-code-save' }]}
    />
  );
};
