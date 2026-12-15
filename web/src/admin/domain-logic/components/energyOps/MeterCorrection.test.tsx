import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { energyHttp } from '@/api/energy';
import { MetersSection } from './StationDetailPage';

const access = vi.hoisted(() => ({ manage: true }));
vi.mock('@/api/energy', () => ({ energyHttp: { get: vi.fn(), patch: vi.fn() }, energyBase: () => '/org' }));
vi.mock('react-admin', async importOriginal => ({
  ...await importOriginal<typeof import('react-admin')>(),
  useNotify: () => vi.fn(), useTranslate: () => (key: string) => key,
}));
vi.mock('./shared', async importOriginal => ({
  ...await importOriginal<typeof import('./shared')>(), useCanManageMasters: () => access.manage,
}));
const meter = { id: 7, customerNumber: '12-34', usage: 'wholesale' };
beforeEach(() => {
  vi.resetAllMocks();
  access.manage = true;
  vi.mocked(energyHttp.get).mockResolvedValue({ data: [meter] } as any);
});
afterEach(cleanup);

it('更正電號只傳新舊號碼，成功後刷新並顯示歷程', async () => {
  const done = vi.fn();
  render(<MetersSection orgId={1} stationId={2} onDone={done} />);
  fireEvent.click(await screen.findByText('編輯電號'));
  const save = screen.getByText('儲存更正');
  expect(save.hasAttribute('disabled')).toBe(true);
  const input = screen.getByRole('textbox');
  fireEvent.change(input, { target: { value: ' ' } });
  expect(save.hasAttribute('disabled')).toBe(true);
  fireEvent.change(input, { target: { value: ' 12-35 ' } });
  vi.mocked(energyHttp.get).mockResolvedValue({ data: [{ ...meter, customerNumber: '12-35',
    numberHistory: [{ before: '12-34', to: '12-35', actor: '財務', at: '2026-12-14T01:00:00Z' }] }] } as any);
  fireEvent.click(save);
  await waitFor(() => expect(done).toHaveBeenCalledOnce());
  expect(energyHttp.patch).toHaveBeenCalledWith('/org/meters/7', { expectedCustomerNumber: '12-34', customerNumber: '12-35' });
  expect(await screen.findByText(/12-34 → 12-35/)).toBeTruthy();
});

it('重複時保留輸入，取消無需重送', async () => {
  vi.mocked(energyHttp.patch).mockRejectedValue({ response: { data: { code: 'meter_overlap' } } });
  render(<MetersSection orgId={1} stationId={2} />);
  fireEvent.click(await screen.findByText('編輯電號'));
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '12-36' } });
  fireEvent.click(screen.getByText('儲存更正'));
  expect(await screen.findByText(/使用期間重疊/)).toBeTruthy();
  expect(screen.getByDisplayValue('12-36')).toBeTruthy();
  fireEvent.click(screen.getByText('取消'));
  expect(energyHttp.patch).toHaveBeenCalledOnce();
});

it('唯讀人員看得到電號但沒有編輯入口', async () => {
  access.manage = false;
  render(<MetersSection orgId={1} stationId={2} />);
  expect(await screen.findByText('12-34')).toBeTruthy();
  expect(screen.queryByText('編輯電號')).toBeNull();
});
