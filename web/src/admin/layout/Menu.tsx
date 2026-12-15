import * as React from 'react';
import { Box } from '@mui/material';
import { useLocation } from 'react-router-dom';

import {
    useTranslate,
    usePermissions,
    DashboardMenuItem,
    MenuItemLink,
    MenuProps,
    useSidebarState,
} from 'react-admin';
import PublicIcon from '@mui/icons-material/Public';
import { useSelection } from '@/platform/selection/store';

import { getMenuGroups, groupKeyForPath } from '../domain-logic/components/getMenuItems';
import SubMenu from './SubMenu';

// 台灣圖層沿用 App 5 隱藏（路由仍在）。
const SHOW_TAIWAN_MAP = false;

/** 卡 20261216-0630：群組展開狀態記在 localStorage（只記使用者手動切過的群）。 */
export const MENU_GROUPS_STORAGE_KEY = 'eo.menu.groups';

function readStored(): Record<string, boolean> {
    try {
        const raw = window.localStorage.getItem(MENU_GROUPS_STORAGE_KEY);
        const v = raw ? JSON.parse(raw) : {};
        return v && typeof v === 'object' ? v : {};
    } catch {
        return {};
    }
}

const Menu = ({ dense = false }: MenuProps) => {
    const translate = useTranslate();
    const { permissions } = usePermissions();
    const [open] = useSidebarState();
    const { pathname } = useLocation();
    const [openGroups, setOpenGroups] = React.useState<Record<string, boolean>>(readStored);

    // 切換組織時重算選單
    useSelection();

    const groups = getMenuGroups({ dense }, translate, permissions as string[] | undefined);
    const activeGroup = groupKeyForPath(groups, pathname);
    const isGroupOpen = (k: string, def: boolean) => openGroups[k] ?? def;
    const toggleGroup = (k: string, def: boolean) => setOpenGroups((s) => {
        const next = { ...s, [k]: !(s[k] ?? def) };
        try { window.localStorage.setItem(MENU_GROUPS_STORAGE_KEY, JSON.stringify(next)); } catch { /* 私密模式寫不進去就算了 */ }
        return next;
    });

    // 目前頁所在的群若是收合的，自動展開（不寫回 localStorage）：選中項永遠看得到。
    const [autoOpen, setAutoOpen] = React.useState<string | null>(null);
    React.useEffect(() => { setAutoOpen(activeGroup); }, [activeGroup]);

    return (
        <Box
            data-testid="side-menu"
            sx={{
                // ⚠️ 寬度必須跟著主題的 sidebar 寬（jv=238、其他=280），寫死會爆版
                width: (theme: any) => (open ? (theme.sidebar?.width ?? 250) : 50),
                // jv 的 AppBar 實高 68px，react-admin 只讓出 48px：第一項往下讓 20px，不被頂列蓋住。
                marginTop: '24px',
                marginBottom: 2,
                overflowX: 'hidden',
                transition: theme =>
                    theme.transitions.create('width', {
                        easing: theme.transitions.easing.sharp,
                        duration: theme.transitions.duration.leavingScreen,
                    }),
            }}
        >
            <DashboardMenuItem />
            {SHOW_TAIWAN_MAP && (
                <MenuItemLink
                    to="/taiwan-map"
                    primaryText={translate('tc.taiwanMap.title')}
                    leftIcon={<PublicIcon />}
                    dense={dense}
                />
            )}
            {groups.map(g => (
                <SubMenu
                    key={g.key}
                    groupKey={g.key}
                    handleToggle={() => {
                        // 自動展開中的群：第一次點標題是「收起」，以畫面為準
                        if (autoOpen === g.key && !isGroupOpen(g.key, g.defaultOpen)) { setAutoOpen(null); return; }
                        toggleGroup(g.key, g.defaultOpen);
                    }}
                    isOpen={isGroupOpen(g.key, g.defaultOpen) || autoOpen === g.key}
                    name={g.labelKey}
                    label={g.label}
                    icon={g.icon}
                    dense={dense}
                >
                    {g.items}
                </SubMenu>
            ))}
        </Box>
    );
};

export default Menu;
