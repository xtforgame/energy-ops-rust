import * as React from 'react';
import {
  Drawer, Box, Stack, Typography, IconButton, Divider, Button,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import OpenInFullIcon from '@mui/icons-material/OpenInFull';
import CloseFullscreenIcon from '@mui/icons-material/CloseFullscreen';
import { useTranslate } from 'react-admin';
import BillDetailBody, { type BillDetailQueue } from './BillDetailBody';
import { jvTokens } from './shared';
import { useStoredChoice } from './reviewLayout';

export type DrawerWidth = 'wide' | 'side';
export const DRAWER_WIDTH_KEY = 'eo.billDrawer.width';
/**
 * 抽屜寬度：
 * - `wide`（預設，大畫面）：桌面 92vw、最多留 48px 看得到背後列表；校對時原檔才夠大，不必開彈窗。
 * - `side`（側邊寬）：桌面 56%（至少 560px），要看背後列表的人一鍵縮回。
 * 手機（xs）兩者都是 100vw —— 390px 塞不下 560px。
 */
export const drawerPaperSx = (w: DrawerWidth) => (w === 'wide'
  ? { width: { xs: '100vw', md: '92vw' }, maxWidth: { xs: '100vw', md: 'calc(100vw - 48px)' } }
  : { width: { xs: '100vw', md: '56%' }, minWidth: { md: 560 }, maxWidth: '100vw' });

/**
 * 「我的工作」的單據抽屜（`LIFECYCLE.md §8.4`）。
 *
 * **抽屜不是彈窗。** 彈窗遮住整個列表，佇列的脈絡就沒了 ——
 * 而這一頁的目的是**把佇列清空**，不是「找到某一張單」。
 * 抽屜留著左側，處理完關掉位置還在、下一筆就在眼前。
 *
 * 寬度：預設「大畫面」（桌面 92vw）—— 原檔要大到不開彈窗就讀得出小字；
 * 標頭一鍵切回「側邊寬」（56%），要看背後列表的人用。選擇記在 localStorage。
 *
 * 標頭的「第 N / M 筆」是**佇列的進度感** —— 沒有它使用者不知道還要多久。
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
  const [width, setWidth] = useStoredChoice<DrawerWidth>(DRAWER_WIDTH_KEY, ['wide', 'side'], 'wide');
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
      <Stack
        direction="row"
        alignItems="center"
        justifyContent="space-between"
        sx={{ px: 2, py: 1.5, borderBottom: `1px solid ${jvTokens.border}` }}
      >
        <Typography variant="subtitle2" data-testid="drawer-progress" sx={{ fontWeight: 600 }}>
          {queue
            ? translate('energy.myWork.queueProgress', {
              index: queue.index, total: queue.total,
            })
            : ''}
        </Typography>
        <Stack direction="row" alignItems="center" gap={1}>
          {/* 大畫面 ↔ 側邊寬：手機本來就全寬，不顯示。 */}
          <Button
            size="small"
            variant="outlined"
            data-testid="drawer-width-toggle"
            data-width={width}
            startIcon={width === 'wide' ? <CloseFullscreenIcon fontSize="small" /> : <OpenInFullIcon fontSize="small" />}
            onClick={() => setWidth(width === 'wide' ? 'side' : 'wide')}
            sx={{ display: { xs: 'none', md: 'inline-flex' } }}
          >
            {width === 'wide' ? '縮回側邊寬（56%）' : '大畫面（全寬）'}
          </Button>
          {/* Esc 由 MUI 的 Drawer 處理；這顆是滑鼠的出口。 */}
          <IconButton size="small" data-testid="drawer-close" onClick={onClose} aria-label="關閉">
            <CloseIcon fontSize="small" />
          </IconButton>
        </Stack>
      </Stack>
      <Divider />
      <Box sx={{ overflowY: 'auto' }}>
        {billId != null && (
          <BillDetailBody
            // `key` 讓換下一筆時整塊重新掛載 —— 不然上一筆的草稿會留在欄位裡。
            key={billId}
            billId={billId}
            queue={queue}
          />
        )}
      </Box>
    </Drawer>
  );
};

export default BillDetailDrawer;
