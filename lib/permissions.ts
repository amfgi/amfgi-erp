// ── Permission keys ───────────────────────────────────────────────────────────
export const P = {
  // Company
  COMPANY_VIEW:   'company.view',
  COMPANY_CREATE: 'company.create',
  COMPANY_EDIT:   'company.edit',

  // Users
  USER_VIEW:   'user.view',
  USER_CREATE: 'user.create',
  USER_EDIT:   'user.edit',
  USER_DELETE: 'user.delete',

  // Roles
  ROLE_MANAGE: 'role.manage',

  // Materials
  MATERIAL_VIEW:   'material.view',
  MATERIAL_CREATE: 'material.create',
  MATERIAL_EDIT:   'material.edit',
  MATERIAL_DELETE: 'material.delete',

  // Jobs
  JOB_VIEW:   'job.view',
  JOB_CREATE: 'job.create',
  JOB_EDIT:   'job.edit',
  JOB_DELETE: 'job.delete',

  // Sales
  SALES_QUERY_VIEW: 'sales.query.view',
  SALES_QUERY_MANAGE: 'sales.query.manage',
  SALES_QUERY_NOTICE: 'sales.query.notice',
  SALES_QUOTATION_VIEW: 'sales.quotation.view',
  SALES_QUOTATION_MANAGE: 'sales.quotation.manage',
  SALES_QUOTATION_NOTICE: 'sales.quotation.notice',
  SALES_PURCHASE_ORDERS_VIEW: 'sales.purchaseOrders.view',
  SALES_PURCHASE_ORDERS_MANAGE: 'sales.purchaseOrders.manage',

  // Customers
  CUSTOMER_VIEW:   'customer.view',
  CUSTOMER_CREATE: 'customer.create',
  CUSTOMER_EDIT:   'customer.edit',
  CUSTOMER_DELETE: 'customer.delete',

  // Suppliers
  SUPPLIER_VIEW:   'supplier.view',
  SUPPLIER_CREATE: 'supplier.create',
  SUPPLIER_EDIT:   'supplier.edit',
  SUPPLIER_DELETE: 'supplier.delete',

  // Transactions
  TXN_STOCK_IN:  'transaction.stock_in',
  TXN_STOCK_OUT: 'transaction.stock_out',
  TXN_RETURN:    'transaction.return',
  TXN_TRANSFER:  'transaction.transfer',
  TXN_RECONCILE: 'transaction.reconcile',
  TXN_ADJUST:    'transaction.adjust',
  TXN_RECEIPT_CORRECTION_REQUEST: 'transaction.receipt_correction.request',
  TXN_RECEIPT_CORRECTION_APPROVE: 'transaction.receipt_correction.approve',

  // Stock modules (assign per role in Admin → Roles; not separate system roles)
  STOCK_JOB_BUDGET_VIEW: 'stock.job_budget.view',
  STOCK_JOB_BUDGET_EDIT: 'stock.job_budget.edit',
  STOCK_FORMULA_VIEW: 'stock.formula.view',
  STOCK_FORMULA_EDIT: 'stock.formula.edit',
  STOCK_PRODUCTION_LOG_VIEW: 'stock.production_log.view',
  STOCK_PRODUCTION_LOG_EDIT: 'stock.production_log.edit',
  STOCK_WAREHOUSE_TRANSFER_VIEW: 'stock.warehouse_transfer.view',
  STOCK_WAREHOUSE_TRANSFER_TRANSFER: 'stock.warehouse_transfer.transfer',
  STOCK_COUNT_SESSION_VIEW: 'stock.count_session.view',
  STOCK_COUNT_SESSION_EDIT: 'stock.count_session.edit',

  // Reports
  REPORT_VIEW: 'report.view',

  // Settings
  SETTINGS_MANAGE: 'settings.manage',
  SETTINGS_PRINT_FORMAT: 'settings.print_format',
  SETTINGS_STORAGE: 'settings.storage',
  SETTINGS_MEDIA: 'settings.media',
  SETTINGS_EMAIL: 'settings.email',
  SETTINGS_API: 'settings.api',
  SETTINGS_SERIAL: 'settings.serial_number',
  ACCOUNTING_MANAGE: 'accounting.manage',

  // HR / Workforce
  HR_EMPLOYEE_VIEW: 'hr.employee.view',
  HR_EMPLOYEE_CREATE: 'hr.employee.create',
  HR_EMPLOYEE_EDIT: 'hr.employee.edit',
  HR_EMPLOYEE_DELETE: 'hr.employee.delete',
  HR_DOCUMENT_VIEW: 'hr.document.view',
  HR_DOCUMENT_CREATE: 'hr.document.create',
  HR_DOCUMENT_EDIT: 'hr.document.edit',
  HR_DOCUMENT_DELETE: 'hr.document.delete',
  HR_DOCUMENT_TYPE_VIEW: 'hr.document_type.view',
  HR_DOCUMENT_TYPE_CREATE: 'hr.document_type.create',
  HR_DOCUMENT_TYPE_EDIT: 'hr.document_type.edit',
  HR_DOCUMENT_TYPE_DELETE: 'hr.document_type.delete',
  HR_SCHEDULE_VIEW: 'hr.schedule.view',
  HR_SCHEDULE_EDIT: 'hr.schedule.edit',
  HR_SCHEDULE_PUBLISH: 'hr.schedule.publish',
  HR_ATTENDANCE_VIEW: 'hr.attendance.view',
  HR_ATTENDANCE_EDIT: 'hr.attendance.edit',
  HR_ATTENDANCE_APPROVE: 'hr.attendance.approve',
  HR_SETTINGS_DOC_TYPES: 'hr.settings.document_types',
  HR_LEAVE_VIEW: 'hr.leave.view',
  HR_LEAVE_APPROVE: 'hr.leave.approve',
  HR_LEAVE_EDIT: 'hr.leave.edit',
  HR_LEAVE_DELETE: 'hr.leave.delete',
  HR_PAYROLL_SETTINGS: 'hr.payroll.settings',
  HR_PAYROLL_COMPENSATION: 'hr.payroll.compensation',
  HR_COMPENSATION_VIEW: 'hr.compensation.view',
  HR_COMPENSATION_CREATE: 'hr.compensation.create',
  HR_COMPENSATION_EDIT: 'hr.compensation.edit',
  HR_COMPENSATION_DELETE: 'hr.compensation.delete',
  HR_VISA_VIEW: 'hr.visa.view',
  HR_VISA_CREATE: 'hr.visa.create',
  HR_VISA_EDIT: 'hr.visa.edit',
  HR_VISA_DELETE: 'hr.visa.delete',
  HR_ACCOUNT_ACCESS_VIEW: 'hr.account_access.view',
  HR_ACCOUNT_ACCESS_CREATE: 'hr.account_access.create',
  HR_ACCOUNT_ACCESS_EDIT: 'hr.account_access.edit',
  HR_ACCOUNT_ACCESS_DELETE: 'hr.account_access.delete',

  // Employee self-service (linked User.linkedEmployeeId)
  SELF_EMPLOYEE_VIEW: 'self.employee.view',
  SELF_EMPLOYEE_DOCUMENTS: 'self.employee.documents',
  SELF_EMPLOYEE_SCHEDULE: 'self.employee.schedule',
  SELF_EMPLOYEE_ATTENDANCE: 'self.employee.attendance',
  SELF_LEAVE_REQUEST: 'self.leave.request',
} as const;

export type Permission = (typeof P)[keyof typeof P];
export const ALL_PERMISSIONS = Object.values(P) as Permission[];

/** System role slug for HR employee portal logins (`User.linkedEmployeeId`). */
export const EMPLOYEE_SELF_ROLE_SLUG = 'employee-self';

/** Slug used by custom HR roles (not a protected system role). */
export const HR_ROLE_SLUG = 'hr';

// ── Predefined role permission sets ───────────────────────────────────────────
export const ROLE_PRESETS: Record<string, Permission[]> = {
  // Notice checkboxes stay off until an admin ticks them. They are not merged onto existing roles.
  super_admin: ALL_PERMISSIONS.filter(
    (permission) => permission !== P.SALES_QUERY_NOTICE && permission !== P.SALES_QUOTATION_NOTICE,
  ),

  manager: [
    P.MATERIAL_VIEW, P.MATERIAL_CREATE, P.MATERIAL_EDIT,
    P.JOB_VIEW,      P.JOB_CREATE,      P.JOB_EDIT,
    P.CUSTOMER_VIEW, P.CUSTOMER_CREATE, P.CUSTOMER_EDIT,
    P.SUPPLIER_VIEW, P.SUPPLIER_CREATE, P.SUPPLIER_EDIT,
    P.TXN_STOCK_IN,  P.TXN_STOCK_OUT,   P.TXN_RETURN, P.TXN_TRANSFER, P.TXN_RECONCILE, P.TXN_ADJUST,
    P.TXN_RECEIPT_CORRECTION_REQUEST, P.TXN_RECEIPT_CORRECTION_APPROVE,
    P.REPORT_VIEW,
    P.USER_VIEW,
    P.SETTINGS_MANAGE,
    P.SETTINGS_PRINT_FORMAT,
    P.SETTINGS_STORAGE,
    P.SETTINGS_MEDIA,
    P.SETTINGS_EMAIL,
    P.SETTINGS_API,
    P.SETTINGS_SERIAL,
    P.ACCOUNTING_MANAGE,
    P.HR_EMPLOYEE_VIEW, P.HR_EMPLOYEE_CREATE, P.HR_EMPLOYEE_EDIT, P.HR_EMPLOYEE_DELETE,
    P.HR_DOCUMENT_VIEW, P.HR_DOCUMENT_CREATE, P.HR_DOCUMENT_EDIT, P.HR_DOCUMENT_DELETE,
    P.HR_DOCUMENT_TYPE_VIEW, P.HR_DOCUMENT_TYPE_CREATE, P.HR_DOCUMENT_TYPE_EDIT, P.HR_DOCUMENT_TYPE_DELETE,
    P.HR_SCHEDULE_VIEW, P.HR_SCHEDULE_EDIT, P.HR_SCHEDULE_PUBLISH,
    P.HR_ATTENDANCE_VIEW, P.HR_ATTENDANCE_EDIT, P.HR_ATTENDANCE_APPROVE,
    P.HR_SETTINGS_DOC_TYPES,
    P.HR_LEAVE_VIEW, P.HR_LEAVE_APPROVE, P.HR_LEAVE_EDIT, P.HR_LEAVE_DELETE,
    P.HR_PAYROLL_SETTINGS, P.HR_PAYROLL_COMPENSATION,
    P.HR_COMPENSATION_VIEW, P.HR_COMPENSATION_CREATE, P.HR_COMPENSATION_EDIT, P.HR_COMPENSATION_DELETE,
    P.HR_VISA_VIEW, P.HR_VISA_CREATE, P.HR_VISA_EDIT, P.HR_VISA_DELETE,
    P.HR_ACCOUNT_ACCESS_VIEW, P.HR_ACCOUNT_ACCESS_CREATE, P.HR_ACCOUNT_ACCESS_EDIT, P.HR_ACCOUNT_ACCESS_DELETE,
    P.STOCK_JOB_BUDGET_VIEW,
    P.STOCK_JOB_BUDGET_EDIT,
    P.STOCK_FORMULA_VIEW,
    P.STOCK_FORMULA_EDIT,
    P.STOCK_PRODUCTION_LOG_VIEW,
    P.STOCK_PRODUCTION_LOG_EDIT,
    P.STOCK_WAREHOUSE_TRANSFER_VIEW,
    P.STOCK_WAREHOUSE_TRANSFER_TRANSFER,
    P.STOCK_COUNT_SESSION_VIEW,
    P.STOCK_COUNT_SESSION_EDIT,
    P.SALES_QUERY_VIEW,
    P.SALES_QUERY_MANAGE,
    P.SALES_QUOTATION_VIEW,
    P.SALES_QUOTATION_MANAGE,
    P.SALES_PURCHASE_ORDERS_VIEW,
    P.SALES_PURCHASE_ORDERS_MANAGE,
  ],

  store_keeper: [
    P.MATERIAL_VIEW,
    P.JOB_VIEW,
    P.TXN_STOCK_IN,
    P.TXN_STOCK_OUT,
    P.TXN_RETURN,
    P.TXN_RECEIPT_CORRECTION_REQUEST,
  ],

  /** Approves goods-receipt line corrections before stock is updated. */
  receipt_correction_approver: [
    P.MATERIAL_VIEW,
    P.TXN_STOCK_IN,
    P.TXN_RECEIPT_CORRECTION_REQUEST,
    P.TXN_RECEIPT_CORRECTION_APPROVE,
    P.REPORT_VIEW,
  ],

  employee_self: [
    P.SELF_EMPLOYEE_VIEW,
    P.SELF_EMPLOYEE_DOCUMENTS,
    P.SELF_EMPLOYEE_SCHEDULE,
    P.SELF_EMPLOYEE_ATTENDANCE,
    P.SELF_LEAVE_REQUEST,
  ],

  /** HR workforce preset for custom roles (create via Admin → Roles). */
  hr: [
    P.HR_EMPLOYEE_VIEW,
    P.HR_EMPLOYEE_CREATE,
    P.HR_EMPLOYEE_EDIT,
    P.HR_EMPLOYEE_DELETE,
    P.HR_DOCUMENT_VIEW,
    P.HR_DOCUMENT_CREATE,
    P.HR_DOCUMENT_EDIT,
    P.HR_DOCUMENT_DELETE,
    P.HR_DOCUMENT_TYPE_VIEW,
    P.HR_DOCUMENT_TYPE_CREATE,
    P.HR_DOCUMENT_TYPE_EDIT,
    P.HR_DOCUMENT_TYPE_DELETE,
    P.HR_SCHEDULE_VIEW,
    P.HR_SCHEDULE_EDIT,
    P.HR_SCHEDULE_PUBLISH,
    P.HR_ATTENDANCE_VIEW,
    P.HR_ATTENDANCE_EDIT,
    P.HR_ATTENDANCE_APPROVE,
    P.HR_SETTINGS_DOC_TYPES,
    P.HR_LEAVE_VIEW,
    P.HR_LEAVE_APPROVE,
    P.HR_LEAVE_EDIT,
    P.HR_LEAVE_DELETE,
    P.HR_PAYROLL_SETTINGS,
    P.HR_PAYROLL_COMPENSATION,
    P.HR_COMPENSATION_VIEW,
    P.HR_COMPENSATION_CREATE,
    P.HR_COMPENSATION_EDIT,
    P.HR_COMPENSATION_DELETE,
    P.HR_VISA_VIEW,
    P.HR_VISA_CREATE,
    P.HR_VISA_EDIT,
    P.HR_VISA_DELETE,
    P.HR_ACCOUNT_ACCESS_VIEW,
    P.HR_ACCOUNT_ACCESS_CREATE,
    P.HR_ACCOUNT_ACCESS_EDIT,
    P.HR_ACCOUNT_ACCESS_DELETE,
  ],

  /** Sales pipeline through purchase orders. Job creation stays a separate permission. */
  salesman: [
    P.SALES_QUERY_VIEW,
    P.SALES_QUERY_MANAGE,
    P.SALES_QUOTATION_VIEW,
    P.SALES_QUOTATION_MANAGE,
    P.SALES_PURCHASE_ORDERS_VIEW,
    P.SALES_PURCHASE_ORDERS_MANAGE,
    P.CUSTOMER_VIEW,
    P.CUSTOMER_CREATE,
  ],

  accounting: [P.ACCOUNTING_MANAGE],
};

export const ROLE_PRESET_LABELS: Record<keyof typeof ROLE_PRESETS, string> = {
  super_admin: 'Admin (full access)',
  manager: 'Manager',
  store_keeper: 'Store keeper',
  receipt_correction_approver: 'Receipt correction approver',
  employee_self: 'Employee self-service',
  hr: 'HR',
  salesman: 'Salesman',
  accounting: 'Accounting',
};

// ── Permission group labels (for UI checkboxes) ───────────────────────────────
export const PERMISSION_GROUPS: Array<{
  group:   string;
  perms: Array<{ key: Permission; label: string }>;
}> = [
  {
    group: 'Stock — Materials',
    perms: [
      { key: P.MATERIAL_VIEW,   label: 'View'   },
      { key: P.MATERIAL_CREATE, label: 'Create' },
      { key: P.MATERIAL_EDIT,   label: 'Edit'   },
      { key: P.MATERIAL_DELETE, label: 'Delete' },
    ],
  },
  {
    group: 'Operations — Jobs',
    perms: [
      { key: P.JOB_VIEW,   label: 'View'   },
      { key: P.JOB_CREATE, label: 'Create' },
      { key: P.JOB_EDIT,   label: 'Edit'   },
      { key: P.JOB_DELETE, label: 'Delete' },
    ],
  },
  {
    group: 'Sales — Customers',
    perms: [
      { key: P.CUSTOMER_VIEW,   label: 'View'   },
      { key: P.CUSTOMER_CREATE, label: 'Create' },
      { key: P.CUSTOMER_EDIT,   label: 'Edit'   },
      { key: P.CUSTOMER_DELETE, label: 'Delete' },
    ],
  },
  {
    group: 'Sales',
    perms: [
      { key: P.SALES_QUERY_VIEW, label: 'Queries view' },
      { key: P.SALES_QUERY_MANAGE, label: 'Queries manage' },
      { key: P.SALES_QUOTATION_VIEW, label: 'Quotation view' },
      { key: P.SALES_QUOTATION_MANAGE, label: 'Quotation manage' },
      { key: P.SALES_PURCHASE_ORDERS_VIEW, label: 'Purchase Orders, Proforma Invoices & Invoices view' },
      { key: P.SALES_PURCHASE_ORDERS_MANAGE, label: 'Purchase Orders, Proforma Invoices & Invoices manage' },
      { key: P.SALES_QUERY_NOTICE, label: 'Query notice' },
      { key: P.SALES_QUOTATION_NOTICE, label: 'Quotation notice' },
    ],
  },
  {
    group: 'Purchase — Suppliers',
    perms: [
      { key: P.SUPPLIER_VIEW,   label: 'View'   },
      { key: P.SUPPLIER_CREATE, label: 'Create' },
      { key: P.SUPPLIER_EDIT,   label: 'Edit'   },
      { key: P.SUPPLIER_DELETE, label: 'Delete' },
    ],
  },
  {
    group: 'Transactions',
    perms: [
      { key: P.TXN_STOCK_IN,  label: 'Local Purchase Order, Goods Receipt & Factory Production' },
      { key: P.TXN_STOCK_OUT, label: 'Dispatch'         },
      { key: P.TXN_RETURN,    label: 'Return'           },
      { key: P.TXN_TRANSFER,  label: 'Inter-Company Transfer' },
      { key: P.TXN_RECONCILE, label: 'Issue Reconcile'  },
      { key: P.TXN_ADJUST,    label: 'Manual Adjustment' },
      { key: P.TXN_RECEIPT_CORRECTION_REQUEST, label: 'Request receipt line correction' },
      { key: P.TXN_RECEIPT_CORRECTION_APPROVE, label: 'Approve receipt line correction' },
    ],
  },
  {
    group: 'Operations — Job Budget',
    perms: [
      { key: P.STOCK_JOB_BUDGET_VIEW, label: 'View' },
      { key: P.STOCK_JOB_BUDGET_EDIT, label: 'Edit' },
    ],
  },
  {
    group: 'Operations — Job Budget formulas',
    perms: [
      { key: P.STOCK_FORMULA_VIEW, label: 'View' },
      { key: P.STOCK_FORMULA_EDIT, label: 'Edit' },
    ],
  },
  {
    group: 'Operations — Job Tracking & Production Tracker',
    perms: [
      { key: P.STOCK_PRODUCTION_LOG_VIEW, label: 'View' },
      { key: P.STOCK_PRODUCTION_LOG_EDIT, label: 'Edit / finalize' },
    ],
  },
  {
    group: 'Stock — Warehouse transfer',
    perms: [
      { key: P.STOCK_WAREHOUSE_TRANSFER_VIEW, label: 'View' },
      { key: P.STOCK_WAREHOUSE_TRANSFER_TRANSFER, label: 'Transfer' },
    ],
  },
  {
    group: 'Stock — Count session',
    perms: [
      { key: P.STOCK_COUNT_SESSION_VIEW, label: 'View' },
      { key: P.STOCK_COUNT_SESSION_EDIT, label: 'Edit / submit' },
    ],
  },
  {
    group: 'Reports',
    perms: [{ key: P.REPORT_VIEW, label: 'View Reports' }],
  },
  {
    group: 'Settings — Users',
    perms: [
      { key: P.USER_VIEW,   label: 'View'   },
      { key: P.USER_CREATE, label: 'Create' },
      { key: P.USER_EDIT,   label: 'Edit'   },
      { key: P.USER_DELETE, label: 'Delete' },
    ],
  },
  {
    group: 'Settings — Roles',
    perms: [{ key: P.ROLE_MANAGE, label: 'Manage Roles' }],
  },
  {
    group: 'Finance & Accounts',
    perms: [{ key: P.ACCOUNTING_MANAGE, label: 'All Finance & Accounts pages and Accounts Types' }],
  },
  {
    group: 'Settings — General',
    perms: [
      { key: P.SETTINGS_PRINT_FORMAT, label: 'Print Format' },
      { key: P.SETTINGS_STORAGE, label: 'Storage (Google Drive)' },
      { key: P.SETTINGS_MEDIA, label: 'Media' },
      { key: P.SETTINGS_EMAIL, label: 'Email' },
      { key: P.SETTINGS_API, label: 'API Center' },
      { key: P.SETTINGS_SERIAL, label: 'Serial Number' },
    ],
  },
  {
    group: 'Settings — Master data',
    perms: [{ key: P.SETTINGS_MANAGE, label: 'Master data, all Settings — General and Finance & Accounts pages (full legacy access)' }],
  },
  {
    group: 'Settings — Companies',
    perms: [
      { key: P.COMPANY_VIEW,   label: 'View'   },
      { key: P.COMPANY_CREATE, label: 'Create' },
      { key: P.COMPANY_EDIT,   label: 'Edit'   },
    ],
  },
  {
    group: 'Human Resources — Employees',
    perms: [
      { key: P.HR_EMPLOYEE_VIEW, label: 'View' },
      { key: P.HR_EMPLOYEE_CREATE, label: 'Create' },
      { key: P.HR_EMPLOYEE_EDIT, label: 'Edit' },
      { key: P.HR_EMPLOYEE_DELETE, label: 'Delete' },
    ],
  },
  {
    group: 'Human Resources — Employee documents',
    perms: [
      { key: P.HR_DOCUMENT_VIEW, label: 'View' },
      { key: P.HR_DOCUMENT_CREATE, label: 'Create' },
      { key: P.HR_DOCUMENT_EDIT, label: 'Edit' },
      { key: P.HR_DOCUMENT_DELETE, label: 'Delete' },
    ],
  },
  {
    group: 'Operations — Schedule Planning',
    perms: [
      { key: P.HR_SCHEDULE_VIEW, label: 'View' },
      { key: P.HR_SCHEDULE_EDIT, label: 'Edit' },
      { key: P.HR_SCHEDULE_PUBLISH, label: 'Publish / lock' },
    ],
  },
  {
    group: 'Human Resources — Attendance Management',
    perms: [
      { key: P.HR_ATTENDANCE_VIEW, label: 'View' },
      { key: P.HR_ATTENDANCE_EDIT, label: 'Edit' },
      { key: P.HR_ATTENDANCE_APPROVE, label: 'Approve' },
    ],
  },
  {
    group: 'Settings — Employment Setup: Document types',
    perms: [
      { key: P.HR_DOCUMENT_TYPE_VIEW, label: 'View' },
      { key: P.HR_DOCUMENT_TYPE_CREATE, label: 'Create' },
      { key: P.HR_DOCUMENT_TYPE_EDIT, label: 'Edit' },
      { key: P.HR_DOCUMENT_TYPE_DELETE, label: 'Delete' },
      { key: P.HR_SETTINGS_DOC_TYPES, label: 'Manage document types (legacy full access)' },
    ],
  },
  {
    group: 'Human Resources — Leave Management',
    perms: [
      { key: P.HR_LEAVE_VIEW, label: 'View leave requests' },
      { key: P.HR_LEAVE_APPROVE, label: 'Approve / reject leave' },
      { key: P.HR_LEAVE_EDIT, label: 'Edit leave requests' },
      { key: P.HR_LEAVE_DELETE, label: 'Delete / cancel leave' },
    ],
  },
  {
    group: 'Human Resources — Payroll & setup',
    perms: [
      { key: P.HR_PAYROLL_SETTINGS, label: 'Holidays Management, Leave Types, Salary Structure & Salary Components' },
      { key: P.HR_PAYROLL_COMPENSATION, label: 'Payroll Preview & Fine Management' },
    ],
  },
  {
    group: 'Human Resources — Compensation',
    perms: [
      { key: P.HR_COMPENSATION_VIEW, label: 'View' },
      { key: P.HR_COMPENSATION_CREATE, label: 'Create' },
      { key: P.HR_COMPENSATION_EDIT, label: 'Edit' },
      { key: P.HR_COMPENSATION_DELETE, label: 'Delete' },
    ],
  },
  {
    group: 'Human Resources — Visa & Contract',
    perms: [
      { key: P.HR_VISA_VIEW, label: 'View' },
      { key: P.HR_VISA_CREATE, label: 'Create' },
      { key: P.HR_VISA_EDIT, label: 'Edit' },
      { key: P.HR_VISA_DELETE, label: 'Delete' },
    ],
  },
  {
    group: 'Human Resources — Account access',
    perms: [
      { key: P.HR_ACCOUNT_ACCESS_VIEW, label: 'View' },
      { key: P.HR_ACCOUNT_ACCESS_CREATE, label: 'Create / link login' },
      { key: P.HR_ACCOUNT_ACCESS_EDIT, label: 'Edit portal access' },
      { key: P.HR_ACCOUNT_ACCESS_DELETE, label: 'Unlink login' },
    ],
  },
  {
    group: 'Employee self-service',
    perms: [
      { key: P.SELF_EMPLOYEE_VIEW, label: 'View own profile' },
      { key: P.SELF_EMPLOYEE_DOCUMENTS, label: 'View own documents in portal' },
      { key: P.SELF_EMPLOYEE_SCHEDULE, label: 'View own schedule' },
      { key: P.SELF_EMPLOYEE_ATTENDANCE, label: 'View own attendance' },
      { key: P.SELF_LEAVE_REQUEST, label: 'Submit leave requests' },
    ],
  },
];

// ── Runtime helpers ───────────────────────────────────────────────────────────
export function can(permissions: string[], perm: Permission): boolean {
  return permissions.includes(perm);
}

export function canAny(permissions: string[], perms: Permission[]): boolean {
  return perms.some((p) => permissions.includes(p));
}
