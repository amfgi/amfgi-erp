import type { AccountNormalSide, EmployeeLedgerPurpose, FinancialStatementSection } from '@prisma/client';

import type { WorkforceEmployeeType } from '@/lib/hr/workforceProfile';

/**
 * The account types and main accounts that employee salaries and advances post to. They are kept apart from
 * CHART_TYPES and CHART_ACCOUNTS because "Cost of Goods Sold" and "Other Current Liability" are old names of two types
 * there, and that list attaches by old name.
 */
export const EMPLOYEE_CHART_TYPES = [
  { key: 'employee_asset', name: 'Other Current Asset', altName: 'Other Current Asset (Employees)', groupKey: 'asset', side: 'DEBIT', reportsOn: 'BALANCE_SHEET', sortOrder: 25 },
  { key: 'employee_liability', name: 'Other Current Liability', altName: 'Other Current Liability (Employees)', groupKey: 'liability', side: 'CREDIT', reportsOn: 'BALANCE_SHEET', sortOrder: 75 },
  { key: 'employee_cost', name: 'Cost of Goods Sold', altName: 'Cost of Goods Sold (Labour)', groupKey: 'cost_of_goods_sold', side: 'DEBIT', reportsOn: 'PROFIT_AND_LOSS', sortOrder: 125 },
  { key: 'expense', name: 'Expenses', altName: 'Expense', groupKey: 'expense', side: 'DEBIT', reportsOn: 'PROFIT_AND_LOSS', sortOrder: 130 },
] as const satisfies ReadonlyArray<{
  key: string;
  name: string;
  altName: string;
  groupKey: string;
  side: AccountNormalSide;
  reportsOn: FinancialStatementSection;
  sortOrder: number;
}>;

export type EmployeeChartTypeKey = (typeof EMPLOYEE_CHART_TYPES)[number]['key'];

/** A parent comes before its child. */
export const EMPLOYEE_CHART_ACCOUNTS = [
  { key: 'staff_cost', name: 'Staff Related Cost', altName: 'Staff Related Cost (Employees)', typeKey: 'expense', parentKey: null },
  { key: 'staff_salary', name: 'Staff Salary', altName: 'Staff Salary (Employees)', typeKey: 'expense', parentKey: 'staff_cost' },
  { key: 'labour_cost', name: 'Cost of Goods Sold', altName: 'Cost of Goods Sold (Labour)', typeKey: 'employee_cost', parentKey: null },
  { key: 'labour_salary', name: 'Labour Salary', altName: 'Labour Salary (Employees)', typeKey: 'employee_cost', parentKey: 'labour_cost' },
  { key: 'labour_overtime', name: 'Labour Wages(OT) Direct', altName: 'Labour Wages(OT) Direct (Employees)', typeKey: 'employee_cost', parentKey: null },
  { key: 'salary_payable', name: 'Salary Payable', altName: 'Salary Payable (Employees)', typeKey: 'employee_liability', parentKey: null },
  { key: 'staff_advance', name: 'Staff Advance', altName: 'Staff Advance (Employees)', typeKey: 'employee_asset', parentKey: null },
] as const satisfies ReadonlyArray<{
  key: string;
  name: string;
  altName: string;
  typeKey: EmployeeChartTypeKey;
  parentKey: string | null;
}>;

export type EmployeeChartAccountKey = (typeof EMPLOYEE_CHART_ACCOUNTS)[number]['key'];

export const EMPLOYEE_CHART_ACCOUNT_KEYS: readonly EmployeeChartAccountKey[] = EMPLOYEE_CHART_ACCOUNTS.map((row) => row.key);

export function isEmployeeChartKey(key: string | null | undefined): key is EmployeeChartAccountKey {
  return EMPLOYEE_CHART_ACCOUNT_KEYS.some((row) => row === key);
}

/** The main account that holds each kind of employee account. */
export const EMPLOYEE_PARENT_KEYS: Record<EmployeeLedgerPurpose, EmployeeChartAccountKey> = {
  OFFICE_SALARY: 'staff_salary',
  LABOUR_SALARY: 'labour_salary',
  OVERTIME: 'labour_overtime',
  PAYABLE: 'salary_payable',
  ADVANCE: 'staff_advance',
};

export type EmployeePayGroup = 'OFFICE' | 'LABOUR';

/** Office and Hybrid are office staff. Labour and Driver are labour. */
export function employeePayGroup(type: WorkforceEmployeeType): EmployeePayGroup {
  return type === 'OFFICE_STAFF' || type === 'HYBRID_STAFF' ? 'OFFICE' : 'LABOUR';
}

export function salaryPurpose(group: EmployeePayGroup): EmployeeLedgerPurpose {
  return group === 'OFFICE' ? 'OFFICE_SALARY' : 'LABOUR_SALARY';
}

/** Office staff overtime stays in their salary account. */
export function overtimePurpose(group: EmployeePayGroup): EmployeeLedgerPurpose {
  return group === 'OFFICE' ? 'OFFICE_SALARY' : 'OVERTIME';
}

export type PlanEmployee = {
  id: string;
  fullName: string;
  employeeCode: string;
  exited: boolean;
  group: EmployeePayGroup;
};

export type PlanAccount = {
  id: string;
  name: string;
  parentId: string | null;
  systemKey: string | null;
  customerId: string | null;
  supplierId: string | null;
  employeeId: string | null;
  employeePurpose: EmployeeLedgerPurpose | null;
  childCount: number;
  lineCount: number;
};

export type EmployeeLedgerAction =
  | { kind: 'create'; employeeId: string; purpose: EmployeeLedgerPurpose; parentId: string; name: string }
  | { kind: 'link'; accountId: string; employeeId: string; purpose: EmployeeLedgerPurpose }
  | { kind: 'rename'; accountId: string; name: string }
  | { kind: 'remove'; accountId: string };

function nameKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * What to do so every employee has the accounts they need, named after them. Nobody's account is found by name once it
 * is linked. An unlinked account of the same name is taken over only when one employee has that name.
 */
export function planEmployeeLedgers(input: {
  employees: PlanEmployee[];
  accounts: PlanAccount[];
  parentIds: Record<EmployeeLedgerPurpose, string>;
  /** Accounts that are opened only when they are used, such as overtime and advance. */
  needs?: ReadonlyMap<string, readonly EmployeeLedgerPurpose[]>;
}): EmployeeLedgerAction[] {
  const actions: EmployeeLedgerAction[] = [];
  const sameNameCount = new Map<string, number>();
  for (const employee of input.employees) {
    const key = nameKey(employee.fullName);
    sameNameCount.set(key, (sameNameCount.get(key) ?? 0) + 1);
  }
  const owned = new Map<string, PlanAccount>();
  const byParentAndName = new Map<string, PlanAccount[]>();
  for (const account of input.accounts) {
    if (account.employeeId && account.employeePurpose) owned.set(`${account.employeeId}:${account.employeePurpose}`, account);
    const key = `${account.parentId}:${nameKey(account.name)}`;
    byParentAndName.set(key, [...(byParentAndName.get(key) ?? []), account]);
  }

  // Names under one main account are unique, and an account that is not an employee's keeps the name it has.
  const taken = new Set(input.accounts.filter((row) => !row.employeeId).map((row) => `${row.parentId}:${nameKey(row.name)}`));
  const claim = (parentId: string, wanted: string): string => {
    let name = wanted;
    for (let count = 2; taken.has(`${parentId}:${nameKey(name)}`); count += 1) name = `${wanted} ${count}`;
    taken.add(`${parentId}:${nameKey(name)}`);
    return name;
  };

  for (const employee of input.employees) {
    const plainName = employee.fullName.trim().replace(/\s+/g, ' ');
    const coded = `${plainName} (${employee.employeeCode.trim()})`;
    const shared = (sameNameCount.get(nameKey(plainName)) ?? 0) > 1;
    const needed = new Set<EmployeeLedgerPurpose>(input.needs?.get(employee.id) ?? []);
    if (!employee.exited) {
      needed.add(salaryPurpose(employee.group));
      needed.add('PAYABLE');
    }

    for (const purpose of Object.keys(EMPLOYEE_PARENT_KEYS) as EmployeeLedgerPurpose[]) {
      const parentId = input.parentIds[purpose];
      const account = owned.get(`${employee.id}:${purpose}`);
      const others = (byParentAndName.get(`${parentId}:${nameKey(plainName)}`) ?? [])
        .filter((row) => row.id !== account?.id && !row.employeeId);
      if (account) {
        const otherGroup = salaryPurpose(employee.group === 'OFFICE' ? 'LABOUR' : 'OFFICE');
        if (purpose === otherGroup && !needed.has(purpose) && account.lineCount === 0 && account.childCount === 0) {
          actions.push({ kind: 'remove', accountId: account.id });
          continue;
        }
        const name = claim(parentId, shared || others.length > 0 ? coded : plainName);
        if (account.name !== name) actions.push({ kind: 'rename', accountId: account.id, name });
        continue;
      }
      if (!needed.has(purpose)) continue;
      const free = others.find((row) => row.childCount === 0 && !row.systemKey && !row.customerId && !row.supplierId);
      if (free && !shared && others.length === 1) {
        actions.push({ kind: 'link', accountId: free.id, employeeId: employee.id, purpose });
        if (free.name !== plainName) actions.push({ kind: 'rename', accountId: free.id, name: plainName });
        continue;
      }
      actions.push({
        kind: 'create',
        employeeId: employee.id,
        purpose,
        parentId,
        name: claim(parentId, shared || others.length > 0 ? coded : plainName),
      });
    }
  }
  return actions;
}
