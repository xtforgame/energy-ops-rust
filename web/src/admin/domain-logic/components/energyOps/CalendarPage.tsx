import * as React from 'react';
import {
  Box, Typography, Table, TableHead, TableBody, TableRow, TableCell, Stack, Tooltip, IconButton, TextField, Chip,
  Dialog, DialogTitle, DialogContent, DialogActions, Button, MenuItem, Select, InputLabel, FormControl,
  useMediaQuery, useTheme, Link,
} from '@mui/material';
import RefreshIcon from '@mui/icons-material/Refresh';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import { energyHttp, energyBase } from '@/api/energy';
import { useNotify, useTranslate } from 'react-admin';
import { useSearchParams } from 'react-router-dom';
import { useSelection } from '@/platform/selection/store';
import { apiErrorCode } from '../../../dataProvider/apiError';
import { EnergyPageFrame, EmptyRow, jvTokens } from './shared';
import { CardTable, FilterPills, OutlinedFields, PageHeader, SectionCard, StatCard, StatGrid } from './uiKit';
import {
  type CalendarView, type Feed, type FeedItem, type Filters, EMPTY_FILTERS, KIND_LABELS, STATUS_LABELS,
  addMonths, cellSlice, datePrefix, dateTypeLabel, feedQuery, notifyLabel, filtersFromParams, groupByDate, hasFilters, initialState, kindLabel,
  monthEnd, monthGrid, periodTitle, rangeFor, shiftAnchor, sourceHref, sourceLabel, statusLabel, taiwanToday, toParams, weekDays,
} from './calendarModel';

const EVENT_STATUSES = ['pending', 'overdue', 'done', 'cancelled'];
const PENDING_PAGE = 50;
const WEEKDAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

/** 狀態色：逾期燒橘（不是紅）、完成綠、取消灰、預估／試算淡色虛線框、其餘主色。 */
function chipSx(it: FeedItem) {
  const overdue = it.status === 'overdue' || it.status === 'missed';
  if (it.status === 'estimated') {
    return { color: jvTokens.primary, background: '#fff', border: `1px dashed ${jvTokens.primary}` };
  }
  const bg = overdue ? jvTokens.warn : it.status === 'done' ? jvTokens.ok : it.status === 'cancelled' ? jvTokens.muted : jvTokens.primary;
  return { color: '#fff', background: bg, border: `1px solid ${bg}` };
}

const EventChip: React.FC<{ it: FeedItem; onOpen: (it: FeedItem) => void; wrap?: boolean }> = ({ it, onOpen, wrap }) => (
  <Tooltip title={`${it.title}${it.basis ? `｜${it.basis}` : ''}`}>
    <Box
      component="button" type="button" data-testid="calendar-event" data-kind={it.kind} data-status={it.status}
      onClick={(e: React.MouseEvent) => { e.stopPropagation(); onOpen(it); }}
      sx={{
        display: 'block', width: '100%', textAlign: 'left', mt: 0.5, px: 0.75, py: 0.25, borderRadius: '6px', fontSize: 12, lineHeight: 1.5,
        cursor: 'pointer', font: 'inherit', ...chipSx(it),
        ...(wrap ? { whiteSpace: 'normal', wordBreak: 'break-word' } : { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }),
      }}
    >
      {datePrefix(it.dateType)}{it.title}
    </Box>
  </Tooltip>
);

const MultiSelect: React.FC<{
  label: string; value: string[]; onChange: (v: string[]) => void; options: Array<{ value: string; label: string }>; testId: string; width?: number;
}> = ({ label, value, onChange, options, testId, width = 180 }) => (
  <TextField
    select size="small" label={label} value={value} data-testid={testId} InputLabelProps={{ shrink: true }}
    sx={{ width: { xs: '100%', sm: width } }}
    SelectProps={{
      multiple: true, displayEmpty: true,
      renderValue: (sel) => ((sel as string[]).length ? (sel as string[]).map((s) => options.find((o) => o.value === s)?.label ?? s).join('、') : '全部'),
    }}
    onChange={(e) => { const v = e.target.value as unknown; onChange(typeof v === 'string' ? v.split(',') : (v as string[])); }}
  >
    {options.map((o) => <MenuItem key={o.value} value={o.value}>{o.label}</MenuItem>)}
  </TextField>
);

/**
 * P8 行事曆（卡 MPW84 改版）：月／週／清單、今天與前後期、同日多筆「＋N」展開、公司／案場／種類／狀態篩選。
 *
 * 資料來自 `GET /calendar-feed`：既有事件（提醒規則照舊）＋只顯示的預估收單、實收與下一步、
 * 繳費期限、租金有效付款日（試算另標）。統計小卡與展開都用同一份已篩選的項目，數字一致。
 * 篩選、檢視與日期寫在網址參數：換月、換週、重新整理都保留。
 */
const CalendarPage: React.FC = () => {
  const notify = useNotify();
  const translate = useTranslate();
  const theme = useTheme();
  const narrow = useMediaQuery(theme.breakpoints.down('sm'));
  const orgId = useSelection()?.organizationId;
  const [searchParams, setSearchParams] = useSearchParams();
  const [now,setNow]=React.useState(()=>new Date());
  React.useEffect(()=>{const timer=setInterval(()=>setNow(new Date()),30000);return ()=>clearInterval(timer);},[]);
  const today=taiwanToday();
  const init = React.useMemo(() => initialState(searchParams, today), []); // eslint-disable-line react-hooks/exhaustive-deps

  const [view, setView] = React.useState<CalendarView>(init.view);
  const [anchor, setAnchor] = React.useState(init.anchor);
  const [filters, setFilters] = React.useState<Filters>(() => filtersFromParams(searchParams));
  const [loading, setLoading] = React.useState(false);
  const [denied, setDenied] = React.useState(false);
  /** 資料標上它是哪一次查詢（查詢鍵）的結果；不是目前查詢的結果就不顯示。 */
  const [feed, setFeed] = React.useState<{ key: string; data: Feed } | null>(null);
  /** 篩選選項另存：查詢失敗清掉資料時，篩選下拉仍可用。 */
  const [options, setOptions] = React.useState<Feed['options'] | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  /** 查詢序號：只有最新一次查詢能寫資料、錯誤與載入狀態。 */
  const seq = React.useRef(0);
  /** notify 放 ref：查詢只跟範圍、篩選、組織有關，不因 notify 參照變動重發。 */
  const notifyRef = React.useRef(notify);
  notifyRef.current = notify;
  /** 清單「再載入」多接的段落（每段 ≤ 400 天，分段查）。 */
  const [extraMonths, setExtraMonths] = React.useState(0);
  const [dayOpen, setDayOpen] = React.useState<string | null>(null);
  const [detail, setDetail] = React.useState<FeedItem | null>(null);
  const [occurredOn, setOccurredOn] = React.useState('');
  const [status, setStatus] = React.useState('pending');
  const [saving, setSaving] = React.useState(false);
  const [creating, setCreating] = React.useState(false);
  const [draft, setDraft] = React.useState({ title: '', eventDate: '', stationId: '' });
  /** 待確認分頁（每頁 PENDING_PAGE 筆）；資料或篩選變了回到第 1 頁。 */
  const [pendingPage, setPendingPage] = React.useState(0);

  const base = energyBase(orgId);
  const range = React.useMemo(() => {
    const r = rangeFor(view, anchor, narrow);
    return view === 'list' && extraMonths ? { from: r.from, to: monthEnd(addMonths(r.to, extraMonths)) } : r;
  }, [view, anchor, extraMonths, narrow]);
  const queryKey = React.useMemo(() => JSON.stringify([orgId ?? null, feedQuery(range, filters)]), [orgId, range, filters]);

  // 網址參數同步（換檢視／日期／篩選都寫回，篩選跨期保留）。
  React.useEffect(() => { setSearchParams(toParams(view, anchor, filters), { replace: true }); }, [view, anchor, filters, setSearchParams]);

  const load = React.useCallback(async () => {
    const my = ++seq.current;
    const latest = () => my === seq.current;
    if (!orgId) { setFeed(null); setDenied(false); setError(null); setLoading(false); return; }
    setLoading(true); setDenied(false); setError(null);
    try {
      // 清單可能跨很多個月：每段最多 400 天，分段查再合併。
      const parts: Feed[] = [];
      let from = range.from;
      while (from <= range.to) {
        const to = monthEnd(addMonths(from, 11)) < range.to ? monthEnd(addMonths(from, 11)) : range.to;
        // eslint-disable-next-line no-await-in-loop
        const { data } = await energyHttp.get(`${base}/calendar-feed`, { params: feedQuery({ from, to }, filters) });
        parts.push(data as Feed);
        const [y, m] = to.split('-').map(Number);
        from = new Date(Date.UTC(y, m - 1, Number(to.slice(8)) + 1)).toISOString().slice(0, 10);
      }
      const merged: Feed = { ...parts[0], from: range.from, to: range.to, items: parts.flatMap((p) => p.items || []), pendingConfirm: parts[parts.length - 1]?.pendingConfirm || [] };
      const items = merged.items;
      merged.stats = {
        total: items.length,
        pending: items.filter((e) => e.status === 'pending').length,
        overdue: items.filter((e) => e.status === 'overdue' || e.status === 'missed').length,
        done: items.filter((e) => e.status === 'done').length,
        estimated: items.filter((e) => e.status === 'estimated').length,
      };
      if (!latest()) return; // 較早的查詢晚回來：丟掉，不蓋過最新的。
      setFeed({ key: queryKey, data: merged });
      if (merged.options) setOptions(merged.options);
      setPendingPage(0);
    } catch (e: any) {
      if (!latest()) return; // 過時的錯誤不顯示。
      setFeed(null); // 最新查詢失敗：不沿用前一個篩選／期間的結果。
      if (e?.response?.status === 403) setDenied(true);
      else {
        const msg = apiErrorCode(e) || e?.message || 'load failed';
        setError(msg);
        notifyRef.current(msg, { type: 'error' });
      }
    } finally {
      if (latest()) setLoading(false);
    }
  }, [orgId, base, range, filters, queryKey]);

  React.useEffect(() => { load(); }, [load]);

  const current = feed && feed.key === queryKey ? feed.data : null;
  const items = React.useMemo(() => current?.items ?? [], [current]);
  const byDate = React.useMemo(() => groupByDate(items), [items]);
  const stats = current?.stats ?? { total: 0, pending: 0, overdue: 0, done: 0, estimated: 0 };

  const go = (dir: -1 | 1) => { setExtraMonths(0); setAnchor((a) => shiftAnchor(view, a, dir)); };
  const goToday = () => { setExtraMonths(0); setAnchor(today); };
  const changeView = (v: CalendarView) => { setExtraMonths(0); setView(v); };
  const setF = (k: keyof Filters) => (v: string[]) => setFilters((f) => ({ ...f, [k]: v }));

  const openDetail = (it: FeedItem) => {
    setDetail(it);
    setOccurredOn(it.occurredOn ?? '');
    setStatus(EVENT_STATUSES.includes(it.status) ? it.status : 'pending');
  };

  const save = async () => {
    if (!detail?.eventId) return;
    setSaving(true);
    try {
      await energyHttp.patch(`${base}/calendar-events/${detail.eventId}`, { occurredOn: occurredOn || null, status });
      notify('ra.notification.updated', { type: 'info', messageArgs: { smart_count: 1 } });
      setDetail(null);
      load();
    } catch (e: any) {
      notify(apiErrorCode(e) || e?.message || 'save failed', { type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const create = async () => {
    setSaving(true);
    try {
      await energyHttp.post(`${base}/calendar-events`, {
        title: draft.title, kind: 'manual', eventDate: draft.eventDate, stationId: draft.stationId ? Number(draft.stationId) : null,
      });
      notify('ra.notification.created', { type: 'info', messageArgs: { smart_count: 1 } });
      setCreating(false);
      setDraft({ title: '', eventDate: '', stationId: '' });
      load();
    } catch (e: any) {
      notify(e?.response?.status === 403 ? '沒有新增事件的權限（需要主檔維護權）' : (apiErrorCode(e) || e?.message || 'save failed'), { type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const companyOpts = (options?.companies ?? []).map((c) => ({ value: String(c.id), label: c.name }));
  const stationOpts = (options?.stations ?? [])
    .filter((s) => !filters.companyId.length || (s.companyId != null && filters.companyId.includes(String(s.companyId))))
    .map((s) => ({ value: String(s.id), label: s.name }));
  const kindOpts = Object.entries(KIND_LABELS).map(([value, label]) => ({ value, label }));
  const statusOpts = ['pending', 'overdue', 'estimated', 'done', 'cancelled'].map((value) => ({ value, label: STATUS_LABELS[value] }));

  /** 手機逐日：只列有事件的日子，每天一張卡，文字換行不擠壓。 */
  const agenda = (dates: string[]) => {
    const days = dates.filter((d) => byDate[d]?.length);
    if (!days.length) return <Typography color="text.secondary" sx={{ p: 2 }}>{loading ? '載入中…' : '這段期間沒有事件'}</Typography>;
    return (
      <Stack gap={1} data-testid="calendar-agenda">
        {days.map((d) => (
          <Box key={d} data-testid="calendar-agenda-day" data-date={d} sx={{ border: `1px solid ${jvTokens.hairline}`, borderRadius: '10px', p: 1, background: d === today ? jvTokens.hoverBg : '#fff' }}>
            <Typography variant="subtitle2" sx={{ fontVariantNumeric: 'tabular-nums' }}>
              {d.slice(5).replace('-', '/')}（{translate(`energy.calendar.weekday.${WEEKDAY_KEYS[(new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7]}`)}）{d === today ? '・今天' : ''}・{byDate[d].length} 件
            </Typography>
            {byDate[d].map((it) => <EventChip key={it.id} it={it} onOpen={openDetail} wrap />)}
          </Box>
        ))}
      </Stack>
    );
  };

  const dayCell = (date: string, inMonth: boolean, tall?: boolean) => {
    const all = byDate[date] ?? [];
    const { shown, more } = tall ? { shown: all, more: 0 } : cellSlice(all);
    return (
      <Box
        key={date} data-testid="calendar-day" data-date={date} data-count={all.length}
        onClick={() => all.length && setDayOpen(date)}
        sx={{
          minHeight: tall ? 260 : 118, p: 0.75, minWidth: 0, overflow: 'hidden', cursor: all.length ? 'pointer' : 'default',
          border: `1px solid ${jvTokens.hairline}`, borderRadius: '8px',
          background: date === today ? jvTokens.hoverBg : inMonth ? '#fff' : '#fafafa',
        }}
      >
        <Typography variant="caption" sx={{ fontWeight: date === today ? 700 : 400, color: inMonth ? 'text.primary' : 'text.disabled' }}>
          {Number(date.slice(8))}{date === today ? ' 今天' : ''}
        </Typography>
        {shown.map((it) => <EventChip key={it.id} it={it} onOpen={openDetail} wrap={tall} />)}
        {more > 0 && (
          <Button
            size="small" data-testid="calendar-more" onClick={(e) => { e.stopPropagation(); setDayOpen(date); }}
            sx={{ mt: 0.25, minWidth: 0, px: 0.75, py: 0, fontSize: 12 }}
          >
            ＋{more}
          </Button>
        )}
      </Box>
    );
  };

  const weekdayHeader = (
    <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 1, mb: 1 }}>
      {WEEKDAY_KEYS.map((w) => (
        <Typography key={w} variant="caption" color="text.secondary" align="center">{translate(`energy.calendar.weekday.${w}`)}</Typography>
      ))}
    </Box>
  );

  const grid = monthGrid(anchor);
  const week = weekDays(anchor);

  return (
    <EnergyPageFrame orgId={orgId} denied={denied} loading={loading && !feed && !options && !error}>
      <PageHeader
        testId="calendar-page-header"
        title={translate('energy.calendar.title')}
        subtitle={`台灣時間 ${now.toLocaleString("zh-TW",{timeZone:"Asia/Taipei",dateStyle:"short",timeStyle:"short"})} ｜ ${periodTitle(view, anchor)}${view === 'list' && extraMonths ? `（再加 ${extraMonths} 個月）` : ''}・共 ${stats.total} 件`}
        actions={<>
          <Button size="small" variant="outlined" onClick={goToday} data-testid="calendar-today">今天</Button>
          <IconButton size="small" onClick={() => go(-1)} aria-label="上一期" data-testid="calendar-prev"><ChevronLeftIcon /></IconButton>
          <IconButton size="small" onClick={() => go(1)} aria-label="下一期" data-testid="calendar-next"><ChevronRightIcon /></IconButton>
          <FilterPills<CalendarView>
            value={view} onChange={changeView} testId="calendar-view"
            options={[
              { key: 'month', label: translate('energy.calendar.viewMonth'), testId: 'calendar-view-month' },
              { key: 'week', label: '週', testId: 'calendar-view-week' },
              { key: 'list', label: translate('energy.calendar.viewList'), testId: 'calendar-view-list' },
            ]}
          />
          {view === 'month' && !narrow && (
            <OutlinedFields>
              <TextField
                type="month" label={translate('energy.dashboard.month')} size="small"
                InputLabelProps={{ shrink: true }} sx={{ width: 160 }}
                value={anchor.slice(0, 7)} onChange={(e) => /^\d{4}-\d{2}$/.test(e.target.value) && setAnchor(`${e.target.value}-01`)}
                inputProps={{ 'data-testid': 'calendar-month' }}
              />
            </OutlinedFields>
          )}
          <Button size="small" variant="contained" onClick={() => { setDraft({ title: '', eventDate: anchor, stationId: '' }); setCreating(true); }} data-testid="calendar-create">新增事件</Button>
          <Tooltip title={translate('ra.action.refresh')}>
            <span><IconButton onClick={load} disabled={loading} aria-label={translate('ra.action.refresh')}><RefreshIcon /></IconButton></span>
          </Tooltip>
        </>}
      />

      <OutlinedFields>
      <Stack direction={{ xs: 'column', sm: 'row' }} gap={1} flexWrap="wrap" alignItems={{ sm: 'center' }} sx={{ mb: 2 }} data-testid="calendar-filters">
        <MultiSelect label="公司" value={filters.companyId} onChange={setF('companyId')} options={companyOpts} testId="calendar-filter-company" />
        <MultiSelect label="案場" value={filters.stationId} onChange={setF('stationId')} options={stationOpts} testId="calendar-filter-station" width={220} />
        <MultiSelect label="事件種類" value={filters.kind} onChange={setF('kind')} options={kindOpts} testId="calendar-filter-kind" />
        <MultiSelect label="狀態" value={filters.status} onChange={setF('status')} options={statusOpts} testId="calendar-filter-status" width={150} />
        {hasFilters(filters) && <Button size="small" onClick={() => setFilters(EMPTY_FILTERS)} data-testid="calendar-filter-clear">清除篩選</Button>}
      </Stack>
      </OutlinedFields>

      <StatGrid testId="calendar-stats" min={150}>
        <StatCard testId="calendar-stat-all" label="事件" value={stats.total} />
        <StatCard testId="calendar-stat-pending" label="待處理" value={stats.pending} tone={stats.pending ? 'wait' : undefined} />
        <StatCard testId="calendar-stat-overdue" label="逾期／錯過" value={stats.overdue} tone={stats.overdue ? 'todo' : undefined} />
        <StatCard testId="calendar-stat-estimated" label="預估／試算" value={stats.estimated} />
        <StatCard testId="calendar-stat-done" label="已完成" value={stats.done} tone={stats.done ? 'ok' : undefined} />
      </StatGrid>

      {loading && !current && <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }} data-testid="calendar-loading">載入中…</Typography>}
      {error && !loading && (
        <Stack direction="row" gap={1} alignItems="center" sx={{ mb: 1 }} data-testid="calendar-error">
          <Typography variant="body2" sx={{ color: jvTokens.warn }}>載入失敗（{error}），目前不顯示舊結果。</Typography>
          <Button size="small" onClick={load} data-testid="calendar-retry">重試</Button>
        </Stack>
      )}
      <SectionCard flush={view === 'list' && !narrow} testId="calendar-body">
        {view === 'month' && (narrow ? agenda(grid.filter((c) => c.inMonth).map((c) => c.date)) : (
          <Box data-testid="calendar-grid">
            {weekdayHeader}
            <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 1 }}>
              {grid.map((c) => dayCell(c.date, c.inMonth))}
            </Box>
          </Box>
        ))}
        {view === 'week' && (narrow ? agenda(week) : (
          <Box data-testid="calendar-week">
            {weekdayHeader}
            <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 1 }}>
              {week.map((d) => dayCell(d, true, true))}
            </Box>
          </Box>
        ))}
        {view === 'list' && (
          <>
            {narrow ? agenda(Object.keys(byDate).sort()) : (
              <CardTable card={false} labels={['日期', '事件', '種類', '案場', '下一步', '狀態']}>
                <Table size="small" data-testid="calendar-list">
                  <TableHead>
                    <TableRow>
                      <TableCell>日期</TableCell><TableCell>事件</TableCell><TableCell>種類</TableCell>
                      <TableCell>案場</TableCell><TableCell>下一步</TableCell><TableCell>狀態</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {items.length ? items.map((it) => (
                      <TableRow key={it.id} hover sx={{ cursor: 'pointer' }} onClick={() => openDetail(it)} data-testid="calendar-list-row">
                        <TableCell sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{it.date}</TableCell>
                        <TableCell>{it.title}</TableCell>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>{kindLabel(it.kind)}・{dateTypeLabel(it.dateType)}</TableCell>
                        <TableCell>{it.stationName || it.landownerName || '—'}</TableCell>
                        <TableCell>{it.nextStep?.label ?? '—'}</TableCell>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>{statusLabel(it.status)}</TableCell>
                      </TableRow>
                    )) : <EmptyRow colSpan={6} loading={loading} />}
                  </TableBody>
                </Table>
              </CardTable>
            )}
            <Box sx={{ p: 1.5, textAlign: 'center' }}>
              <Button size="small" onClick={() => setExtraMonths((n) => n + 3)} data-testid="calendar-list-more">再載入 3 個月</Button>
            </Box>
          </>
        )}
      </SectionCard>

      {!!current?.pendingConfirm?.length && (() => {
        const all = current.pendingConfirm;
        const pages = Math.max(1, Math.ceil(all.length / PENDING_PAGE));
        const page = Math.min(pendingPage, pages - 1);
        const rows = all.slice(page * PENDING_PAGE, (page + 1) * PENDING_PAGE);
        return (
          <SectionCard
            testId="calendar-pending"
            title={`待確認（沒有期限，不推定逾期）・${all.length} 件`}
            meta={<Typography variant="caption" color="text.secondary">不受日期範圍限制；套用公司、案場、種類、狀態篩選</Typography>}
          >
            <Stack gap={0.75}>
              {rows.map((p, i) => {
                const href = sourceHref(p);
                return (
                  // eslint-disable-next-line react/no-array-index-key
                  <Box key={`${page}-${i}`} data-testid="calendar-pending-row" sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'baseline' }}>
                    <Chip size="small" label={kindLabel(p.kind)} />
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>{p.title}</Typography>
                    <Typography variant="body2" color="text.secondary">{p.reason}</Typography>
                    {p.nextStep && <Typography variant="body2">→ {p.nextStep.label}</Typography>}
                    {href && <Link href={href} variant="body2">{sourceLabel(p)}</Link>}
                  </Box>
                );
              })}
              {pages > 1 && (
                <Stack direction="row" gap={1} alignItems="center" justifyContent="center" data-testid="calendar-pending-pager">
                  <Button size="small" disabled={page === 0} onClick={() => setPendingPage(page - 1)} data-testid="calendar-pending-prev">上一頁</Button>
                  <Typography variant="body2" data-testid="calendar-pending-page">第 {page + 1}／{pages} 頁（{page * PENDING_PAGE + 1}～{Math.min(all.length, (page + 1) * PENDING_PAGE)}）</Typography>
                  <Button size="small" disabled={page >= pages - 1} onClick={() => setPendingPage(page + 1)} data-testid="calendar-pending-next">下一頁</Button>
                </Stack>
              )}
            </Stack>
          </SectionCard>
        );
      })()}

      {/* ＋N 展開：當日全部，點任一筆開詳情。 */}
      <Dialog open={!!dayOpen} onClose={() => setDayOpen(null)} fullWidth maxWidth="sm" fullScreen={narrow} data-testid="calendar-day-dialog">
        <DialogTitle>{dayOpen}・{(dayOpen && byDate[dayOpen]?.length) || 0} 件</DialogTitle>
        <DialogContent dividers>
          {(dayOpen ? byDate[dayOpen] ?? [] : []).map((it) => (
            <Box key={it.id} sx={{ mb: 1 }}>
              <EventChip it={it} onOpen={(x) => { setDayOpen(null); openDetail(x); }} wrap />
              <Typography variant="caption" color="text.secondary">{kindLabel(it.kind)}・{dateTypeLabel(it.dateType)}・{statusLabel(it.status)}{it.nextStep ? `・下一步：${it.nextStep.label}` : ''}</Typography>
            </Box>
          ))}
        </DialogContent>
        <DialogActions><Button onClick={() => setDayOpen(null)} data-testid="calendar-day-close">{translate('ra.action.close')}</Button></DialogActions>
      </Dialog>

      {/* 事件詳情：依據、預估／明訂／實際、下一步、來源入口；正式事件可記實際發生日／改狀態（卡 E S1）。 */}
      <Dialog open={!!detail} onClose={() => setDetail(null)} fullWidth maxWidth="sm" fullScreen={narrow} data-testid="calendar-event-dialog">
        <DialogTitle sx={{ pr: 2 }}>{detail?.title}</DialogTitle>
        <DialogContent dividers>
          {detail && (
            <Stack gap={1.25}>
              <Stack direction="row" gap={0.75} flexWrap="wrap">
                <Chip size="small" label={kindLabel(detail.kind)} data-testid="calendar-detail-kind" />
                <Chip size="small" color={detail.dateType === 'actual' ? 'success' : detail.dateType === 'explicit' ? 'primary' : 'default'} variant={datePrefix(detail.dateType) ? 'outlined' : 'filled'} label={dateTypeLabel(detail.dateType)} data-testid="calendar-detail-date-type" />
                <Chip size="small" label={statusLabel(detail.status)} data-testid="calendar-detail-status" />
                <Chip size="small" variant="outlined" color={detail.formal ? 'primary' : 'default'} data-testid="calendar-detail-formal" label={notifyLabel(detail)} />
              </Stack>
              {detail.eventId ? (
                <>
                  <Typography variant="body2" data-testid="calendar-detail-scheduled"><b>排定日期</b>：{detail.scheduledDate ?? detail.date}（{dateTypeLabel(detail.dateType)}）{detail.period ? `・${detail.period}` : ''}</Typography>
                  <Typography variant="body2" data-testid="calendar-detail-occurred"><b>實際發生日</b>：{detail.occurredOn || '未填'}</Typography>
                </>
              ) : (
                <Typography variant="body2" data-testid="calendar-detail-date"><b>{dateTypeLabel(detail.dateType)}日期</b>：{detail.date}{detail.period ? `（${detail.period}）` : ''}</Typography>
              )}
              <Typography variant="body2" data-testid="calendar-detail-basis"><b>日期依據</b>：{detail.basis || '—'}</Typography>
              {detail.forecast && (
                <Typography variant="body2" color="text.secondary">樣本 {detail.forecast.sampleCount} 期・歷史 {detail.forecast.dayLow}～{detail.forecast.dayHigh} 日・{detail.forecast.confidence === 'low' ? '低信心' : '中位數推估'}（不算逾期、不發通知）</Typography>
              )}
              <Typography variant="body2" data-testid="calendar-detail-next"><b>下一步</b>：{detail.nextStep?.label ?? '—'}</Typography>
              <Typography variant="body2"><b>案場</b>：{detail.stationName || '—'}{detail.companyName ? `（${detail.companyName}）` : ''}{detail.landownerName ? `・${detail.landownerName}` : ''}</Typography>
              {detail.editable && detail.eventId && (
                <Stack gap={2} mt={1}>
                  <TextField
                    label={translate('energy.events.occurredOn')} type="date" value={occurredOn}
                    onChange={(e) => setOccurredOn(e.target.value)} InputLabelProps={{ shrink: true }}
                    data-testid="calendar-event-occurred"
                  />
                  <FormControl fullWidth data-testid="calendar-event-status">
                    <InputLabel>{translate('energy.events.status')}</InputLabel>
                    <Select label={translate('energy.events.status')} value={status} onChange={(e) => setStatus(e.target.value)}>
                      {EVENT_STATUSES.map((s) => <MenuItem key={s} value={s}>{translate(`energy.eventStatus.${s}`)}</MenuItem>)}
                    </Select>
                  </FormControl>
                </Stack>
              )}
            </Stack>
          )}
        </DialogContent>
        <DialogActions sx={{ flexWrap: 'wrap', gap: 1 }}>
          {detail && sourceHref(detail) && <Button href={sourceHref(detail)!} data-testid="calendar-detail-source">{sourceLabel(detail)}</Button>}
          <Button onClick={() => setDetail(null)} data-testid="calendar-detail-close">{translate('ra.action.cancel')}</Button>
          {detail?.editable && detail.eventId && (
            <Button variant="contained" onClick={save} disabled={saving} data-testid="calendar-event-save">{translate('ra.action.save')}</Button>
          )}
        </DialogActions>
      </Dialog>

      <Dialog open={creating} onClose={() => setCreating(false)} fullWidth maxWidth="xs" data-testid="calendar-create-dialog">
        <DialogTitle>新增事件</DialogTitle>
        <DialogContent>
          <Stack gap={2} mt={1}>
            <TextField label="標題" value={draft.title} onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))} inputProps={{ 'data-testid': 'calendar-create-title' }} />
            <TextField label="日期" type="date" value={draft.eventDate} InputLabelProps={{ shrink: true }} onChange={(e) => setDraft((d) => ({ ...d, eventDate: e.target.value }))} inputProps={{ 'data-testid': 'calendar-create-date' }} />
            <FormControl fullWidth>
              <InputLabel>案場（選填）</InputLabel>
              <Select label="案場（選填）" value={draft.stationId} onChange={(e) => setDraft((d) => ({ ...d, stationId: String(e.target.value) }))}>
                <MenuItem value="">—</MenuItem>
                {(options?.stations ?? []).map((s) => <MenuItem key={s.id} value={String(s.id)}>{s.name}</MenuItem>)}
              </Select>
            </FormControl>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCreating(false)}>{translate('ra.action.cancel')}</Button>
          <Button variant="contained" onClick={create} disabled={saving || !draft.title.trim() || !draft.eventDate} data-testid="calendar-create-save">{translate('ra.action.save')}</Button>
        </DialogActions>
      </Dialog>
    </EnergyPageFrame>
  );
};

export default CalendarPage;
