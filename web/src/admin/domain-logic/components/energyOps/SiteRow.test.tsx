import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Table, TableBody } from '@mui/material';
import { SiteMobileRow, SiteTableRow } from './SiteRow';
import { myActions, type SiteReadiness } from './SiteLanes';

afterEach(cleanup);
const lane = (over: any = {}) => ({ state: 'todo', label: '要補', text: '建立案場租金規則（合約 R-B）。', next: { owner: 'builder', task: 'rentRule', taskLabel: null }, flags: [], missing: [], actions: [{ owner: 'builder', task: 'rentRule', label: '建立租金規則' }], ...over });
const site = (over: any = {}): SiteReadiness => ({
  stationId: 247, name: '一個名稱很長很長很長很長很長很長很長很長的案場', projectCode: '112WJC0033', enabled: true, onboarding: null,
  bill: lane({ state: 'todo', text: '可收單送審；付款交接缺 5 項。', next: { owner: 'builder', task: 'easyflow', taskLabel: null }, actions: [{ owner: 'builder', task: 'easyflow', label: '補 EasyFlow 預設' }],
    collect: { state: 'ready', label: '可以', text: '電號表 1 筆：可送審。' }, handoff: { state: 'todo', label: '缺 5 項', text: '案場預設缺：EasyFlow 公司代碼。', missing: [] } }) as any,
  rent: lane() as any, context: {}, ...over,
});
const inTable = (el: React.ReactElement) => render(<Table><TableBody>{el}</TableBody></Table>);

describe('案場列表一列', () => {
  it('一列四格：名稱（連到詳情）、電費短字、租金短字、最多一個下一步；不出現專案編號與第二個動作', () => {
    const it0 = site();
    const onAction = vi.fn();
    inTable(<SiteTableRow item={it0} actions={myActions(it0, { canManage: true, canAct: true })} onAction={onAction} />);
    const row = screen.getByTestId('station-row');
    expect(row.querySelectorAll('td')).toHaveLength(4);
    expect(screen.getByTestId('station-name-link').getAttribute('href')).toBe('#/energyStationConsole/247/show');
    expect(screen.getByTestId('lane-bill-short').textContent).toBe('已設電號');
    expect(screen.getByTestId('lane-rent-short').textContent).toBe('缺規則');
    expect(row.textContent).not.toContain('112WJC0033');
    expect(row.querySelectorAll('button')).toHaveLength(1);
    fireEvent.click(screen.getByTestId('site-action-rentRule'));
    expect(onAction.mock.calls[0][0].task).toBe('rentRule');
    expect(screen.getByTestId('site-action-rentRule').textContent).toBe('設定租金 →');
  });
  it('短字的完整一句可被輔助技術讀到（不只靠顏色）', () => {
    inTable(<SiteTableRow item={site()} actions={[]} onAction={() => {}} />);
    expect(screen.getByTestId('lane-bill-short').getAttribute('aria-label')).toContain('付款交接缺 5 項');
  });
  it('沒有我能做的：顯示「—」並說明輪到誰', () => {
    const it0 = site({ rent: lane({ state: 'waitOthers', next: { owner: 'asset', task: null, taskLabel: null }, actions: [], flags: [{ key: 'payeeUnverified', label: '受款人待核實', detail: '合約出租方：甲；分配表土地所有權人：乙。' }] }) });
    inTable(<SiteTableRow item={it0} actions={[]} onAction={() => {}} />);
    expect(screen.getByTestId('site-next-none').textContent).toBe('—');
    expect(screen.getByTestId('site-next-none').getAttribute('aria-label')).toContain('資產管理');
    expect(screen.getByTestId('lane-rent-short').textContent).toBe('等資產管理核實');
  });
  it('手機：兩行（名稱／電費・租金＋一個下一步）', () => {
    const it0 = site();
    render(<ul><SiteMobileRow item={it0} actions={myActions(it0, { canManage: true, canAct: true })} onAction={() => {}} /></ul>);
    const row = screen.getByTestId('station-row');
    expect(row.textContent).toContain('電費');
    expect(row.querySelectorAll('button')).toHaveLength(1);
    expect(row.querySelector('details')).toBeNull();
  });
});
