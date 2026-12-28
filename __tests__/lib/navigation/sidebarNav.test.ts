import {
  collectSidebarHrefs,
  filterSidebarNavEntries,
  isSidebarChildGroup,
  isSidebarGroupActive,
  isSidebarPathActive,
  SIDEBAR_NAV_ENTRIES,
  type SidebarNavChild,
  type SidebarNavGroup,
} from '@/lib/navigation/sidebarNav';

const visibility = {
  isSuperAdmin: false,
  linkedEmployeeId: null,
};

function visibleGroup(id: string, permissions: string[]) {
  const entries = filterSidebarNavEntries(SIDEBAR_NAV_ENTRIES, { ...visibility, permissions });
  const group = entries.find((entry) => entry.type === 'group' && entry.id === id);
  return group?.type === 'group' ? group : null;
}

function childGroup(group: SidebarNavGroup | null, id: string) {
  return group?.children.filter(isSidebarChildGroup).find((child) => child.id === id) ?? null;
}

function labels(group: { children: SidebarNavChild[] } | null) {
  return group?.children.map((child) => child.label) ?? [];
}

describe('sidebar menu', () => {
  const hrefs = collectSidebarHrefs(SIDEBAR_NAV_ENTRIES);

  it('lists the main menus in order', () => {
    expect(SIDEBAR_NAV_ENTRIES.map((entry) => entry.label)).toEqual([
      'Dashboard',
      'Stock',
      'Operations',
      'Purchase',
      'Sales',
      'Human Resources',
      'Reports',
      'Finance & Accounts',
      'Settings',
      'Documentation',
    ]);
  });

  it('links each page once', () => {
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });

  it('highlights Employees on history and profile pages', () => {
    expect(isSidebarPathActive('/hr/employees/history', '/hr/employees', hrefs)).toBe(true);
    expect(isSidebarPathActive('/hr/employees/new', '/hr/employees', hrefs)).toBe(true);
    expect(isSidebarPathActive('/hr/employees/emp-1', '/hr/employees', hrefs)).toBe(true);
  });

  it('opens only the menu a moved page belongs to', () => {
    const active = (path: string) =>
      SIDEBAR_NAV_ENTRIES.filter((entry) => entry.type === 'group' && isSidebarGroupActive(path, entry, hrefs)).map(
        (entry) => entry.label,
      );
    expect(active('/stock')).toEqual(['Stock']);
    expect(active('/stock/stock-batches')).toEqual(['Stock']);
    expect(active('/stock/dispatch/entry')).toEqual(['Operations']);
    expect(active('/stock/goods-receipt/receive')).toEqual(['Purchase']);
    expect(active('/customers/cust-1')).toEqual(['Sales']);
    expect(active('/customers/jobs/job-1')).toEqual(['Operations']);
    expect(active('/hr/settings/leave-types')).toEqual(['Settings']);
    expect(active('/settings/accounts')).toEqual(['Settings']);
    expect(isSidebarPathActive('/customers/jobs', '/customers', hrefs)).toBe(false);
    expect(isSidebarPathActive('/stock/dispatch', '/stock', hrefs)).toBe(false);
  });

  it('shows only the items a permission can open', () => {
    expect(labels(visibleGroup('hr', ['hr.leave.view']))).toEqual(['Leave Management']);
    expect(labels(visibleGroup('hr', ['hr.employee.view']))).toEqual(['Employees']);
    expect(labels(visibleGroup('operations', ['stock.production_log.view']))).toEqual([
      'Job Tracking',
      'Production Tracker',
    ]);
  });

  it('shows Settings with only the sections a permission can open', () => {
    const employeeView = visibleGroup('settings', ['hr.employee.view']);
    expect(labels(employeeView)).toEqual(['Human Resources']);
    expect(labels(childGroup(employeeView, 'settings-hr'))).toEqual(['Employment Setup']);
    expect(labels(childGroup(visibleGroup('settings', ['hr.payroll.settings']), 'settings-hr'))).toEqual([
      'Leave Types',
      'Salary Structure',
      'Salary Components',
    ]);
    expect(labels(childGroup(visibleGroup('settings', ['user.view']), 'settings-administration'))).toEqual(['Users']);
  });

  it('hides a menu when none of its items are visible', () => {
    expect(visibleGroup('hr', ['hr.leave.approve'])).toBeNull();
    expect(visibleGroup('settings', ['hr.leave.approve'])).toBeNull();
  });
});
