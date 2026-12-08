import * as React from 'react';
import { energyHttp } from '@/api/energy';
import type { SiteAction, SiteReadiness, TaskKey } from '../SiteLanes';
import { RentRuleTask } from './RentRuleTask';
import { ContractTask } from './ContractTask';
import { BillCodeTask } from './BillCodeTask';
import { LandownerTask } from './LandownerTask';
import { EasyFlowTask } from './EasyFlowTask';
import { NewSiteTask } from './NewSiteTask';

/**
 * 列表／建檔首頁／案場詳情共用的任務面板分派。存完一律重撈這個案場的兩條線；
 * 首次建檔（從第 1 步或建檔進度點進來）存完會自動接下一步，最後一步存完才關。
 */
export const SiteTaskPanel: React.FC<{
  base: string; task: { item: SiteReadiness; action: SiteAction } | null; newSite?: boolean;
  onClose: () => void; onChanged: () => void; subsidiaries?: Array<{ id: number; name: string }>;
}> = ({ base, task, newSite, onClose, onChanged, subsidiaries = [] }) => {
  const [current, setCurrent] = React.useState<{ item: SiteReadiness; task: TaskKey; chain: boolean } | null>(null);
  React.useEffect(() => {
    if (task) setCurrent({ item: task.item, task: task.action.task, chain: task.action.lane === 'onboarding' });
    else setCurrent(null);
  }, [task]);

  const fetchItem = async (stationId: number): Promise<SiteReadiness | null> => {
    const { data } = await energyHttp.get(`${base}/station-readiness`, { params: { stationId } });
    return data?.items?.[0] ?? null;
  };
  const close = () => { setCurrent(null); onClose(); };
  /** 任務存完只回報「完成」；接下一步或關閉由這裡決定（任務自己不關，免得先卸掉面板）。 */
  const done = async () => {
    onChanged();
    if (current?.task === 'billCode') return; // 補電費代號停在原畫面顯示綁定結果，按「完成」才關
    if (!current?.chain) { close(); return; }
    const fresh = await fetchItem(current.item.stationId).catch(() => null);
    if (fresh?.onboarding) setCurrent({ item: fresh, task: fresh.onboarding.task, chain: true });
    else close();
  };
  const onCreated = async (stationId: number) => {
    onChanged();
    const fresh = await fetchItem(stationId).catch(() => null);
    if (fresh) setCurrent({ item: fresh, task: fresh.onboarding?.task ?? 'landowner', chain: true });
    else close();
  };

  if (newSite && !current) return <NewSiteTask base={base} open onClose={close} onCreated={onCreated} subsidiaries={subsidiaries} />;
  if (!current) return null;
  const common = { base, item: current.item, open: true, onClose: close, onDone: done };
  switch (current.task) {
    case 'rentRule': return <RentRuleTask {...common} />;
    case 'contract': return <ContractTask {...common} renewal={(current.item.context?.latestExpiredTo ?? null) !== null && !current.item.context?.contract} />;
    case 'billCode': return <BillCodeTask {...common} />;
    case 'landowner': return <LandownerTask {...common} mode="landowner" />;
    case 'allocation': return <LandownerTask {...common} mode="allocation" />;
    case 'easyflow': return <EasyFlowTask {...common} />;
    default: return null;
  }
};
