import * as React from 'react';
import { Box, Card, CardContent, Stack, Typography } from '@mui/material';
import { jvTokens } from './shared';

/**
 * 卡 20261209-1202 第三輪：案場詳情的大區段（電費／租金／其他）。
 * - 區段標題（h2）＋一句狀態；這一區的主操作貼在標題右側，不浮在兩區之間。
 * - 區段內的子區塊（原本各自是一張卡片：電號、EasyFlow 預設、租金規則、地主分配…）統一成同一種樣式：
 *   不各自加框，只用細分隔線；子標題同一層級（16px 粗體）、表頭與留白一致。子元件本身的內容與行為不動。
 */
const subSx = {
  '& .MuiCard-root': { boxShadow: 'none', border: 0, borderRadius: 0, bgcolor: 'transparent', m: 0, borderBottom: `1px solid ${jvTokens.hairline}` },
  '& .MuiCard-root:last-of-type': { borderBottom: 0 },
  '& .MuiCard-root > .MuiCardContent-root': { px: 0, pt: 2, pb: '16px !important' },
  // 子區塊標題：各元件原本有 h6、subtitle1 兩種大小，這裡統一。
  '& .MuiCard-root > .MuiCardContent-root > .MuiTypography-h6, & .MuiCard-root > .MuiCardContent-root > .MuiTypography-subtitle1, & .MuiCard-root > .MuiCardContent-root > .MuiStack-root:first-of-type > .MuiTypography-h6, & .MuiCard-root > .MuiCardContent-root > .MuiStack-root:first-of-type > .MuiTypography-subtitle1':
    { fontSize: 16, fontWeight: 700, lineHeight: 1.5 },
  '& .MuiTableHead-root .MuiTableCell-root': { color: jvTokens.caption, fontSize: 13, fontWeight: 500 },
  // 手機：表格不把欄名與內容擠成一字一行；不換行、整張表可橫向捲動（欄位與資料不變）。
  '& .MuiTable-root': { display: { xs: 'block', md: 'table' }, overflowX: 'auto' },
  '& .MuiTableCell-root': { whiteSpace: { xs: 'nowrap', md: 'normal' } },
};

export const DetailSection: React.FC<{
  title: string; status?: React.ReactNode; actions?: React.ReactNode; testId: string; children: React.ReactNode;
}> = ({ title, status, actions, testId, children }) => {
  const id = `${testId}-title`;
  return (
    <Box component="section" aria-labelledby={id} data-testid={testId} sx={{ mt: 4, '&:first-of-type': { mt: 1 } }}>
      <Stack direction={{ xs: 'column', md: 'row' }} alignItems={{ md: 'center' }} justifyContent="space-between" gap={1}
        sx={{ pb: 1, borderBottom: `2px solid ${jvTokens.primary}` }}>
        <Stack direction="row" alignItems="baseline" columnGap={2} rowGap={0.5} flexWrap="wrap" sx={{ minWidth: 0 }}>
          <Typography component="h2" id={id} sx={{ fontSize: 20, fontWeight: 700 }}>{title}</Typography>
          {status && <Box sx={{ typography: 'body2', color: 'text.secondary', minWidth: 0 }} data-testid={`${testId}-status`}>{status}</Box>}
        </Stack>
        {actions && <Stack direction="row" gap={1} flexWrap="wrap" data-testid={`${testId}-actions`}>{actions}</Stack>}
      </Stack>
      <Box sx={subSx}>{children}</Box>
    </Box>
  );
};

/** 區段裡自己組的子區塊（例如「租金付款」）：與其他子區塊同一種樣式。 */
export const SubBlock: React.FC<{ title: string; testId?: string; children: React.ReactNode }> = ({ title, testId, children }) => (
  <Card data-testid={testId}>
    <CardContent>
      <Typography variant="subtitle1" mb={1}>{title}</Typography>
      {children}
    </CardContent>
  </Card>
);
