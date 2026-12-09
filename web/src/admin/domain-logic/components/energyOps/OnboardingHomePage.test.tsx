import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { energyHttp } from '@/api/energy';
import OnboardingHomePage from './OnboardingHomePage';

const state = vi.hoisted(() => ({ perms: [] as string[] }));
vi.mock('@/api/energy', () => ({ energyBase: () => '/api/test', energyHttp: { get: vi.fn() } }));
vi.mock('@/platform/selection/store', () => ({ useSelection: () => ({ organizationId: 2 }) }));
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn(), useLocation: () => ({ pathname: '/energyOnboardingConsole', search: '' }) }));
vi.mock('react-admin', async (importOriginal) => ({ ...(await importOriginal<any>()), usePermissions: () => ({ permissions: state.perms }) }));
vi.mock('./shared', async () => {
  const real = await vi.importActual<any>('./shared');
  return { ...real, EnergyPageFrame: ({ children }: any) => children };
});
beforeEach(() => vi.resetAllMocks());
afterEach(cleanup);

it('只有主檔維護權：顯示說明落點，不打會 403 的讀取 API', async () => {
  state.perms = ['energy:master:manage'];
  render(<OnboardingHomePage />);
  expect(screen.getByTestId('home-no-view').textContent).toContain('energy:flow:view');
  await new Promise((r) => setTimeout(r, 20));
  expect(energyHttp.get).not.toHaveBeenCalled();
});

it('主檔加檢視權：讀兩條線並列出我能處理的事', async () => {
  state.perms = ['energy:master:manage', 'energy:flow:view'];
  vi.mocked(energyHttp.get).mockResolvedValue({ data: { asOf: '2026-12-09', canManage: true, canAct: false, summary: { stations: 0, bill: {}, rent: {} }, items: [] } } as any);
  render(<OnboardingHomePage />);
  await waitFor(() => expect(energyHttp.get).toHaveBeenCalledWith('/api/test/station-readiness', expect.anything()));
  expect(screen.queryByTestId('home-no-view')).toBeNull();
  expect(await screen.findByTestId('home-mine-empty')).toBeTruthy();
});
