import { randomUUID } from 'crypto';
import type { EmployeeLedgerPurpose, Prisma, PrismaClient } from '@prisma/client';

import {
  EMPLOYEE_CHART_ACCOUNT_KEYS,
  EMPLOYEE_CHART_ACCOUNTS,
  EMPLOYEE_CHART_TYPES,
  EMPLOYEE_PARENT_KEYS,
  employeePayGroup,
  planEmployeeLedgers,
  type EmployeeChartAccountKey,
  type EmployeeChartTypeKey,
} from '@/lib/accounting/employeeChart';
import { AccountingError } from '@/lib/accounting/service';
import { parseWorkforceProfile } from '@/lib/hr/workforceProfile';

type Tx = Prisma.TransactionClient;
type Db = PrismaClient | Tx;

type TypeSpec = (typeof EMPLOYEE_CHART_TYPES)[number];

async function requireGroup(tx: Tx, companyId: string, spec: TypeSpec): Promise<string> {
  const rows = await tx.ledgerStatementGroup.findMany({
    where: { companyId, normalSide: spec.side, reportsOn: spec.reportsOn },
    orderBy: { sortOrder: 'asc' },
    select: { id: true, systemKey: true },
  });
  const group = rows.find((row) => row.systemKey === spec.groupKey) ?? rows[0];
  if (!group) throw new AccountingError(`The chart has no statement group for ${spec.name}.`);
  return group.id;
}

/** The type with this key, or an account type of the same name that works the same way, or a new one. */
async function resolveType(tx: Tx, companyId: string, key: EmployeeChartTypeKey): Promise<string> {
  const spec: TypeSpec | undefined = EMPLOYEE_CHART_TYPES.find((row) => row.key === key);
  if (!spec) throw new AccountingError('Unknown account type.');
  const keyed = await tx.ledgerAccountType.findFirst({ where: { companyId, systemKey: key }, select: { id: true } });
  if (keyed) return keyed.id;
  const sameName = await tx.ledgerAccountType.findFirst({
    where: { companyId, name: { equals: spec.name, mode: 'insensitive' } },
    select: { id: true, systemKey: true, increaseSide: true, statementGroup: { select: { normalSide: true, reportsOn: true } } },
  });
  const fits = sameName
    && sameName.increaseSide === spec.side
    && sameName.statementGroup.normalSide === spec.side
    && sameName.statementGroup.reportsOn === spec.reportsOn;
  if (sameName && fits) {
    await tx.ledgerAccountType.update({
      where: { id: sameName.id },
      data: { isActive: true, ...(sameName.systemKey ? {} : { systemKey: key }) },
    });
    return sameName.id;
  }
  const created = await tx.ledgerAccountType.create({
    data: {
      id: randomUUID(),
      companyId,
      statementGroupId: await requireGroup(tx, companyId, spec),
      name: sameName ? spec.altName : spec.name,
      increaseSide: spec.side,
      sortOrder: spec.sortOrder,
      isActive: true,
      systemKey: key,
    },
    select: { id: true },
  });
  return created.id;
}

async function employeeParentIds(db: Db, companyId: string): Promise<Map<EmployeeChartAccountKey, string>> {
  const rows = await db.ledgerAccount.findMany({
    where: { companyId, systemKey: { in: [...EMPLOYEE_CHART_ACCOUNT_KEYS] } },
    select: { id: true, systemKey: true },
  });
  return new Map(rows.map((row) => [row.systemKey as EmployeeChartAccountKey, row.id]));
}

/** Adds the salary and advance main accounts a company does not have yet. An account of the same name is used as it is. */
async function ensureEmployeeChart(tx: Tx, companyId: string): Promise<Map<EmployeeChartAccountKey, string>> {
  const ids = await employeeParentIds(tx, companyId);
  for (const spec of EMPLOYEE_CHART_ACCOUNTS) {
    if (ids.has(spec.key)) continue;
    const type = EMPLOYEE_CHART_TYPES.find((row) => row.key === spec.typeKey);
    const parentId = spec.parentKey ? ids.get(spec.parentKey) ?? null : null;
    const sameName = await tx.ledgerAccount.findFirst({
      where: { companyId, parentId, name: { equals: spec.name, mode: 'insensitive' } },
      select: {
        id: true,
        systemKey: true,
        customerId: true,
        supplierId: true,
        employeeId: true,
        accountType: { select: { increaseSide: true, statementGroup: { select: { normalSide: true, reportsOn: true } } } },
      },
    });
    const fits = sameName
      && !sameName.systemKey
      && !sameName.customerId
      && !sameName.supplierId
      && !sameName.employeeId
      && sameName.accountType.increaseSide === type?.side
      && sameName.accountType.statementGroup.normalSide === type?.side
      && sameName.accountType.statementGroup.reportsOn === type?.reportsOn;
    if (sameName && fits) {
      await tx.ledgerAccount.update({ where: { id: sameName.id }, data: { systemKey: spec.key, isActive: true } });
      ids.set(spec.key, sameName.id);
      continue;
    }
    const parent = parentId
      ? await tx.ledgerAccount.findUniqueOrThrow({ where: { id: parentId }, select: { accountTypeId: true } })
      : null;
    const created = await tx.ledgerAccount.create({
      data: {
        id: randomUUID(),
        companyId,
        accountTypeId: parent?.accountTypeId ?? await resolveType(tx, companyId, spec.typeKey),
        parentId,
        name: sameName ? spec.altName : spec.name,
        isActive: true,
        systemKey: spec.key,
      },
      select: { id: true },
    });
    ids.set(spec.key, created.id);
  }
  return ids;
}

/** True when the main accounts exist and every current employee has their accounts. */
export async function employeeLedgersReady(db: Db, companyId: string): Promise<boolean> {
  const [parents, waiting] = await Promise.all([
    employeeParentIds(db, companyId),
    db.employee.findFirst({
      where: { companyId, status: { not: 'EXITED' }, ledgerAccounts: { none: { employeePurpose: 'PAYABLE' } } },
      select: { id: true },
    }),
  ]);
  return parents.size === EMPLOYEE_CHART_ACCOUNT_KEYS.length && !waiting;
}

export type EmployeeLedgerIds = ReadonlyMap<string, string>;

export function employeeLedgerId(ids: EmployeeLedgerIds, employeeId: string, purpose: EmployeeLedgerPurpose): string {
  const id = ids.get(`${employeeId}:${purpose}`);
  if (!id) throw new AccountingError('An employee account is missing on the chart. Try again.');
  return id;
}

/**
 * Gives every employee their accounts, and keeps the account names the same as the employee names. Overtime and advance
 * accounts open only for the employees in `needs`. Returns every employee account by `employeeId:purpose`.
 */
export async function syncEmployeeLedgers(
  tx: Tx,
  companyId: string,
  needs?: ReadonlyMap<string, readonly EmployeeLedgerPurpose[]>,
): Promise<EmployeeLedgerIds> {
  await tx.$queryRaw`SELECT id FROM "Company" WHERE id = ${companyId} FOR UPDATE`;
  const parents = await ensureEmployeeChart(tx, companyId);
  const parentIds = Object.fromEntries(
    Object.entries(EMPLOYEE_PARENT_KEYS).map(([purpose, key]) => [purpose, parents.get(key) ?? '']),
  ) as Record<EmployeeLedgerPurpose, string>;
  const [employees, accounts, parentRows] = await Promise.all([
    tx.employee.findMany({
      where: { companyId },
      select: { id: true, fullName: true, employeeCode: true, status: true, profileExtension: true },
      orderBy: { employeeCode: 'asc' },
    }),
    tx.ledgerAccount.findMany({
      where: { companyId, OR: [{ parentId: { in: Object.values(parentIds) } }, { employeeId: { not: null } }] },
      select: {
        id: true,
        name: true,
        parentId: true,
        systemKey: true,
        customerId: true,
        supplierId: true,
        employeeId: true,
        employeePurpose: true,
        _count: { select: { children: true, journalLines: true } },
      },
    }),
    tx.ledgerAccount.findMany({
      where: { id: { in: Object.values(parentIds) } },
      select: { id: true, accountTypeId: true },
    }),
  ]);
  const typeOfParent = new Map(parentRows.map((row) => [row.id, row.accountTypeId]));
  const ids = new Map<string, string>();
  for (const account of accounts) {
    if (account.employeeId && account.employeePurpose) ids.set(`${account.employeeId}:${account.employeePurpose}`, account.id);
  }
  const actions = planEmployeeLedgers({
    employees: employees.map((row) => ({
      id: row.id,
      fullName: row.fullName,
      employeeCode: row.employeeCode,
      exited: row.status === 'EXITED',
      group: employeePayGroup(parseWorkforceProfile(row.profileExtension).employeeType),
    })),
    accounts: accounts.map((row) => ({ ...row, childCount: row._count.children, lineCount: row._count.journalLines })),
    parentIds,
    needs,
  });

  for (const action of actions) {
    if (action.kind !== 'remove') continue;
    await tx.ledgerAccount.delete({ where: { id: action.accountId } });
    for (const [key, id] of ids) if (id === action.accountId) ids.delete(key);
  }

  // A name can move from one employee to another in one go, such as after an Excel import, so an account whose name is
  // wanted by another one lets go of it first.
  const wanted = new Set(actions.flatMap((action) => (action.kind === 'rename' ? [action.name] : [])));
  const renamed = new Set(actions.flatMap((action) => (action.kind === 'rename' ? [action.accountId] : [])));
  for (const account of accounts) {
    if (!renamed.has(account.id) || !wanted.has(account.name)) continue;
    await tx.ledgerAccount.update({ where: { id: account.id }, data: { name: account.id } });
  }

  const creates: Prisma.LedgerAccountCreateManyInput[] = [];
  for (const action of actions) {
    if (action.kind === 'create') {
      const id = randomUUID();
      creates.push({
        id,
        companyId,
        accountTypeId: typeOfParent.get(action.parentId) ?? '',
        parentId: action.parentId,
        employeeId: action.employeeId,
        employeePurpose: action.purpose,
        name: action.name,
        isActive: true,
      });
      ids.set(`${action.employeeId}:${action.purpose}`, id);
    } else if (action.kind === 'link') {
      await tx.ledgerAccount.update({
        where: { id: action.accountId },
        data: { employeeId: action.employeeId, employeePurpose: action.purpose, isActive: true },
      });
      ids.set(`${action.employeeId}:${action.purpose}`, action.accountId);
    } else if (action.kind === 'rename') {
      await tx.ledgerAccount.update({ where: { id: action.accountId }, data: { name: action.name } });
    }
  }
  if (creates.length > 0) await tx.ledgerAccount.createMany({ data: creates });
  return ids;
}
