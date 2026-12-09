import * as React from 'react';
import { Checkbox, FormControlLabel, Stack, Typography } from '@mui/material';
import { energyHttp } from '@/api/energy';
import { BILL_CODE_NAMES } from '../contractCodes';
import { TaskShell, apiMessage, known } from './TaskShell';
import type { SiteReadiness } from '../SiteLanes';

/** 送到只改代號的端點：新代號＋畫面讀到的舊代號（後端在同一交易比對，不同就 409，不覆蓋別人剛存的）。 */
export function billCodesBody(readCodes: string[] | null | undefined, codes: string[]) {
  return { billCodes: codes, expectedBillCodes: readCodes ?? [] };
}

/**
 * 既有合約補電費代號（研究 Q1）。現行電費送審不看代號；代號決定「存合約時自動建立哪種工作流綁定」，案場有主電號才綁得上。
 * 只改代號：走 `PUT /contracts/{id}/bill-codes`，其他合約欄位與案場、地主關聯都不碰（卡 20261209-0450 驗收 1）。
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
      const { data } = await energyHttp.put(`${base}/contracts/${contractId}/bill-codes`, billCodesBody(view?.billCodes, codes));
      const b = Array.isArray(data?.workflowBindings) ? data.workflowBindings : [];
      const created = b.filter((x: any) => x.result === 'created').length;
      const noMeter = b.some((x: any) => x.result === 'noMeter');
      setResult(created ? `已建立 ${created} 條工作流綁定。` : noMeter ? '代號已存；案場沒有主電號，工作流綁定等主電號補上後再綁。' : '代號已存。');
      onDone();
    } catch (e: any) {
      if (e?.response?.status === 409) {
        const current = e?.response?.data?.details?.current as string[] | undefined;
        setError(`這份合約的電費代號剛被別人改成「${current?.length ? current.join('、') : '未設定'}」，這次沒有存。請關閉後重新開啟，看過最新的代號再決定。`);
      } else {
        setError(apiMessage(e, '代號沒有存進去'));
      }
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
        <Typography variant="body2" color="text.secondary">一個案場可以同時有開票與付款（例如 E-A＋E-B）。這裡只改代號；合約的其他欄位、掛的案場與地主都不會被改動。</Typography>
      </Stack>}
      after={result ?? '列表電費格的「自動流程綁定缺電費代號」會消失；送審狀態不變。'}
      error={error}
      buttons={result ? [{ label: '完成', onClick: onClose, testId: 'bill-code-done' }] : [{ label: '存電費代號', onClick: save, disabled: saving || !view || codes.length === 0, testId: 'bill-code-save' }]}
    />
  );
};
