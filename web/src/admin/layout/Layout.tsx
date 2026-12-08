import * as React from 'react';
import { Layout } from 'react-admin';
import { GlobalStyles } from '@mui/material';
import AppBar from './AppBar';
import Menu from './Menu';
import RouteTransition from './RouteTransition';
// 登入後依角色導向（只導第一次）
import LandingRedirect from '../domain-logic/components/energyOps/LandingRedirect';
import UnauthorizedWatcher from './UnauthorizedWatcher';

// 切頁效果的開關：'none' | 'enter' | 'crossfade' | 'cloud'（見 ./RouteTransition/README.md）。
const ROUTE_TRANSITION_MODE = 'cloud' as const;

export default ({ children }: { children: React.ReactNode }) => (
  <Layout appBar={AppBar} menu={Menu} sx={{ minWidth: { xs: 0, sm: 'fit-content' }, '& .RaLayout-appFrame, & .RaLayout-content, & .RaLayout-contentWithSidebar': { minWidth: 0 } }}>
    {/* 2026-12-08 手機 390px：表格在自己的容器內橫捲，不把整頁或全螢幕對話框撐寬。 */}
    <GlobalStyles styles={(theme) => ({ [theme.breakpoints.down('sm')]: {
      '.RaLayout-content .MuiTable-root, .MuiDialog-paper .MuiTable-root': { display: 'block', overflowX: 'auto', maxWidth: '100%', minWidth: '0 !important' },
      '.RaLayout-content': { paddingLeft: theme.spacing(1), paddingRight: theme.spacing(1) },
    } })} />
    {/* 副作用元件掛在 Layout 裡，不參與路由（catch-all 路由會吃掉所有頁面）。 */}
    <LandingRedirect />
    <UnauthorizedWatcher />
    <RouteTransition mode={ROUTE_TRANSITION_MODE}>{children}</RouteTransition>
  </Layout>
);
