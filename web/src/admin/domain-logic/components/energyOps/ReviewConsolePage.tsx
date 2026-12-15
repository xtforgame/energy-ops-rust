import * as React from 'react';
import { Box } from '@mui/material';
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
 * 2. **工作台有多高**：鎖在「視窗高度 − 自己的頂端位置」（AppBar 多高量了就知道，
 *    不寫死 48／64），`overflow: hidden` —— 進頁就是全高工作台，不必整頁上下捲，
 *    只有左右兩欄自己捲（12/16 退件第 1 點：雙重捲軸）。
 */
const ReviewConsolePage: React.FC = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const ref = React.useRef<HTMLDivElement | null>(null);
  const [top, setTop] = React.useState<number | null>(null);

  React.useLayoutEffect(() => {
    const measure = () => {
      const el = ref.current;
      if (!el) return;
      // 頁面若已被捲動過（從別頁帶來的 scrollY），把它加回來：要的是文件座標的頂端。
      setTop(Math.max(0, Math.round(el.getBoundingClientRect().top + window.scrollY)));
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);

  React.useEffect(() => { window.scrollTo?.(0, 0); }, [id]);

  return (
    <Box
      ref={ref}
      data-testid="review-console-page"
      sx={{
        height: top == null ? 'calc(100dvh - 48px)' : `calc(100dvh - ${top}px)`,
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
      />
    </Box>
  );
};

export default ReviewConsolePage;
