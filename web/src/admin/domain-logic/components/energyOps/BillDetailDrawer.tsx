import * as React from 'react';
import { Drawer } from '@mui/material';
import { useTranslate } from 'react-admin';
import BillDetailBody, { type BillDetailQueue } from './BillDetailBody';
import { useStoredChoice } from './reviewLayout';

export type DrawerWidth = 'full' | 'side';
export const DRAWER_WIDTH_KEY = 'eo.billDrawer.width';
/**
 * 抽屜寬度：
 * - `full`（預設）：**真全螢幕** 100vw × 100dvh —— 校對要的是一眼看清原檔與欄位，
 *   上一版 92vw 留下的邊條什麼也看不到，只是讓原檔變小。
 * - `side`（側邊寬）：桌面 56%（至少 560px），要看背後列表的人一鍵縮回。
 * 手機（xs）兩者都是 100vw —— 390px 塞不下 560px。
 *
 * localStorage 舊值 `wide`（上一版的「大畫面」）視為 `full`。
 */
export const drawerPaperSx = (w: DrawerWidth) => ({
  height: '100dvh',
  display: 'flex',
  flexDirection: 'column' as const,
  overflow: 'hidden',
  ...(w === 'full'
    ? { width: '100vw', maxWidth: '100vw' }
    : { width: { xs: '100vw', md: '56%' }, minWidth: { md: 560 }, maxWidth: '100vw' }),
});

/**
 * 「我的工作」的單據抽屜（`LIFECYCLE.md §8.4`）。
 *
 * **抽屜不是彈窗。** 彈窗遮住整個列表，佇列的脈絡就沒了 ——
 * 而這一頁的目的是**把佇列清空**，不是「找到某一張單」。
 * 處理完關掉位置還在、下一筆就在眼前；要邊看列表邊做的人切「側邊寬」。
 *
 * **抽屜自己不畫 header。** 「第 N / M 筆」（佇列進度感）、寬度切換、關閉鍵
 * 全部交給 `BillDetailBody` 畫進**唯一的頂部列** —— 上一版這裡多疊了一條 56px 的 header，
 * 把原檔往下推（12/16 退件第 1 點）。
 *
 * 內容是 `BillDetailBody`，跟路由頁 `#/energyBillConsole/:id` **同一份實作**。
 */
const BillDetailDrawer: React.FC<{
  open: boolean;
  billId: number | null;
  queue: BillDetailQueue | null;
  onClose: () => void;
}> = ({ open, billId, queue, onClose }) => {
  const translate = useTranslate();
  const [width, setWidth] = useStoredChoice<DrawerWidth>(DRAWER_WIDTH_KEY, ['full', 'side'], 'full', { wide: 'full' });
  return (
    <Drawer
      anchor="right"
      open={open && billId != null}
      onClose={onClose}
      /**
       * `keepMounted={false}`（預設）＝ 關掉就卸載。
       * 這一頁很重，留著它會讓下一次開啟拿到**上一筆的殘影**
       * （舊 bill 先閃一下才換成新的）。
       */
      PaperProps={{
        sx: drawerPaperSx(width),
        'data-testid': 'mywork-drawer',
        'data-width': width,
      } as any}
    >
      {billId != null && (
        <BillDetailBody
          // `key` 讓換下一筆時整塊重新掛載 —— 不然上一筆的草稿會留在欄位裡。
          key={billId}
          billId={billId}
          queue={queue}
          chrome={{
            progress: queue
              ? translate('energy.myWork.queueProgress', { index: queue.index, total: queue.total })
              : undefined,
            width,
            onToggleWidth: () => setWidth(width === 'full' ? 'side' : 'full'),
            onClose,
          }}
        />
      )}
    </Drawer>
  );
};

export default BillDetailDrawer;
