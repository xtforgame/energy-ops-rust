import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EmptyState, FilterPills, PageHeader, ReadinessPill, SectionCard, StepProgressChip } from './uiKit';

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
