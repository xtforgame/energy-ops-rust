import * as React from 'react';
import {
  Box, Table, TableHead, TableBody, TableRow, TableCell,
  Tooltip, IconButton, Button,
} from '@mui/material';
import RefreshIcon from '@mui/icons-material/Refresh';
import { energyHttp, energyBase } from '@/api/energy';
import { useNotify, useTranslate } from 'react-admin';
import { useNavigate } from 'react-router-dom';
import { useSelection } from '@/platform/selection/store';
import { apiErrorCode } from '../../../dataProvider/apiError';
import { EnergyPageFrame, EmptyRow } from './shared';
import { calendarRoute } from './routes';
import { CardTable, FilterPills, PageHeader, ReadinessPill } from './uiKit';

interface NotificationRow {
  id: number; eventId: number; kind: string; message: string; notifyOn: string;
  readAt: string | null; eventDate: string | null; eventKind: string | null;
}

/** 卡 E S4：系統內通知（組織內共用，不指定收件人、不寄信）。點一筆跳到行事曆那一天。 */
const NotificationsPage: React.FC = () => {
  const notify = useNotify();
  const translate = useTranslate();
  const navigate = useNavigate();
  const orgId = useSelection()?.organizationId;
  const base = energyBase(orgId);

  const [loading, setLoading] = React.useState(false);
  const [denied, setDenied] = React.useState(false);
  const [rows, setRows] = React.useState<NotificationRow[]>([]);
  const [filter, setFilter] = React.useState<'unread' | 'all'>('unread');

  const load = React.useCallback(async () => {
    if (!orgId) { setRows([]); setDenied(false); return; }
    setLoading(true); setDenied(false);
    try {
      const { data } = await energyHttp.get(`${base}/notifications`, { params: filter === 'unread' ? { unread: 1 } : {} });
      setRows(Array.isArray(data) ? data : []);
    } catch (e: any) {
      if (e?.response?.status === 403) setDenied(true);
      else notify(apiErrorCode(e) || e?.message || 'load failed', { type: 'error' });
    } finally {
      setLoading(false);
    }
  }, [orgId, base, filter, notify]);

  React.useEffect(() => { load(); }, [load]);

  const markRead = async (id: number) => {
    try {
      await energyHttp.post(`${base}/notifications/${id}/read`);
      load();
    } catch (e: any) {
      notify(apiErrorCode(e) || e?.message || 'save failed', { type: 'error' });
    }
  };

  const openEvent = (row: NotificationRow) => {
    if (!row.readAt) markRead(row.id);
    navigate(calendarRoute(row.eventDate));
  };

  return (
    <EnergyPageFrame orgId={orgId} denied={denied} loading={loading}>
      {/* 卡 20261216-0757（第 2 批）：統一頁首；未讀／全部改單行膠囊；通知表白卡＋手機卡片列，未讀加「未讀」膠囊。 */}
      <PageHeader
        testId="notifications-page-header"
        title={translate('energy.notifications.title')}
        subtitle={`${filter === 'unread' ? '未讀' : '全部'} ${rows.length} 則・組織內共用，不寄信；點一則跳到行事曆那一天。`}
        actions={<>
          <FilterPills<'unread' | 'all'>
            value={filter} onChange={setFilter} testId="notifications-filter"
            options={[
              { key: 'unread', label: translate('energy.notifications.unreadOnly'), testId: 'notifications-filter-unread' },
              { key: 'all', label: translate('energy.notifications.all'), testId: 'notifications-filter-all' },
            ]}
          />
          <Tooltip title={translate('ra.action.refresh')}>
            <span><IconButton onClick={load} disabled={loading} aria-label={translate('ra.action.refresh')}><RefreshIcon /></IconButton></span>
          </Tooltip>
        </>}
      />

      <CardTable testId="notification-list" labels={[translate('energy.events.date'), '', translate('energy.notifications.title'), '']}>
          <Table size="small" data-testid="notification-table">
            <TableHead>
              <TableRow>
                <TableCell>{translate('energy.events.date')}</TableCell>
                <TableCell>{translate('energy.events.title')}</TableCell>
                <TableCell>{translate('energy.notifications.title')}</TableCell>
                <TableCell />
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.length ? rows.map((r) => (
                <TableRow
                  key={r.id} hover sx={{ cursor: 'pointer', fontWeight: r.readAt ? 400 : 700 }}
                  onClick={() => openEvent(r)} data-testid="notification-row" data-read={r.readAt ? '1' : '0'}
                >
                  <TableCell sx={{ fontVariantNumeric: 'tabular-nums' }}>{r.eventDate || '—'}</TableCell>
                  <TableCell sx={{ fontWeight: r.readAt ? 400 : 700 }}>
                    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                      {!r.readAt && <ReadinessPill tone="others" label="未讀" testId="notification-unread" />}
                      <span data-testid="notification-message">{r.message}</span>
                    </Box>
                  </TableCell>
                  <TableCell>{translate(`energy.notifications.kind.${r.kind}`, { _: r.kind })}</TableCell>
                  <TableCell>
                    {!r.readAt && (
                      <Button
                        size="small" variant="outlined"
                        onClick={(e) => { e.stopPropagation(); markRead(r.id); }}
                        data-testid="notification-mark-read"
                      >
                        {translate('energy.notifications.markRead')}
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              )) : <EmptyRow colSpan={4} loading={loading} />}
            </TableBody>
          </Table>
      </CardTable>
    </EnergyPageFrame>
  );
};

export default NotificationsPage;
