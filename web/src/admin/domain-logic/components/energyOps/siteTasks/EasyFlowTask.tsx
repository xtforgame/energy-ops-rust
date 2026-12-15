import * as React from 'react';
import { MenuItem, TextField, Typography } from '@mui/material';
import { energyHttp } from '@/api/energy';
import { contractOptions } from '../FieldTierViews';
import { TaskShell, apiMessage, known } from './TaskShell';
import type { SiteReadiness } from '../SiteLanes';

const KEYS = ['companyName', 'companyCode', 'applicant', 'department', 'expectedReceiptDays', 'paymentMethod', 'paymentTerms', 'voucherStatus', 'contractOption'] as const;
const LABEL: Record<string, string> = {
  companyName: '公司名稱', companyCode: 'EasyFlow 公司代碼', applicant: '申請人', department: '申請部門', expectedReceiptDays: '預計收款天數',
  paymentMethod: '付款方式', paymentTerms: '付款條件', voucherStatus: '憑證狀態', contractOption: '有合約／簽呈選項',
};
const PAYMENT = ['paymentMethod', 'paymentTerms', 'voucherStatus', 'contractOption'];

/**
 * 補案場 EasyFlow 預設。只先問「沒有系統預設」的欄（後端 `eo_domain::easyflow::build_application`）：
 * 公司代碼、（沒有持有子公司時的）公司名稱、付款類 4 欄。申請人、部門、申請日、摘要、開票對象都有系統來源，唯讀列出並寫來源，
 * 要改才展開。這裡改的是長期預設，不是某一張單；已存的單據草稿優先、不會被覆蓋。
 *
 * 卡 20261216-0630：Wizard 第 5 步「EasyFlow 預設與總覽（選填）」：可填可略過，下方呈現本案場兩條線的最新就緒摘要（`summary`）。
 */
export const EasyFlowTask: React.FC<{ base: string; item: SiteReadiness; open: boolean; onClose: () => void; onDone: () => void; summary?: React.ReactNode }> = ({ base, item, open, onClose, onDone, summary }) => {
  const endpoint = `${base}/stations/${item.stationId}/easyflow-defaults`;
  const [values, setValues] = React.useState<Record<string, string>>({});
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const gaps: string[] = (item.bill.handoff?.missing ?? []).map((m) => m.key);
  const spv: string | null = item.context?.spvName ?? null;

  React.useEffect(() => {
    if (!open) return;
    setError(null);
    energyHttp.get(endpoint).then(({ data }) => {
      const d = data.easyflowDefaults ?? {};
      setValues(Object.fromEntries(KEYS.map((k) => [k, d[k] != null ? String(d[k]) : ''])));
    }).catch((e) => setError(apiMessage(e, 'EasyFlow 預設讀取失敗')));
  }, [open, endpoint]);

  const set = (k: string, v: string) => setValues((x) => ({ ...x, [k]: v }));
  const field = (k: string, extra: any = {}) => (
    <TextField key={k} size="small" fullWidth label={LABEL[k]} value={values[k] ?? ''} onChange={(e) => set(k, e.target.value)}
      inputProps={{ 'data-testid': `ef-${k}` }} {...extra}
      {...(k === 'contractOption' ? { select: true, children: [<MenuItem key="" value="">—</MenuItem>, ...contractOptions(values.contractOption).map((o) => <MenuItem key={o} value={o}>{o}</MenuItem>)] } : {})} />
  );
  const coreGaps = gaps.filter((k) => !PAYMENT.includes(k));
  const payGaps = gaps.filter((k) => PAYMENT.includes(k));

  const save = async () => {
    setSaving(true); setError(null);
    try {
      const body: Record<string, string | number | null> = {};
      for (const k of KEYS) {
        const raw = (values[k] ?? '').trim();
        body[k] = raw === '' ? null : k === 'expectedReceiptDays' ? Number(raw) : raw;
      }
      await energyHttp.put(endpoint, body);
      onDone();
    } catch (e: any) {
      setError(apiMessage(e, 'EasyFlow 預設沒有存進去'));
    } finally { setSaving(false); }
  };

  const systemRows = [
    known('company', '公司（持有子公司）', spv ? `${spv}（案場主檔）` : null),
    known('applicant', '申請人／部門', values.applicant || values.department ? `${values.applicant || '系統預設'}／${values.department || '系統預設'}（案場預設）` : '開票 JVSS01／J05000、付款 JVSS02／J03102（已確認的系統預設）', true),
    known('date', '申請日・摘要', '開單當天・「案場名稱＋發電收入／電費付款」（系統產生）', true),
    known('counterparty', '開票對象', '未設定時由台電原單服務區處帶入', true),
  ];
  return (
    <TaskShell
      open={open} onClose={onClose} testId="task-easyflow" title="EasyFlow 預設與總覽（選填）" site={item.name}
      purpose="電費單審核通過後開 EasyFlow 申請，會先帶入這個案場的預設。下面只問系統沒有預設的欄；不補也能逐張填，但每張單都要填一次。"
      known={systemRows}
      required={<>
        {coreGaps.map((k) => field(k, k === 'companyCode' ? { helperText: '填 EasyFlow 上這家公司的代碼；代碼的規則仍待雲豹財會回覆（Q-54）。' } : {}))}
        {payGaps.length > 0 && <>
          <Typography variant="body2" color="text.secondary">以下只有付款類單據（電表租費、設備用電）才需要；這個案場只開票時可以留空。</Typography>
          {payGaps.map((k) => field(k))}
        </>}
        {gaps.length === 0 && <Typography variant="body2">案場預設已齊；要改其他欄位請展開下方。</Typography>}
        {summary}
      </>}
      more={<>{KEYS.filter((k) => !gaps.includes(k)).map((k) => field(k, k === 'expectedReceiptDays' ? { type: 'number', helperText: '空白＝台電躉購單依 7 個工作天推算' } : {}))}</>}
      moreSummary={KEYS.filter((k) => !gaps.includes(k) && values[k]).map((k) => `${LABEL[k]} ${values[k]}`).join('・') || '都用系統預設'}
      after="列表電費格的「付款交接」少掉補好的項目；全部補齊就顯示「交接資料齊」。已存的單據草稿不受影響。"
      error={error}
      buttons={[{ label: '存 EasyFlow 預設', onClick: save, disabled: saving, testId: 'ef-save' }]}
    />
  );
};
