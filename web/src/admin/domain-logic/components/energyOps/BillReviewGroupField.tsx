import { Typography } from '@mui/material';

export default function BillReviewGroupField({ compact = false }: {
  base: string; billId: number; value: string | null; editable: boolean; onSaved: () => void | Promise<void>;
  compact?: boolean;
}) {
  return <Typography variant="body2" color="text.secondary" sx={{mb:compact?0:2}}>電費單審核人員（台電、天能共用）</Typography>;
}
