import { Prisma, type PrismaClient } from '@prisma/client';
import { randomUUID } from 'crypto';
import {
  planChartSeed,
  POSTING_TYPE_KEYS,
  PROTECTED_ACCOUNT_KEYS,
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

async function seedAccountingChart(db: Prisma.TransactionClient, companyId: string): Promise<void> {
  const version = await versionOf(db, companyId);
  if (version >= 1 && await protectedChartReady(db, companyId)) return;
  await db.$queryRaw`SELECT id FROM "Company" WHERE id = ${companyId} FOR UPDATE`;
  const lockedVersion = await versionOf(db, companyId);
  if (lockedVersion >= 1 && await protectedChartReady(db, companyId)) return;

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
    scope: lockedVersion >= 1 ? 'protected' : 'all',
  });
  await applySeed(db, companyId, actions);
  if (lockedVersion < 1) {
    await db.company.update({
      where: { id: companyId },
      data: { accountingDefaultsVersion: 1 },
    });
  }
}

/** Fills the default chart once. Later calls only restore protected keys and never rewrite existing rows. */
export async function ensureAccountingDefaults(db: Db, companyId: string): Promise<void> {
  const version = await versionOf(db, companyId);
  if (version >= 1 && await protectedChartReady(db, companyId)) return;
  if (isRootClient(db)) {
    await db.$transaction((tx) => seedAccountingChart(tx, companyId));
    return;
  }
  await seedAccountingChart(db, companyId);
}
