import * as React from 'react';
import {
  TranslateFunction,
  MenuItemLink,
  MenuProps,
} from 'react-admin';
import PeopleIcon from '@mui/icons-material/People';
import AccountTreeIcon from '@mui/icons-material/AccountTree';
// 流程單（執行）＝「在跑、等著人動」—— 不與治理層的 AccountTree 撞圖示。
import PendingActionsIcon from '@mui/icons-material/PendingActions';
// energy-ops-console。icon 一律用元件，禁用 emoji（專案鐵律）。
import BoltIcon from '@mui/icons-material/Bolt';
import AssignmentIcon from '@mui/icons-material/Assignment';
import SolarPowerIcon from '@mui/icons-material/SolarPower';
import SpaceDashboardIcon from '@mui/icons-material/SpaceDashboard';
import MoveToInboxIcon from '@mui/icons-material/MoveToInbox';
import EventIcon from '@mui/icons-material/Event';
import NotificationsIcon from '@mui/icons-material/Notifications';
import AlarmIcon from '@mui/icons-material/Alarm';
import MailOutlineIcon from '@mui/icons-material/MailOutline';
import FolderIcon from '@mui/icons-material/Folder';
import GroupsIcon from '@mui/icons-material/Groups';
import SettingsIcon from '@mui/icons-material/Settings';
import BadgeIcon from '@mui/icons-material/Badge';
import KeyIcon from '@mui/icons-material/Key';
import VerifiedUserIcon from '@mui/icons-material/VerifiedUser';
import AdminPanelSettingsIcon from '@mui/icons-material/AdminPanelSettings';
import ManageAccountsIcon from '@mui/icons-material/ManageAccounts';
import MailIcon from '@mui/icons-material/Mail';
import PersonIcon from '@mui/icons-material/Person';
import { canSeeInMenu } from '@/platform/permissions';
import BillsMenuItem from './energyOps/BillsMenuItem';

export interface MenuGroup {
  key: string;
  labelKey: string;       // i18n key（SubMenu name）
  /** 顯示名（卡 20261216-0630 的四群直接給中文，不再依賴 i18n key） */
  label?: string;
  icon: React.ReactElement;
  items: React.ReactElement[];
  /** 這一群包含的路由（`/xxx`）；目前頁在群內時自動展開，選中項不會被藏起來 */
  paths: string[];
  /** 預設展開 */
  defaultOpen: boolean;
}

/** 非 Resource 的獨立頁（我的邀請、個人資料）：自己帶路徑、標題 key 與 testid。 */
interface Standalone { to: string; labelKey: string; testId: string }
type Entry = [string, React.ReactNode] | [string, React.ReactNode, Standalone];

/**
 * 卡 20261216-0630（全站 UI 重構第 1 批）：左側導覽由原本平排約 26 項整理成 **4 個清楚群組**。
 * - 日常作業、案場與主檔：每天要用，預設展開。
 * - 報表與追蹤、系統與設定：偶爾用，預設收合；展開狀態記在 localStorage（`eo.menu.groups`）。
 * 全部既有路由與 `data-testid="menu-*"` 保留（收合時項目仍掛在 DOM，只是不顯示）；點群組標題即可展開。
 *
 * 舊的「設定與稽核」群（流程總覽、稽核）沿用 App 5 隱藏，路由仍在；超級管理員兩項依權限放在「系統與設定」最後。
 */
const GROUPS: Array<{ key: string; label: string; icon: React.ReactElement; defaultOpen: boolean; entries: Entry[] }> = [
  {
    key: 'daily', label: '日常作業', icon: <BoltIcon />, defaultOpen: true,
    entries: [
      // 我的工作（`LIFECYCLE.md §7.3`）：工作台與「我參與過的」是同一頁的兩個頁籤。
      ['energyMyWorkConsole', <AssignmentIcon />],
      // 送件（§7.2）：收件台與送單紀錄合併成的一個項目。
      ['energyIngestConsole', <MoveToInboxIcon />],
      // 電費單帶待指認角標（§7.4）：`null` ＝ 這一項自己畫。
      ['energyBillConsole', null],
      ['energyEfTasksConsole', <PendingActionsIcon />],
    ],
  },
  {
    key: 'masters', label: '案場與主檔', icon: <SolarPowerIcon />, defaultOpen: true,
    entries: [
      // 卡 20261209-0450：建檔工作（我能處理的建檔事項）放在案場前面。
      ['energyOnboardingConsole', <AssignmentIcon />],
      ['energyStationConsole', <SolarPowerIcon />],
      ['energyLandownerConsole', <PeopleIcon />],
      ['energyContractConsole', <AssignmentIcon />],
    ],
  },
  {
    key: 'reports', label: '報表與追蹤', icon: <SpaceDashboardIcon />, defaultOpen: false,
    entries: [
      // 流程單（執行）：選單閘是 `view-all`（`MENU_PERMISSION_MAP`），沒權限整條隱藏。
      ['energyExecutionConsole', <PendingActionsIcon />],
      ['energyReportsConsole', <SpaceDashboardIcon />],
      ['energyArchiveConsole', <FolderIcon />],
      ['energyCalendarConsole', <EventIcon />],
      ['energyDashboardConsole', <SpaceDashboardIcon />],
    ],
  },
  {
    key: 'system', label: '系統與設定', icon: <SettingsIcon />, defaultOpen: false,
    entries: [
      // 組織（6 項）
      ['organizationMembers', <PeopleIcon />],
      ['organizationInvitations', <MailOutlineIcon />],
      ['projects', <FolderIcon />],
      ['projectMembers', <GroupsIcon />],
      ['departments', <AccountTreeIcon />],
      ['organizationSettings', <SettingsIcon />],
      // 權限（3 項）
      ['rbacRoles', <BadgeIcon />],
      ['rbacPermissions', <KeyIcon />],
      ['rbacGrants', <VerifiedUserIcon />],
      ['energyReminderConsole', <AlarmIcon />],
      ['energyNotificationConsole', <NotificationsIcon />],
      // 個人收件匣與個人資料：任何登入者都看得到（不經權限閘）。
      ['myInvitations', <MailIcon />, { to: '/my-invitations', labelKey: 'tc.inbox.title', testId: 'menu-my-invitations' }],
      ['profile', <PersonIcon />, { to: '/profile', labelKey: 'eo.profile.title', testId: 'menu-profile' }],
      // 超級管理員（依權限）
      ['adminUsers', <ManageAccountsIcon />],
      ['adminRbac', <AdminPanelSettingsIcon />],
    ],
  },
];

/**
 * 暫時隱藏的資源（2026-08-26 使用者指示；路由仍在，直接打 URL 照樣進得去）：
 * 舊「設定與稽核」群的流程總覽、稽核。要恢復就把它們加回 GROUPS。
 */
export const HIDDEN_RESOURCES = ['energyWorkflowConsole', 'energyAuditConsole'] as const;

const itemLabel = (translate: TranslateFunction, key: string) =>
  translate(`resources.${key}.name`, { smart_count: 2 });

/** 分組後的選單（gated）。Menu.tsx 以 SubMenu render 每組。 */
export const getMenuGroups = (
  props: MenuProps,
  translate: TranslateFunction,
  permissions?: string[] | null,
): MenuGroup[] => GROUPS.map((g) => {
  const visible = g.entries.filter((e) => (e[2] ? true : canSeeInMenu(String(e[0]), permissions)));
  return {
    key: g.key,
    labelKey: `pos.menu.${g.key}`,
    label: g.label,
    icon: g.icon,
    defaultOpen: g.defaultOpen,
    paths: visible.map((e) => (e[2] ? e[2].to : `/${e[0]}`)),
    items: visible.map((e) => {
      const [key, icon, standalone] = e as [string, React.ReactNode, Standalone | undefined];
      if (standalone) {
        return (
          <MenuItemLink
            key={key} to={standalone.to} state={{ _scrollToTop: true }}
            primaryText={translate(standalone.labelKey)} leftIcon={icon as any} dense={props.dense}
            data-testid={standalone.testId}
          />
        );
      }
      // `icon === null` ＝ 這一項自己畫（目前只有電費單，它要帶角標）。
      return icon === null ? <BillsMenuItem key={key} dense={props.dense} /> : (
        <MenuItemLink
          key={key}
          to={`/${key}`}
          state={{ _scrollToTop: true }}
          primaryText={itemLabel(translate, key)}
          leftIcon={icon as any}
          dense={props.dense}
          // 解說影片要「指著選單項目再點」（`DEMO_STORYBOARD.md` §1.4）。
          data-testid={`menu-${key}`}
        />
      );
    }),
  };
}).filter((g) => g.items.length > 0);

/** 目前路徑屬於哪一群（找不到回 null）。 */
export function groupKeyForPath(groups: Pick<MenuGroup, 'key' | 'paths'>[], pathname: string): string | null {
  const hit = groups.find((g) => g.paths.some((p) => pathname === p || pathname.startsWith(`${p}/`)));
  return hit?.key ?? null;
}

export default getMenuGroups;
