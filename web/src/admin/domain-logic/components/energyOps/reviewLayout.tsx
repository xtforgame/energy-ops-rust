import * as React from 'react';
import { Stack, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import VerticalSplitIcon from '@mui/icons-material/VerticalSplit';

/**
 * **校對版面：左原檔、右欄位，原檔優先。**
 *
 * 校對台（`BillDetailBody`，整頁與「我的工作」抽屜）與收件批次的就地校對
 * （`IngestBatchDetailPage`）共用這一份：兩處做的是同一件事 —— 左邊看紙、右邊改值。
 *
 * 之前左欄寫死 `minmax(260px, 34%)`，1920 的大螢幕上原檔只有 400 多 px，
 * 讀不出電費單上的小字，只好反覆開關全螢幕彈窗。現在：
 * - 容器夠寬（≥ 1000px）：原檔 58%（「標準」）或 68%（「原檔加寬」），選擇記在 localStorage；
 * - 中等寬度（640～1000px）：原檔 45%，右欄至少留 320px，不壓爆欄位表；
 * - 窄（< 640px，手機）：單欄上下堆疊。
 *
 * 一律用**容器查詢**（呼叫端要在外層放 `containerType: 'inline-size'`），不用視窗斷點 ——
 * 同一塊內容會出現在整頁與抽屜兩種寬度裡（見 `BillDetailBody` 的說明）。
 */
export type ReviewSplit = 'std' | 'wide';

export const REVIEW_SPLIT_KEY = 'eo.review.split';
export const REVIEW_SPLITS: Record<ReviewSplit, { label: string; cols: string }> = {
  std: { label: '標準 58/42', cols: 'minmax(0, 58fr) minmax(400px, 42fr)' },
  wide: { label: '原檔加寬 68/32', cols: 'minmax(0, 68fr) minmax(360px, 32fr)' },
};

const readStored = <T extends string>(key: string, allowed: readonly T[], fallback: T): T => {
  try {
    const v = window.localStorage.getItem(key);
    return v && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
  } catch { return fallback; }
};

/** 記在 localStorage 的二選一（壞值、讀不到都退回預設）。 */
export function useStoredChoice<T extends string>(key: string, allowed: readonly T[], fallback: T): [T, (v: T) => void] {
  const [value, setValue] = React.useState<T>(() => readStored(key, allowed, fallback));
  const set = React.useCallback((v: T) => {
    setValue(v);
    try { window.localStorage.setItem(key, v); } catch { /* 無痕模式寫不進去就只在這一頁有效 */ }
  }, [key]);
  return [value, set];
}

export const useReviewSplit = () => useStoredChoice<ReviewSplit>(REVIEW_SPLIT_KEY, ['std', 'wide'], 'std');

/** 雙欄容器的 sx（放在 `containerType: 'inline-size'` 的子層）。 */
export const reviewGridSx = (split: ReviewSplit) => ({
  display: 'block',
  '& > :not(:first-of-type)': { mt: 2 },
  '@container (min-width: 640px)': {
    display: 'grid',
    gridTemplateColumns: 'minmax(260px, 45%) minmax(320px, 1fr)',
    gap: 2,
    alignItems: 'start',
    '& > :not(:first-of-type)': { mt: 0 },
  },
  '@container (min-width: 1000px)': {
    gridTemplateColumns: REVIEW_SPLITS[split].cols,
  },
});

/**
 * 左欄（原檔）跟著捲動：右欄往下改欄位時，紙留在眼前。
 * 只在雙欄時 sticky；單欄堆疊時照常捲走。
 */
export const reviewLeftSx = {
  minWidth: 0,
  '@container (min-width: 640px)': { position: 'sticky', top: 12 },
} as const;

/** 比例切換（只在雙欄寬度顯示；窄的時候切了也沒有差別）。 */
export const ReviewSplitToggle: React.FC<{ value: ReviewSplit; onChange: (v: ReviewSplit) => void }> = ({ value, onChange }) => (
  <Stack
    direction="row"
    alignItems="center"
    justifyContent="flex-end"
    gap={1}
    data-testid="review-split-bar"
    sx={{ display: 'none', mb: 1, '@container (min-width: 1000px)': { display: 'flex' } }}
  >
    <VerticalSplitIcon fontSize="small" sx={{ color: 'text.secondary' }} />
    <Typography variant="caption" color="text.secondary">原檔／欄位比例</Typography>
    <ToggleButtonGroup
      size="small"
      exclusive
      value={value}
      onChange={(_, v: ReviewSplit | null) => { if (v) onChange(v); }}
      data-testid="review-split-toggle"
    >
      {(Object.keys(REVIEW_SPLITS) as ReviewSplit[]).map((k) => (
        <ToggleButton key={k} value={k} data-testid={`review-split-${k}`} sx={{ py: 0.25, px: 1, fontSize: 12 }}>
          {REVIEW_SPLITS[k].label}
        </ToggleButton>
      ))}
    </ToggleButtonGroup>
  </Stack>
);
