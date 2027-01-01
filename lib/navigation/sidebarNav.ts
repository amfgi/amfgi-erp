import { P } from '@/lib/permissions';
import type { LucideIcon } from 'lucide-react';
import {
  BarChart3,
  BookOpen,
  Briefcase,
  Calendar,
  ClipboardList,
  Landmark,
  LayoutDashboard,
  Package,
  Settings,
  ShoppingCart,
  User,
  Users,
} from 'lucide-react';

export type SidebarNavPermission = {
  perm?: string;
  anyPerms?: string[];
  allPerms?: string[];
  adminOnly?: boolean;
  linkedEmployeeOnly?: boolean;
};

export type SidebarNavLink = SidebarNavPermission & {
  type: 'link';
  href: string;
  label: string;
  icon: LucideIcon;
};

export type SidebarNavChildLink = Omit<SidebarNavLink, 'type' | 'icon'>;

/** A submenu inside a sidebar group. Only used under Settings today. */
export type SidebarNavChildGroup = SidebarNavPermission & {
  type: 'group';
  id: string;
  label: string;
  href?: string;
  children: SidebarNavChildLink[];
};

export type SidebarNavChild = SidebarNavChildLink | SidebarNavChildGroup;

export type SidebarNavGroup = SidebarNavPermission & {
  type: 'group';
  id: string;
  label: string;
  icon: LucideIcon;
  /** Hub route; also used to detect active section */
  href?: string;
  children: SidebarNavChild[];
};

export function isSidebarChildGroup(child: SidebarNavChild): child is SidebarNavChildGroup {
  return 'type' in child && child.type === 'group';
}

export type SidebarNavEntry = SidebarNavLink | SidebarNavGroup;

export const SIDEBAR_NAV_ENTRIES: SidebarNavEntry[] = [
	{
		type: 'link',
		href: '/dashboard',
		label: 'Dashboard',
		icon: LayoutDashboard,
	},
	{
		type: 'group',
		id: 'stock',
		label: 'Stock',
		icon: Package,
		href: '/stock',
		anyPerms: [
			'material.view',
			'job.view',
			'transaction.stock_in',
			'transaction.stock_out',
			'transaction.reconcile',
			'transaction.adjust',
			'transaction.transfer',
			P.STOCK_JOB_BUDGET_VIEW,
			P.STOCK_FORMULA_VIEW,
			P.STOCK_PRODUCTION_LOG_VIEW,
			P.STOCK_WAREHOUSE_TRANSFER_VIEW,
			P.STOCK_COUNT_SESSION_VIEW,
		],
		children: [
			{ href: '/stock/materials', label: 'Materials', perm: 'material.view' },
		],
	},
	{
		type: 'group',
		id: 'operations',
		label: 'Operations',
		icon: ClipboardList,
		anyPerms: [
			'job.view',
			'transaction.stock_in',
			'transaction.stock_out',
			P.STOCK_PRODUCTION_LOG_VIEW,
			P.STOCK_JOB_BUDGET_VIEW,
			'hr.schedule.view',
		],
		children: [
			{ href: '/customers/jobs', label: 'Jobs', perm: 'job.view' },
			// Hidden for now, the page still works. Uncomment to show it again.
			// { href: '/stock/daily-quantity-log', label: 'Job Tracking', perm: P.STOCK_PRODUCTION_LOG_VIEW },
			{ href: '/stock/job-budget', label: 'Job Budget', perm: P.STOCK_JOB_BUDGET_VIEW },
			{ href: '/stock/dispatch', label: 'Dispatch', perm: 'transaction.stock_out' },
			{ href: '/stock/production-tracker', label: 'Production Tracker', perm: P.STOCK_PRODUCTION_LOG_VIEW },
			{ href: '/stock/factory-production', label: 'Factory Production', perm: 'transaction.stock_in' },
			{ href: '/hr/schedule', label: 'Schedule Planning', perm: 'hr.schedule.view' },
		],
	},
	{
		type: 'group',
		id: 'purchase',
		label: 'Purchase',
		icon: ShoppingCart,
		anyPerms: [P.SUPPLIER_VIEW, P.TXN_STOCK_IN],
		children: [
			{ href: '/suppliers', label: 'Suppliers', anyPerms: [P.SUPPLIER_VIEW, P.TXN_STOCK_IN] },
			{ href: '/stock/local-purchase-orders', label: 'Local Purchase Order', perm: 'transaction.stock_in' },
			{ href: '/stock/goods-receipt', label: 'Goods Receipt', perm: 'transaction.stock_in' },
		],
	},
	{
		type: 'group',
		id: 'sales',
		label: 'Sales',
		icon: Briefcase,
		anyPerms: ['customer.view', P.SALES_QUERY_VIEW, P.SALES_QUOTATION_VIEW, P.SALES_PURCHASE_ORDERS_VIEW],
		children: [
			{ href: '/customers', label: 'Customers', perm: 'customer.view' },
			{ href: '/sales/queries', label: 'Queries', perm: P.SALES_QUERY_VIEW },
			{ href: '/sales/quotations', label: 'Quotation', perm: P.SALES_QUOTATION_VIEW },
			{ href: '/sales/purchase-orders', label: 'Purchase Orders', perm: P.SALES_PURCHASE_ORDERS_VIEW },
			{ href: '/sales/proformas', label: 'Proforma Invoices', perm: P.SALES_PURCHASE_ORDERS_VIEW },
			{ href: '/sales/invoices', label: 'Invoices', perm: P.SALES_PURCHASE_ORDERS_VIEW },
		],
	},
	{
		type: 'group',
		id: 'hr',
		label: 'Human Resources',
		icon: Users,
		anyPerms: [
			'hr.employee.view',
			'hr.attendance.view',
			'hr.payroll.compensation',
			'hr.leave.view',
			'hr.payroll.settings',
		],
		children: [
			{ href: '/hr/employees', label: 'Employees', perm: 'hr.employee.view' },
			{ href: '/hr/attendance', label: 'Attendance Management', perm: 'hr.attendance.view' },
			{ href: '/hr/payroll/fines', label: 'Fine Management', perm: 'hr.payroll.compensation' },
			{ href: '/hr/leave', label: 'Leave Management', perm: 'hr.leave.view' },
			{ href: '/hr/settings/company-holidays', label: 'Holidays Management', perm: 'hr.payroll.settings' },
		],
	},
	{
		type: 'link',
		href: '/reports',
		label: 'Reports',
		icon: BarChart3,
		perm: 'report.view',
	},
	{
		type: 'group',
		id: 'accounting',
		label: 'Finance & Accounts',
		icon: Landmark,
		anyPerms: [P.ACCOUNTING_MANAGE, P.SETTINGS_MANAGE, 'hr.payroll.compensation'],
		children: [
			{ href: '/accounting/chart', label: 'Chart of accounts', anyPerms: [P.ACCOUNTING_MANAGE, P.SETTINGS_MANAGE] },
			{ href: '/accounting/journal', label: 'Journal', anyPerms: [P.ACCOUNTING_MANAGE, P.SETTINGS_MANAGE] },
			{ href: '/accounting/trial-balance', label: 'Trial balance', anyPerms: [P.ACCOUNTING_MANAGE, P.SETTINGS_MANAGE] },
			{ href: '/accounting/pay-bill', label: 'Pay bill', anyPerms: [P.ACCOUNTING_MANAGE, P.SETTINGS_MANAGE] },
			{ href: '/accounting/cheques', label: 'Cheques', anyPerms: [P.ACCOUNTING_MANAGE, P.SETTINGS_MANAGE] },
			{ href: '/accounting/deposit', label: 'Deposit', anyPerms: [P.ACCOUNTING_MANAGE, P.SETTINGS_MANAGE] },
			{ href: '/hr/payroll/runs', label: 'Salary', perm: 'hr.payroll.compensation' },
			{ href: '/accounting/reports', label: 'Reports', anyPerms: [P.ACCOUNTING_MANAGE, P.SETTINGS_MANAGE] },
			{ href: '/accounting/vat', label: 'VAT', anyPerms: [P.ACCOUNTING_MANAGE, P.SETTINGS_MANAGE] },
		],
	},
	{
		type: 'group',
		id: 'settings',
		label: 'Settings',
		icon: Settings,
		anyPerms: [
			P.SETTINGS_PRINT_FORMAT,
			P.SETTINGS_STORAGE,
			P.SETTINGS_MEDIA,
			P.SETTINGS_EMAIL,
			P.SETTINGS_API,
			P.SETTINGS_SERIAL,
			P.SETTINGS_MANAGE,
			'hr.employee.edit',
			'hr.employee.view',
			'hr.settings.employee_types',
			'hr.settings.expertise_catalog',
			P.HR_DOCUMENT_TYPE_VIEW,
			P.HR_SETTINGS_DOC_TYPES,
			'hr.payroll.settings',
			P.ACCOUNTING_MANAGE,
			'user.view',
			'role.manage',
		],
		children: [
			{
				type: 'group',
				id: 'settings-general',
				label: 'General',
				children: [
					{
						href: '/settings/print-format',
						label: 'Print Format',
						anyPerms: [P.SETTINGS_PRINT_FORMAT, P.SETTINGS_MANAGE],
					},
					{
						href: '/settings/serial-number',
						label: 'Serial Number',
						anyPerms: [
							P.SETTINGS_SERIAL,
							P.SETTINGS_MANAGE,
							P.SETTINGS_PRINT_FORMAT,
							P.SETTINGS_STORAGE,
							P.SETTINGS_MEDIA,
							P.SETTINGS_EMAIL,
							P.SETTINGS_API,
						],
					},
					{
						href: '/settings/storage',
						label: 'Storage',
						anyPerms: [P.SETTINGS_STORAGE, P.SETTINGS_MANAGE],
					},
					{
						href: '/settings/media',
						label: 'Media',
						anyPerms: [P.SETTINGS_MEDIA, P.SETTINGS_MANAGE],
					},
					{
						href: '/settings/email',
						label: 'Email',
						anyPerms: [P.SETTINGS_EMAIL, P.SETTINGS_MANAGE],
					},
					{
						href: '/settings/api',
						label: 'API Center',
						anyPerms: [P.SETTINGS_API, P.SETTINGS_MANAGE],
					},
				],
			},
			{
				type: 'group',
				id: 'settings-hr',
				label: 'Human Resources',
				children: [
					{
						href: '/hr/employee-setup',
						label: 'Employment Setup',
						anyPerms: [
							'hr.employee.edit',
							'hr.employee.view',
							'hr.settings.employee_types',
							'hr.settings.expertise_catalog',
							P.HR_DOCUMENT_TYPE_VIEW,
							P.HR_SETTINGS_DOC_TYPES,
						],
					},
					{ href: '/hr/settings/leave-types', label: 'Leave Types', perm: 'hr.payroll.settings' },
					{ href: '/hr/settings/salary-structure', label: 'Salary Structure', perm: 'hr.payroll.settings' },
					{ href: '/hr/settings/salary-component', label: 'Salary Components', perm: 'hr.payroll.settings' },
				],
			},
			{
				type: 'group',
				id: 'settings-finance',
				label: 'Finance & Accounts',
				children: [
					{ href: '/settings/accounts', label: 'Accounts Types', anyPerms: [P.ACCOUNTING_MANAGE, P.SETTINGS_MANAGE] },
				],
			},
			{
				type: 'group',
				id: 'settings-administration',
				label: 'Administration',
				children: [
					{ href: '/admin/users', label: 'Users', perm: 'user.view' },
					{ href: '/admin/roles', label: 'Roles', perm: 'role.manage' },
					{ href: '/admin/companies', label: 'Companies', adminOnly: true },
				],
			},
		],
	},
	{
		type: 'link',
		href: '/docs',
		label: 'Documentation',
		icon: BookOpen,
	},
];

export const SIDEBAR_SELF_SERVICE_ENTRIES: SidebarNavEntry[] = [
  { type: 'link', href: '/me', label: 'My Profile', icon: User, linkedEmployeeOnly: true },
  { type: 'link', href: '/me/attendance', label: 'My Attendance', icon: Calendar, linkedEmployeeOnly: true },
  { type: 'link', href: '/me/leave', label: 'My Leave', icon: Calendar, linkedEmployeeOnly: true },
  { type: 'link', href: '/me/documents', label: 'My Documents', icon: User, linkedEmployeeOnly: true },
];

export type SidebarNavVisibility = {
  permissions: string[];
  isSuperAdmin: boolean;
  linkedEmployeeId?: string | null;
  selfServiceOnly?: boolean;
};

function canSeeItem(
  item: SidebarNavPermission,
  options: SidebarNavVisibility,
): boolean {
  if (options.selfServiceOnly && !item.linkedEmployeeOnly) return false;
  if (!options.selfServiceOnly && item.linkedEmployeeOnly && !options.linkedEmployeeId) {
    return false;
  }
  if (item.adminOnly) return options.isSuperAdmin;
  if (item.linkedEmployeeOnly) return Boolean(options.linkedEmployeeId);
  if (item.allPerms?.length) {
    return options.isSuperAdmin || item.allPerms.every((p) => options.permissions.includes(p));
  }
  if (item.anyPerms?.length) {
    return options.isSuperAdmin || item.anyPerms.some((p) => options.permissions.includes(p));
  }
  if (item.perm) return options.isSuperAdmin || options.permissions.includes(item.perm);
  return true;
}

function filterSidebarChildren(
  children: SidebarNavChild[],
  options: SidebarNavVisibility,
): SidebarNavChild[] {
  const result: SidebarNavChild[] = [];
  for (const child of children) {
    if (isSidebarChildGroup(child)) {
      const nested = child.children.filter((link) => canSeeItem(link, options));
      if (nested.length === 0) continue;
      result.push({ ...child, children: nested });
      continue;
    }
    if (canSeeItem(child, options)) result.push(child);
  }
  return result;
}

export function filterSidebarNavEntries(
  entries: SidebarNavEntry[],
  options: SidebarNavVisibility,
): SidebarNavEntry[] {
  const result: SidebarNavEntry[] = [];

  for (const entry of entries) {
    if (entry.type === 'link') {
      if (canSeeItem(entry, options)) result.push(entry);
      continue;
    }

    const children = filterSidebarChildren(entry.children, options);
    const parentVisible = canSeeItem(entry, options);
    if (children.length === 0 && !parentVisible) continue;

    result.push({ ...entry, children });
  }

  return result;
}

/** Active when path equals href or continues under href/, unless a longer sibling matches. */
export function isSidebarPathActive(
  pathname: string,
  href: string,
  siblingHrefs: string[] = [],
): boolean {
  const matches =
    pathname === href || (href !== '/' && pathname.startsWith(`${href}/`));
  if (!matches) return false;

  const longerSibling = siblingHrefs.find(
    (s) => s.length > href.length && (pathname === s || pathname.startsWith(`${s}/`)),
  );
  return !longerSibling;
}

export function sidebarChildHrefs(children: SidebarNavChild[]): string[] {
  const hrefs: string[] = [];
  for (const child of children) {
    if (isSidebarChildGroup(child)) {
      if (child.href) hrefs.push(child.href);
      for (const link of child.children) hrefs.push(link.href);
    } else {
      hrefs.push(child.href);
    }
  }
  return hrefs;
}

/** Collect every navigable href across entries (group hubs, group children, links). */
export function collectSidebarHrefs(entries: SidebarNavEntry[]): string[] {
  const hrefs: string[] = [];
  for (const entry of entries) {
    if (entry.type === 'link') {
      hrefs.push(entry.href);
    } else {
      if (entry.href) hrefs.push(entry.href);
      hrefs.push(...sidebarChildHrefs(entry.children));
    }
  }
  return hrefs;
}

export function isSidebarGroupActive(
  pathname: string,
  group: { href?: string; children: SidebarNavChild[] },
  siblingHrefs: string[] = [],
): boolean {
  // Include sibling hrefs so a group whose hub is a path prefix of another
  // section (e.g. /hr vs /hr/leave) does not steal the active state.
  const scopedSiblings = [...sidebarChildHrefs(group.children), ...siblingHrefs];
  if (group.href && isSidebarPathActive(pathname, group.href, scopedSiblings)) return true;
  return group.children.some((child) => {
    if (isSidebarChildGroup(child)) return isSidebarGroupActive(pathname, child, siblingHrefs);
    return isSidebarPathActive(pathname, child.href, scopedSiblings);
  });
}
