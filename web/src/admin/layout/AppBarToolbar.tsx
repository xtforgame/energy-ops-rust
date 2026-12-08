import { Box } from '@mui/material';
import { LoadingIndicator, LocalesMenuButton } from 'react-admin';

import { ThemeSwapper } from '../themes/ThemeSwapper';

// 2026-12-08 手機 390px：語言與主題切換在 <600px 收起（頂端列放不下會把整頁撐寬）；重新整理與使用者選單保留。
export const AppBarToolbar = () => (
    <>
        <Box sx={{ display: { xs: 'none', sm: 'inline-flex' }, alignItems: 'center' }}>
            <LocalesMenuButton />
            <ThemeSwapper />
        </Box>
        <LoadingIndicator />
    </>
);
