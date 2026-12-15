import * as React from 'react';
import { ReactElement, ReactNode } from 'react';
import {
    Box,
    List,
    MenuItem,
    ListItemIcon,
    Typography,
    Collapse,
    Tooltip,
} from '@mui/material';
import ExpandMore from '@mui/icons-material/ExpandMore';
import { useTranslate, useSidebarState } from 'react-admin';

interface Props {
    dense: boolean;
    handleToggle: () => void;
    icon: ReactElement;
    isOpen: boolean;
    name: string;
    /** 直接給的顯示名（優先於 i18n key） */
    label?: string;
    groupKey?: string;
    children: ReactNode;
}

/**
 * 卡 20261216-0630：群組標題改成小標＋右側展開箭頭；收合時項目**仍掛在 DOM**（不 unmount），
 * 既有 `data-testid="menu-*"` 永遠找得到（例如 smoke 等 `menu-my-invitations` 出現）。
 */
const SubMenu = (props: Props) => {
    const { handleToggle, isOpen, name, label, icon, children, dense, groupKey } = props;
    const translate = useTranslate();
    const [sidebarIsOpen] = useSidebarState();
    const text = label ?? translate(name);

    const header = (
        <MenuItem
            dense={dense}
            onClick={handleToggle}
            aria-expanded={isOpen}
            data-testid={groupKey ? `menu-group-${groupKey}` : undefined}
            sx={{
                mx: 1, mt: 1.25, mb: 0.25, px: 1.25, py: 0.5, minHeight: 32, borderRadius: 2,
                color: 'text.secondary', '&:hover': { backgroundColor: 'action.hover' },
            }}
        >
            <ListItemIcon sx={{ minWidth: 30, color: 'inherit', '& svg': { fontSize: 18 } }}>
                {icon}
            </ListItemIcon>
            <Typography variant="inherit" sx={{ flex: 1, fontSize: 12.5, fontWeight: 700, letterSpacing: '.06em', whiteSpace: 'nowrap' }}>
                {text}
            </Typography>
            <Box component="span" sx={{ display: 'inline-flex', transition: 'transform 160ms', transform: isOpen ? 'rotate(0deg)' : 'rotate(-90deg)', opacity: 0.7 }}>
                <ExpandMore fontSize="small" />
            </Box>
        </MenuItem>
    );

    return (
        <div data-testid={groupKey ? `menu-group-${groupKey}-wrap` : undefined}>
            {sidebarIsOpen || isOpen ? (
                header
            ) : (
                <Tooltip title={text} placement="right">
                    {header}
                </Tooltip>
            )}
            <Collapse in={isOpen} timeout="auto">
                <List
                    dense={dense}
                    component="div"
                    disablePadding
                    sx={{
                        '& .MuiMenuItem-root': {
                            transition:
                                'padding-left 195ms cubic-bezier(0.4, 0, 0.6, 1) 0ms',
                            paddingLeft: theme =>
                                sidebarIsOpen
                                    ? theme.spacing(1.5)
                                    : theme.spacing(1),
                        },
                    }}
                >
                    {children}
                </List>
            </Collapse>
        </div>
    );
};

export default SubMenu;
