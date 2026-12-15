import * as React from 'react';
import { Box, GlobalStyles } from '@mui/material';
import { useParams, useNavigate } from 'react-router-dom';
import BillDetailBody from './BillDetailBody';

/**
 * P3 單據詳情／校對台的**路由容器**（`#/energyBillConsole/:id`）。
 *
 * 這一支刻意很薄：內容全部在 `BillDetailBody`，
 * 而「我的工作」的抽屜 render 的是**同一個** `BillDetailBody`。
 *
 * `LIFECYCLE.md §8.4`：**不要為抽屜複製一份單據詳情的實作。**
 * 複製出來的那份會在第三次改版時開始說謊 ——
 * 而第三次改版一定會發生，因為那是全案最重的一頁。
 *
 * 容器只回答兩件事：
 * 1. **返回鍵按下去要去哪**（路由頁回單據清單；抽屜是關掉自己）。
 * 2. **工作台有多高**：鎖在「視窗高度 − 自己的頂端位置」，`overflow: hidden` ——
 *    進頁就是全高工作台，不必整頁上下捲，只有左右兩欄自己捲（12/16 退件第 1 點：雙重捲軸）。
 *    固定 AppBar 比 React-Admin 讓出的 48px 高（組織選單兩行）：量它的底邊，蓋住的那段用 padding 讓開，
 *    否則頂部列會被吃掉半截。頂部列與工具列用精實列高（`dense`），整頁首屏原檔也在 136px 內開始。
 */
const ReviewConsolePage: React.FC = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const ref = React.useRef<HTMLDivElement | null>(null);
  /** 工作台頂端（文件座標）與 AppBar 蓋住的那一段（React-Admin 只讓出 48px，這個 AppBar 實際較高）。 */
  const [box, setBox] = React.useState<{ top: number; covered: number } | null>(null);

  React.useLayoutEffect(() => {
    const measure = () => {
      const el = ref.current;
      if (!el) return;
      const top = Math.max(0, el.getBoundingClientRect().top + window.scrollY);
      const bar = document.querySelector('header.MuiAppBar-root');
      const barBottom = bar && getComputedStyle(bar).position === 'fixed' ? bar.getBoundingClientRect().bottom : 0;
      setBox({ top: Math.round(top), covered: Math.max(0, Math.round(barBottom - top)) });
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);

  React.useEffect(() => { window.scrollTo?.(0, 0); }, [id]);

  return (
    <>
    {/*
      React-Admin 的固定側欄紙張是 `calc(100vh - 3em)` ＋ 上方讓出的 48px，底邊停在視窗外 3px，
      於是整頁多一條只能捲 3px 的捲軸 —— 正是退件第 1 點的「雙重捲軸」。
      只在這一頁（掛載期間）把側欄高度對齊到「視窗 − 工作台頂端」；離開這頁樣式就跟著卸載。
    */}
    {box && (
      <GlobalStyles styles={{
        '.RaSidebar-docked, .RaSidebar-docked > .MuiDrawer-paper': { height: `calc(100dvh - ${box.top}px)`, maxHeight: `calc(100dvh - ${box.top}px)` },
      }}
      />
    )}
    <Box
      ref={ref}
      data-testid="review-console-page"
      sx={{
        // 被固定 AppBar 蓋住的那一段用 padding 讓開，總高仍是「視窗 − 頂端」：整頁不會多出捲軸。
        boxSizing: 'border-box',
        pt: box ? `${box.covered}px` : 0,
        height: box ? `calc(100dvh - ${box.top}px)` : 'calc(100dvh - 48px)',
        minHeight: 360,
        overflow: 'hidden',
        display: 'flex',
        flexDirection: 'column',
        minWidth: 0,
      }}
    >
      <BillDetailBody
        billId={Number(id)}
        onBack={() => navigate('/energyBillConsole')}
        dense
      />
    </Box>
    </>
  );
};

export default ReviewConsolePage;
