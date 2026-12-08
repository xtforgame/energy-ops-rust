import { Box } from '@mui/material';
import { LoadingIndicator, LocalesMenuButton } from 'react-admin';

import { ThemeSwapper } from '../themes/ThemeSwapper';
import { MobileDisplayMenu } from './MobileDisplayMenu';

// 2026-12-08 手機 390px：語言、主題、深淺切換在 <600px 收進一顆「顯示設定」選單（頂端列放不下三顆鈕會把整頁撐寬）；
// ≥600px 照舊三顆分開。兩邊改的是同一份設定。
export const AppBarToolbar = () => (
    <>
        <Box sx={{ display: { xs: 'none', sm: 'inline-flex' }, alignItems: 'center' }}>
            <LocalesMenuButton />
            <ThemeSwapper />
        </Box>
        <Box sx={{ display: { xs: 'inline-flex', sm: 'none' }, alignItems: 'center' }}>
            <MobileDisplayMenu />
        </Box>
        <LoadingIndicator />
    </>
);
