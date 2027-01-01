import { Prisma, type PrismaClient } from '@prisma/client';
import { randomUUID } from 'crypto';
import { convertUnconvertedNonStock, hasUnconvertedNonStock } from '@/lib/accounting/nonStockLedger';
import { employeeLedgersReady, syncEmployeeLedgers } from '@/lib/accounting/employeeLedgers';
import { AccountingError } from '@/lib/accounting/service';
import { applyPostingAccountFold, postingParentsHaveDescendants } from '@/lib/accounting/foldPostingAccounts';
import {
  CHART_DEFAULTS_VERSION,
  planChartBackfill,
  planChartSeed,
  POSTING_TYPE_KEYS,
  PROTECTED_ACCOUNT_KEYS,
  type ChartBackfillAction,
  type ChartGroupKey,
  type ChartTypeKey,
  type SeedAction,
} from '@/lib/accounting/rules';

type Db = PrismaClient | Prisma.TransactionClient;

function isRootClient(db: Db): db is PrismaClient {
  return typeof (db as PrismaClient).$transaction === 'function';
}

function isUniqueConflict(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

async function versionOf(db: Db, companyId: string): Promise<number> {
  const company = await db.company.findUnique({
    where: { id: companyId },
    select: { accountingDefaultsVersion: true },
  });
  return company?.accountingDefaultsVersion ?? 0;
}

async function protectedChartReady(db: Db, companyId: string): Promise<boolean> {
  const [types, accounts] = await Promise.all([
    db.ledgerAccountType.findMany({
      where: { companyId, systemKey: { in: [...POSTING_TYPE_KEYS] } },
      select: { systemKey: true },
    }),
    db.ledgerAccount.findMany({
      where: { companyId, systemKey: { in: [...PROTECTED_ACCOUNT_KEYS] } },
      select: { systemKey: true },
    }),
  ]);
  const typeKeys = new Set(types.map((row) => row.systemKey));
  const accountKeys = new Set(accounts.map((row) => row.systemKey));
  return POSTING_TYPE_KEYS.every((key) => typeKeys.has(key))
    && PROTECTED_ACCOUNT_KEYS.every((key) => accountKeys.has(key));
}

async function applySeed(db: Prisma.TransactionClient, companyId: string, actions: SeedAction[]): Promise<void> {
  const groupIds = new Map<ChartGroupKey, string>();
  const typeIds = new Map<ChartTypeKey, string>();
  const [groups, types] = await Promise.all([
    db.ledgerStatementGroup.findMany({ where: { companyId }, select: { id: true, systemKey: true } }),
    db.ledgerAccountType.findMany({ where: { companyId }, select: { id: true, systemKey: true } }),
  ]);
  for (const row of groups) {
    if (row.systemKey) groupIds.set(row.systemKey as ChartGroupKey, row.id);
  }
  for (const row of types) {
    if (row.systemKey) typeIds.set(row.systemKey as ChartTypeKey, row.id);
  }

  for (const action of actions) {
    try {
      if (action.kind === 'attach-group') {
        await db.ledgerStatementGroup.update({
          where: { id: action.id },
          data: { systemKey: action.systemKey },
        });
        groupIds.set(action.systemKey, action.id);
      } else if (action.kind === 'insert-group') {
        const id = randomUUID();
        await db.ledgerStatementGroup.create({
          data: {
            id,
            companyId,
            name: action.name,
            normalSide: action.normalSide,
            reportsOn: action.reportsOn,
            sortOrder: action.sortOrder,
            systemKey: action.systemKey,
          },
        });
        groupIds.set(action.systemKey, id);
      } else if (action.kind === 'attach-type') {
        await db.ledgerAccountType.update({
          where: { id: action.id },
          data: { systemKey: action.systemKey },
        });
        typeIds.set(action.systemKey, action.id);
      } else if (action.kind === 'insert-type') {
        const statementGroupId = groupIds.get(action.groupKey);
        if (!statementGroupId) continue;
        const id = randomUUID();
        await db.ledgerAccountType.create({
          data: {
            id,
            companyId,
            statementGroupId,
            name: action.name,
            increaseSide: action.increaseSide,
            sortOrder: action.sortOrder,
            isActive: true,
            systemKey: action.systemKey,
          },
        });
        typeIds.set(action.systemKey, id);
      } else if (action.kind === 'attach-account') {
        await db.ledgerAccount.update({
          where: { id: action.id },
          data: { systemKey: action.systemKey },
        });
      } else if (action.kind === 'insert-account') {
        const accountTypeId = typeIds.get(action.typeKey);
        if (!accountTypeId) continue;
        await db.ledgerAccount.create({
          data: {
            id: randomUUID(),
            companyId,
            accountTypeId,
            name: action.name,
            isActive: true,
            systemKey: action.systemKey,
          },
        });
      } else if (action.kind === 'insert-petty-cash') {
        const accountTypeId = typeIds.get(action.typeKey);
        const parent = await db.ledgerAccount.findFirst({
          where: { companyId, systemKey: action.parentKey },
          select: { id: true, accountTypeId: true },
        });
        if (!accountTypeId || parent?.accountTypeId !== accountTypeId) continue;
        await db.ledgerAccount.create({
          data: {
            id: randomUUID(),
            companyId,
            accountTypeId,
            parentId: parent.id,
            name: action.name,
            isActive: true,
            isPettyCash: true,
            systemKey: action.systemKey,
          },
        });
      }
    } catch (error) {
      if (!isUniqueConflict(error)) throw error;
      await rememberKey(db, companyId, action, groupIds, typeIds);
    }
  }
}

async function rememberKey(
  db: Prisma.TransactionClient,
  companyId: string,
  action: SeedAction,
  groupIds: Map<ChartGroupKey, string>,
  typeIds: Map<ChartTypeKey, string>,
): Promise<void> {
  if (action.kind === 'attach-group' || action.kind === 'insert-group') {
    const row = await db.ledgerStatementGroup.findFirst({
      where: { companyId, systemKey: action.systemKey },
      select: { id: true },
    });
    if (row) groupIds.set(action.systemKey, row.id);
  } else if (action.kind === 'attach-type' || action.kind === 'insert-type') {
    const row = await db.ledgerAccountType.findFirst({
      where: { companyId, systemKey: action.systemKey },
      select: { id: true },
    });
    if (row) typeIds.set(action.systemKey, row.id);
  }
}

async function applyBackfill(db: Prisma.TransactionClient, companyId: string): Promise<void> {
  const [groups, types, accounts] = await Promise.all([
    db.ledgerStatementGroup.findMany({ where: { companyId }, select: { id: true, name: true, systemKey: true } }),
    db.ledgerAccountType.findMany({ where: { companyId }, select: { id: true, name: true, systemKey: true, statementGroupId: true } }),
    db.ledgerAccount.findMany({
      where: { companyId },
      select: { id: true, name: true, systemKey: true, accountTypeId: true },
    }),
  ]);
  const actions = planChartBackfill({ groups, types, accounts });
  for (const action of actions) {
    try {
      await applyBackfillAction(db, action);
    } catch (error) {
      if (!isUniqueConflict(error)) throw error;
    }
  }
}

async function applyBackfillAction(db: Prisma.TransactionClient, action: ChartBackfillAction): Promise<void> {
  if (action.kind === 'rename-group') {
    await db.ledgerStatementGroup.update({ where: { id: action.id }, data: { name: action.name } });
  } else if (action.kind === 'rename-type') {
    await db.ledgerAccountType.update({ where: { id: action.id }, data: { name: action.name } });
  } else if (action.kind === 'rename-account') {
    await db.ledgerAccount.update({ where: { id: action.id }, data: { name: action.name } });
  } else {
    await db.ledgerAccount.update({ where: { id: action.id }, data: { accountTypeId: action.accountTypeId } });
  }
}

async function seedAccountingChart(db: Prisma.TransactionClient, companyId: string): Promise<void> {
  const version = await versionOf(db, companyId);
  if (version >= CHART_DEFAULTS_VERSION && await protectedChartReady(db, companyId)) return;
  await db.$queryRaw`SELECT id FROM "Company" WHERE id = ${companyId} FOR UPDATE`;
  const lockedVersion = await versionOf(db, companyId);
  if (lockedVersion >= CHART_DEFAULTS_VERSION && await protectedChartReady(db, companyId)) return;

  const [groups, types, accounts] = await Promise.all([
    db.ledgerStatementGroup.findMany({
      where: { companyId },
      select: { id: true, name: true, systemKey: true },
    }),
    db.ledgerAccountType.findMany({
      where: { companyId },
      select: { id: true, name: true, systemKey: true, statementGroupId: true },
    }),
    db.ledgerAccount.findMany({
      where: { companyId },
      select: {
        id: true,
        name: true,
        systemKey: true,
        parentId: true,
        accountTypeId: true,
        customerId: true,
        supplierId: true,
        isActive: true,
      },
    }),
  ]);
  const actions = planChartSeed({
    groups,
    types,
    accounts,
    scope: lockedVersion >= CHART_DEFAULTS_VERSION ? 'protected' : 'all',
  });
  await applySeed(db, companyId, actions);
  if (lockedVersion < CHART_DEFAULTS_VERSION) {
    await applyBackfill(db, companyId);
    await db.company.update({
      where: { id: companyId },
      data: { accountingDefaultsVersion: CHART_DEFAULTS_VERSION },
    });
  }
}

async function postingChartReady(db: Db, companyId: string): Promise<boolean> {
  const version = await versionOf(db, companyId);
  if (version < CHART_DEFAULTS_VERSION) return false;
  if (!await protectedChartReady(db, companyId)) return false;
  if (await hasUnconvertedNonStock(db, companyId)) return false;
  if (!await employeeLedgersReady(db, companyId)) return false;
  return !(await postingParentsHaveDescendants(db, companyId));
}

async function preparePostingChart(db: Prisma.TransactionClient, companyId: string): Promise<void> {
  await db.$queryRaw`SELECT id FROM "Company" WHERE id = ${companyId} FOR UPDATE`;
  await seedAccountingChart(db, companyId);
  if (await postingParentsHaveDescendants(db, companyId)) {
    await applyPostingAccountFold(db, companyId);
    if (await postingParentsHaveDescendants(db, companyId)) {
      throw new AccountingError('Sales of Product Income or Cost of sales still has a subaccount. Move it before posting.');
    }
  }
  await convertUnconvertedNonStock(db, companyId);
  if (!await employeeLedgersReady(db, companyId)) await syncEmployeeLedgers(db, companyId);
}

/**
 * Fills the default chart, folds material subaccounts into the two shared posting accounts, and leaves every
 * Non-Stock material with one expense account. Employees without salary accounts get them.
 */
export async function ensureAccountingDefaults(db: Db, companyId: string): Promise<void> {
  if (await postingChartReady(db, companyId)) return;
  if (isRootClient(db)) {
    await db.$transaction((tx) => preparePostingChart(tx, companyId), { timeout: 60_000 });
    return;
  }
  await preparePostingChart(db, companyId);
}
