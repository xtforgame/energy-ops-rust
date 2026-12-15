import { describe, expect, it } from 'vitest';
import { getMenuGroups, groupKeyForPath, HIDDEN_RESOURCES } from './getMenuItems';

/** 卡 20261216-0630：左側導覽 4 群。 */
const t = (k: string) => k;
const testIds = (g: ReturnType<typeof getMenuGroups>[number]) => g.items.map((el: any) => el.props['data-testid'] ?? (el.type?.name === 'BillsMenuItem' || String(el.key) === 'energyBillConsole' ? 'menu-energyBillConsole' : null));

describe('左側導覽 4 群', () => {
  const groups = getMenuGroups({ dense: false }, t as any, undefined);

  it('依序是 日常作業、案場與主檔、報表與追蹤、系統與設定；前兩群預設展開、後兩群收合', () => {
    expect(groups.map((g) => g.label)).toEqual(['日常作業', '案場與主檔', '報表與追蹤', '系統與設定']);
    expect(groups.map((g) => g.defaultOpen)).toEqual([true, true, false, false]);
  });

  it('每群放的項目與使用者指定一致', () => {
    expect(testIds(groups[0])).toEqual(['menu-energyMyWorkConsole', 'menu-energyIngestConsole', 'menu-energyBillConsole', 'menu-energyEfTasksConsole']);
    expect(testIds(groups[1])).toEqual(['menu-energyOnboardingConsole', 'menu-energyStationConsole', 'menu-energyLandownerConsole', 'menu-energyContractConsole']);
    expect(testIds(groups[2])).toEqual(['menu-energyExecutionConsole', 'menu-energyReportsConsole', 'menu-energyArchiveConsole', 'menu-energyCalendarConsole', 'menu-energyDashboardConsole']);
    const sys = testIds(groups[3]);
    for (const k of ['organizationMembers', 'organizationInvitations', 'projects', 'projectMembers', 'departments', 'organizationSettings',
      'rbacRoles', 'rbacPermissions', 'rbacGrants', 'energyReminderConsole', 'energyNotificationConsole', 'my-invitations', 'profile']) {
      expect(sys).toContain(`menu-${k}`);
    }
  });

  it('沒有任何既有入口遺失（只有原本就隱藏的設定與稽核兩項不在選單）', () => {
    const all = groups.flatMap(testIds);
    expect(new Set(all).size).toBe(all.length);
    expect(all).toHaveLength(4 + 4 + 5 + 15);
    expect(HIDDEN_RESOURCES).toEqual(['energyWorkflowConsole', 'energyAuditConsole']);
  });

  it('一般成員：權限閘照舊（看不到組織、權限），我的邀請與個人資料一定看得到', () => {
    const member = getMenuGroups({ dense: false }, t as any, ['energy:flow:view']);
    const all = member.flatMap(testIds);
    expect(all).toContain('menu-my-invitations');
    expect(all).toContain('menu-profile');
    expect(all).not.toContain('menu-organizationMembers');
    expect(all).not.toContain('menu-rbacRoles');
  });

  it('目前頁所在群：用路徑找得到（含詳情子路徑）', () => {
    expect(groupKeyForPath(groups, '/energyStationConsole/12/show')).toBe('masters');
    expect(groupKeyForPath(groups, '/energyCalendarConsole')).toBe('reports');
    expect(groupKeyForPath(groups, '/profile')).toBe('system');
    expect(groupKeyForPath(groups, '/nothing')).toBeNull();
  });
});
