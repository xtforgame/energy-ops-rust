import * as React from 'react';
import { Box, Link, Stack, TableCell, TableRow, Tooltip, Typography } from '@mui/material';
import type { SiteAction, SiteReadiness } from './SiteLanes';
import { billShort, nextStep, rentShort, type ShortStatus, type Tone } from './siteStatus';
import { jvTokens } from './shared';
import { stationRoute } from './routes';
import { StepProgressChip } from './uiKit';
import { progressCount } from './siteTasks/wizardSteps';

/**
 * 卡 20261209-1202：案場列表的一列（照使用者確認的示意「案場流程示意.png」）。
 * 桌面：案場名稱｜電費｜租金｜下一步，一行（Carbon lg 48px）。手機：兩行（名稱／兩個短字＋下一步）。
 * 不放：專案編號、啟用 chip、項目符號、列內小標、角色與名單、第二個動作——都在案場內頁。
 * 長名稱以省略號收尾，滑過或鍵盤聚焦顯示全文；短字滑過或聚焦顯示完整一句。
 */
const TONE: Record<Tone, string> = { ok: jvTokens.ok, wait: jvTokens.gold, todo: jvTokens.warn, muted: jvTokens.muted };

export const ShortCell: React.FC<{ s: ShortStatus; testId: string }> = ({ s, testId }) => (
  <Tooltip title={s.full} enterTouchDelay={0} placement="bottom-start">
    <Box component="span" tabIndex={0} data-testid={testId} data-tone={s.tone} aria-label={`${s.text}。${s.full}`}
      sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75, whiteSpace: 'nowrap', cursor: 'default', borderRadius: 0.5, '&:focus-visible': { outline: `2px solid ${jvTokens.primary}`, outlineOffset: 2 } }}>
      <Box component="span" aria-hidden sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: TONE[s.tone], flexShrink: 0 }} />
      <span>{s.text}</span>
    </Box>
  </Tooltip>
);

const NameLink: React.FC<{ item: { stationId: number; name: string } }> = ({ item }) => (
  <Tooltip title={item.name} placement="bottom-start" enterDelay={400}>
    <Link href={`#${stationRoute(item.stationId)}`} data-testid="station-name-link" underline="hover" color="inherit"
      sx={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 600, minWidth: 0 }}>
      {item.name}
    </Link>
  </Tooltip>
);

const NextLink: React.FC<{ item: SiteReadiness; actions: SiteAction[]; onAction: (a: SiteAction) => void }> = ({ item, actions, onAction }) => {
  const n = nextStep(item, actions);
  if (!n.action) {
    return (
      <Tooltip title={n.who} enterTouchDelay={0}>
        <Box component="span" tabIndex={0} aria-label={`沒有你要做的事。${n.who}`} data-testid="site-next-none" sx={{ color: 'text.secondary' }}>—</Box>
      </Tooltip>
    );
  }
  const a = n.action;
  return (
    <Link component="button" type="button" onClick={() => onAction(a)} data-testid={`site-action-${a.task}`} underline="hover"
      sx={{ fontWeight: 700, whiteSpace: 'nowrap', color: jvTokens.primary, fontSize: 'inherit' }}>
      {n.label} →
    </Link>
  );
};

/** 桌面一列：四格，一行（卡 20261216-0630：第二格＝建檔進度 N/5＋電費線短字）。 */
export const SiteTableRow: React.FC<{ item: SiteReadiness; actions: SiteAction[]; onAction: (a: SiteAction) => void }> = ({ item, actions, onAction }) => (
  <TableRow hover data-testid="station-row" data-station-id={item.stationId} sx={{ height: 52, '& td': { py: 0.75, typography: 'body2' } }}>
    <TableCell sx={{ maxWidth: 0 }}><NameLink item={item} /></TableCell>
    <TableCell sx={{ maxWidth: 0 }}>
      <Stack direction="row" alignItems="center" gap={1.25} sx={{ minWidth: 0, overflow: 'hidden' }}>
        <StepProgressChip done={progressCount(item)} compact testId="site-progress" />
        <ShortCell s={billShort(item.bill, item.context)} testId="lane-bill-short" />
      </Stack>
    </TableCell>
    <TableCell sx={{ maxWidth: 0, overflow: 'hidden' }}><ShortCell s={rentShort(item.rent, item.context)} testId="lane-rent-short" /></TableCell>
    <TableCell><NextLink item={item} actions={actions} onAction={onAction} /></TableCell>
  </TableRow>
);

/** 手機一張卡片列：第一行名稱＋進度標章；第二行電費、租金兩個短字；第三行下一步（不縮字、不爆框）。 */
export const SiteMobileRow: React.FC<{ item: SiteReadiness; actions: SiteAction[]; onAction: (a: SiteAction) => void }> = ({ item, actions, onAction }) => (
  <Box component="li" data-testid="station-row" data-station-id={item.stationId}
    sx={{ listStyle: 'none', p: 1.5, mb: 1, border: `1px solid ${jvTokens.cardBorder}`, borderRadius: 2.5, bgcolor: '#fff', typography: 'body2', minWidth: 0 }}>
    <Stack direction="row" alignItems="center" gap={1} sx={{ minWidth: 0 }}>
      <Box sx={{ minWidth: 0, flex: 1 }}><NameLink item={item} /></Box>
      <StepProgressChip done={progressCount(item)} compact testId="site-progress" />
    </Stack>
    <Stack direction="row" alignItems="center" columnGap={1.5} rowGap={0.5} flexWrap="wrap" mt={0.75}>
      <Typography component="span" variant="body2" sx={{ display: 'inline-flex', gap: 0.5, alignItems: 'center', whiteSpace: 'nowrap', color: 'text.secondary' }}>電費 <ShortCell s={billShort(item.bill, item.context)} testId="lane-bill-short" /></Typography>
      <Typography component="span" variant="body2" sx={{ display: 'inline-flex', gap: 0.5, alignItems: 'center', whiteSpace: 'nowrap', color: 'text.secondary' }}>租金 <ShortCell s={rentShort(item.rent, item.context)} testId="lane-rent-short" /></Typography>
    </Stack>
    <Box sx={{ mt: 0.75, pt: 0.75, borderTop: `1px dashed ${jvTokens.cardBorder}`, display: 'flex', justifyContent: 'flex-end' }}>
      <NextLink item={item} actions={actions} onAction={onAction} />
    </Box>
  </Box>
);
