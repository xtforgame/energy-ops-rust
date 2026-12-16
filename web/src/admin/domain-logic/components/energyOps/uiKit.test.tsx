import * as React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CardTable, CodeChip, DetailHero, DetailTabPanel, DetailTabs, EmptyState, FilterPills, PageHeader, ReadinessPill, SectionCard,
  StatCard, StatGrid, StatusPill, StepProgressChip, toneOf,
} from './uiKit';

afterEach(cleanup);

describe('uiKit 共用元件（卡 20261216-0630）', () => {
  it('PageHeader：標題、副標、右側操作列', () => {
    render(<PageHeader title="案場" subtitle="說明" actions={<button type="button">新增案場</button>} />);
    expect(screen.getByTestId('page-header-title').textContent).toBe('案場');
    expect(screen.getByTestId('page-header-subtitle').textContent).toBe('說明');
    expect(screen.getByTestId('page-header-actions').textContent).toBe('新增案場');
  });
  it('SectionCard：標題列與局部動作', () => {
    render(<SectionCard title="電號" actions={<button type="button">新增</button>} testId="sc">內文</SectionCard>);
    expect(screen.getByTestId('sc').textContent).toContain('電號');
    expect(screen.getByTestId('sc').textContent).toContain('新增');
    expect(screen.getByTestId('sc').textContent).toContain('內文');
  });
  it('ReadinessPill：一定帶文字，色調與狀態寫在屬性上', () => {
    render(<ReadinessPill tone="todo" label="要補" state="todo" testId="p" />);
    const p = screen.getByTestId('p');
    expect(p.textContent).toBe('要補');
    expect(p.getAttribute('data-tone')).toBe('todo');
    expect(p.getAttribute('data-state')).toBe('todo');
  });
  it('StepProgressChip：建檔 N/5，五格進度', () => {
    render(<StepProgressChip done={3} />);
    const c = screen.getByTestId('step-progress');
    expect(c.textContent).toContain('3/5');
    expect(c.getAttribute('data-done')).toBe('3');
    expect(c.getAttribute('title')).toBe('建檔進度 3/5');
  });
  it('EmptyState：有引導出口', () => {
    const go = vi.fn();
    render(<EmptyState title="還沒有案場" hint="先新增一個" action={{ label: '新增案場', onClick: go, testId: 'go' }} />);
    fireEvent.click(screen.getByTestId('go'));
    expect(go).toHaveBeenCalled();
  });
  it('FilterPills：單選，帶數字，點了回傳鍵', () => {
    const on = vi.fn();
    render(<FilterPills value="all" onChange={on} testId="f" options={[{ key: 'all', label: '全部', count: 3, testId: 'f-all' }, { key: 'todo', label: '要補', count: 1, testId: 'f-todo' }]} />);
    expect(screen.getByTestId('f-all').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('f-todo').textContent).toBe('要補1');
    fireEvent.click(screen.getByTestId('f-todo'));
    expect(on).toHaveBeenCalledWith('todo');
  });
});

describe('uiKit 第 2 批元件（卡 20261216-0757）', () => {
  it('CardTable：不改表格 DOM，列上的 testid 與點擊照舊，欄名記在屬性上', () => {
    const hit = vi.fn();
    render(
      <CardTable labels={['', '金額', '狀態']} testId="ct">
        <table><thead><tr><th>名稱</th><th>金額</th><th>狀態</th></tr></thead>
          <tbody><tr data-testid="row" onClick={hit}><td>示範</td><td>100</td><td>待審</td></tr></tbody></table>
      </CardTable>,
    );
    expect(screen.getByTestId('ct').getAttribute('data-card-labels')).toBe('|金額|狀態');
    expect(screen.getByTestId('ct').querySelectorAll('td')).toHaveLength(3);
    fireEvent.click(screen.getByTestId('row'));
    expect(hit).toHaveBeenCalled();
  });
  it('StatCard／StatGrid：標題、數字、說明', () => {
    render(<StatGrid testId="g"><StatCard label="已知發電量" value="1,234" hint="缺值 0 筆" testId="s" /></StatGrid>);
    expect(screen.getByTestId('s-value').textContent).toBe('1,234');
    expect(screen.getByTestId('g').textContent).toContain('缺值 0 筆');
  });
  it('DetailHero：標題、膠囊、摘要、動作', () => {
    render(<DetailHero title="示範地主" titleTestId="t" pills={<StatusPill state="active" label="啟用" testId="p" />} summary="統編 00000000" actions={<button type="button">編輯</button>} />);
    expect(screen.getByTestId('t').textContent).toBe('示範地主');
    expect(screen.getByTestId('p').getAttribute('data-tone')).toBe('ok');
    expect(screen.getByTestId('detail-hero-summary').textContent).toBe('統編 00000000');
    expect(screen.getByTestId('detail-hero-actions').textContent).toBe('編輯');
  });
  it('DetailTabs／DetailTabPanel：切換只換顯示，內容全部保持掛載', () => {
    const Demo = () => {
      const [v, setV] = React.useState<'a' | 'b'>('a');
      return (<>
        <DetailTabs<'a' | 'b'> prefix="x" value={v} onChange={setV} tabs={[{ key: 'a', label: 'A' }, { key: 'b', label: 'B' }]} />
        <DetailTabPanel prefix="x" tabKey="a" current={v}><span data-testid="in-a">A 內容</span></DetailTabPanel>
        <DetailTabPanel prefix="x" tabKey="b" current={v}><span data-testid="in-b">B 內容</span></DetailTabPanel>
      </>);
    };
    render(<Demo />);
    expect(screen.getByTestId('x-panel-b').hidden).toBe(true);
    expect(screen.getByTestId('in-b')).toBeTruthy();
    fireEvent.click(screen.getByTestId('x-tab-b'));
    expect(screen.getByTestId('x-panel-b').hidden).toBe(false);
    expect(screen.getByTestId('x-panel-a').hidden).toBe(true);
    expect(screen.getByTestId('in-a')).toBeTruthy();
  });
  it('toneOf／StatusPill／CodeChip：狀態鍵對色調，猜不到就 muted', () => {
    expect(toneOf('approved')).toBe('ok');
    expect(toneOf('needs_attention')).toBe('todo');
    expect(toneOf('queued')).toBe('wait');
    expect(toneOf('cancelled')).toBe('muted');
    expect(toneOf('???')).toBe('muted');
    render(<CodeChip code="R-D" name="度數×躉購費率" testId="c" />);
    expect(screen.getByTestId('c').textContent).toBe('R-D度數×躉購費率');
  });
});
