import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

const setLocale = vi.fn(), setThemeName = vi.fn(), setMode = vi.fn();
let themeName = 'soft', mode = 'light';
vi.mock('react-admin', async () => ({
  ...(await vi.importActual<object>('react-admin')),
  useLocales: () => [{ locale: 'zh-TW', name: '繁體中文' }, { locale: 'en', name: 'English' }],
  useLocaleState: () => ['zh-TW', setLocale],
  useStore: () => [themeName, setThemeName],
  useTheme: () => [mode, setMode],
  useThemesContext: () => ({}),
  useTranslate: () => (_k: string, o?: { _?: string }) => o?._ ?? _k,
}));
import { MobileDisplayMenu } from './MobileDisplayMenu';
afterEach(() => { cleanup(); vi.clearAllMocks(); themeName = 'soft'; mode = 'light'; });

it('一顆「顯示設定」鈕裡有語言、主題與深淺切換，改的是 react-admin 原本的設定', () => {
  render(<MobileDisplayMenu />);
  fireEvent.click(screen.getByRole('button', { name: '顯示設定' }));
  expect(screen.getByText('語言')).toBeTruthy();
  fireEvent.click(screen.getByRole('menuitem', { name: 'English' }));
  expect(setLocale).toHaveBeenCalledWith('en');
  fireEvent.click(screen.getByRole('button', { name: '顯示設定' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Nano' }));
  expect(setThemeName).toHaveBeenCalledWith('nano');
  fireEvent.click(screen.getByRole('button', { name: '顯示設定' }));
  fireEvent.click(screen.getByTestId('mobile-display-toggle-mode'));
  expect(setMode).toHaveBeenCalledWith('dark');
});

it('目前主題沒有深色版時不顯示深淺切換', () => {
  themeName = 'chiptune';
  render(<MobileDisplayMenu />);
  fireEvent.click(screen.getByRole('button', { name: '顯示設定' }));
  expect(screen.queryByTestId('mobile-display-toggle-mode')).toBeNull();
  expect(screen.getByRole('menuitem', { name: 'Chiptune' })).toBeTruthy();
});
