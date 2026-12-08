import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import EasyFlowDefaultsSection from './EasyFlowDefaultsSection';
import { energyHttp } from '@/api/energy';
vi.mock('@/api/energy', () => ({ energyHttp: { get: vi.fn(), put: vi.fn() }, energyBase: (org: number) => `/api/v1/orgs/${org}/energy` }));
vi.mock('react-admin', () => ({ useNotify: () => vi.fn(), useTranslate: () => (k: string) => ({ 'energy.easyflowDefaults.companyCode': '公司代碼', 'energy.easyflowDefaults.title': 'EasyFlow 預設值' } as Record<string, string>)[k] ?? k }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it('無管理權：只看摘要與影響範圍，沒有輸入框或禁用框，未設定寫「未提供」', async () => {
  vi.mocked(energyHttp.get).mockResolvedValue({ data: { canManage: false, easyflowDefaults: { companyCode: '002' } } } as any);
  const { container } = render(<EasyFlowDefaultsSection orgId={9} stationId={4} />);
  const summary = await screen.findByTestId('easyflow-defaults-summary');
  expect(summary.querySelector('[data-field=companyCode]')?.textContent).toContain('002');
  expect(summary.querySelector('[data-field=paymentMethod]')?.textContent).toContain('未提供');
  expect(screen.getByText(/影響範圍：本案場之後開啟的電費/)).toBeTruthy();
  expect(container.querySelectorAll('input').length).toBe(0);
  expect(screen.queryByTestId('easyflow-defaults-edit')).toBeNull();
});

it('有管理權：按「編輯案場預設」才出現表單；取消回復；儲存送出全部 9 個 key', async () => {
  vi.mocked(energyHttp.get).mockResolvedValue({ data: { canManage: true, easyflowDefaults: { companyCode: '002' } } } as any);
  vi.mocked(energyHttp.put).mockResolvedValue({ data: { easyflowDefaults: { companyCode: '003' } } } as any);
  const { container } = render(<EasyFlowDefaultsSection orgId={9} stationId={4} />);
  fireEvent.click(await screen.findByTestId('easyflow-defaults-edit'));
  const input = () => screen.getByTestId('easyflow-defaults-companyCode').querySelector('input') as HTMLInputElement;
  fireEvent.change(input(), { target: { value: '999' } });
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  expect(container.querySelectorAll('input').length).toBe(0);
  fireEvent.click(screen.getByTestId('easyflow-defaults-edit'));
  expect(input().value).toBe('002');
  fireEvent.change(input(), { target: { value: '003' } });
  fireEvent.click(screen.getByTestId('easyflow-defaults-save'));
  await waitFor(() => expect(energyHttp.put).toHaveBeenCalledWith('/api/v1/orgs/9/energy/stations/4/easyflow-defaults', expect.objectContaining({ companyCode: '003', paymentMethod: null, expectedReceiptDays: null })));
  await waitFor(() => expect(screen.getByTestId('easyflow-defaults-summary').querySelector('[data-field=companyCode]')?.textContent).toContain('003'));
});
