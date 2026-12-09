import * as React from 'react';
import { Divider, IconButton, ListItemIcon, ListItemText, ListSubheader, Menu, MenuItem, Tooltip, useMediaQuery } from '@mui/material';
import TuneIcon from '@mui/icons-material/Tune';
import CheckIcon from '@mui/icons-material/Check';
import Brightness4Icon from '@mui/icons-material/Brightness4';
import Brightness7Icon from '@mui/icons-material/Brightness7';
import { useLocaleState, useLocales, useStore, useTheme, useThemesContext, useTranslate } from 'react-admin';

import { themes, ThemeName } from '../themes/themes';

/**
 * 2026-12-08 手機 390px：頂端列放不下語言、主題、深淺切換三顆鈕，收成一顆「顯示設定」。
 * 三項沿用 react-admin 原本的狀態（locale、themeName store、light／dark），與桌面的
 * LocalesMenuButton、ThemeSwapper、ToggleThemeButton 改的是同一份設定。
 */
export const MobileDisplayMenu = () => {
    const translate = useTranslate();
    const [anchorEl, setAnchorEl] = React.useState<null | HTMLElement>(null);
    const locales = useLocales();
    const [locale, setLocale] = useLocaleState();
    const [themeName, setThemeName] = useStore<ThemeName>('themeName', 'jv');
    const currentTheme = themes.find((t) => t.name === themeName);
    const { darkTheme, defaultTheme } = useThemesContext();
    const prefersDark = useMediaQuery('(prefers-color-scheme: dark)', { noSsr: true });
    const [mode, setMode] = useTheme(defaultTheme || (prefersDark && darkTheme ? 'dark' : 'light'));
    const title = translate('eo.display.title', { _: '顯示設定' });
    const close = () => setAnchorEl(null);
    return (
        <>
            <Tooltip title={title} enterDelay={300}>
                <IconButton color="inherit" aria-label={title} data-testid="mobile-display-menu" onClick={(e) => setAnchorEl(e.currentTarget)}>
                    <TuneIcon />
                </IconButton>
            </Tooltip>
            <Menu open={!!anchorEl} anchorEl={anchorEl} onClose={close} slotProps={{ paper: { sx: { maxWidth: 'calc(100vw - 16px)' } } }}>
                {locales.length > 1 && <ListSubheader>{translate('eo.display.language', { _: '語言' })}</ListSubheader>}
                {locales.length > 1 && locales.map((l) => (
                    <MenuItem key={l.locale} selected={l.locale === locale} onClick={() => { setLocale(l.locale); close(); }}>
                        <ListItemIcon>{l.locale === locale ? <CheckIcon fontSize="small" /> : null}</ListItemIcon>
                        <ListItemText>{l.name}</ListItemText>
                    </MenuItem>
                ))}
                {locales.length > 1 && <Divider />}
                <ListSubheader>{translate('pos.action.change_theme', { _: '主題' })}</ListSubheader>
                {themes.map((t) => (
                    <MenuItem key={t.name} selected={t.name === themeName} onClick={() => { setThemeName(t.name); close(); }}>
                        <ListItemIcon>{t.name === themeName ? <CheckIcon fontSize="small" /> : null}</ListItemIcon>
                        <ListItemText>{t.name.charAt(0).toUpperCase() + t.name.slice(1)}</ListItemText>
                    </MenuItem>
                ))}
                {currentTheme?.dark && <Divider />}
                {currentTheme?.dark && (
                    <MenuItem data-testid="mobile-display-toggle-mode" onClick={() => { setMode(mode === 'dark' ? 'light' : 'dark'); close(); }}>
                        <ListItemIcon>{mode === 'dark' ? <Brightness7Icon fontSize="small" /> : <Brightness4Icon fontSize="small" />}</ListItemIcon>
                        <ListItemText>{mode === 'dark' ? translate('eo.display.light', { _: '切換為淺色' }) : translate('eo.display.dark', { _: '切換為深色' })}</ListItemText>
                    </MenuItem>
                )}
            </Menu>
        </>
    );
};
