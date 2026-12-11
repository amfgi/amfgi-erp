import { Prisma, type PrismaClient } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { ensureAccountingDefaults } from '@/lib/accounting/defaults';
import {
  materialAccountProblem,
  materialChoiceConflict,
  materialParentProblem,
  planMaterialLeaves,
  type MaterialLedgerAccountSnapshot,
  type MaterialLedgerSide,
  type MaterialLinkSnapshot,
  type MaterialParentSnapshot,
} from '@/lib/accounting/rules';
import { AccountingError } from '@/lib/accounting/service';

type Db = PrismaClient | Prisma.TransactionClient;

export function readAccountChoice(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

/** A missing, empty, or unchanged id does not replace the stored link. */
export function changedAccountChoice(choice: string | null | undefined, current: string | null): string | undefined {
  if (typeof choice !== 'string') return undefined;
  if (choice === current) return undefined;
  return choice;
}

const accountSelect = {
  id: true,
  name: true,
  companyId: true,
  parentId: true,
  isActive: true,
  systemKey: true,
  customerId: true,
  supplierId: true,
  accountTypeId: true,
  accountType: {
    select: {
      increaseSide: true,
      statementGroup: { select: { reportsOn: true, normalSide: true } },
    },
  },
  _count: { select: { children: true, journalLines: true } },
} as const;

type AccountRow = Prisma.LedgerAccountGetPayload<{ select: typeof accountSelect }>;

function isRootClient(db: Db): db is PrismaClient {
  return typeof (db as PrismaClient).$transaction === 'function';
}

function toSnapshot(row: AccountRow): MaterialLedgerAccountSnapshot {
  return {
    id: row.id,
    name: row.name,
    companyId: row.companyId,
    parentId: row.parentId,
    isActive: row.isActive,
    systemKey: row.systemKey,
    customerId: row.customerId,
    supplierId: row.supplierId,
    childCount: row._count.children,
    accountTypeId: row.accountTypeId,
    increaseSide: row.accountType.increaseSide,
    reportsOn: row.accountType.statementGroup.reportsOn,
    normalSide: row.accountType.statementGroup.normalSide,
  };
}

function toParent(row: AccountRow | undefined): MaterialParentSnapshot | null {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    companyId: row.companyId,
    isActive: row.isActive,
    accountTypeId: row.accountTypeId,
    increaseSide: row.accountType.increaseSide,
    reportsOn: row.accountType.statementGroup.reportsOn,
    normalSide: row.accountType.statementGroup.normalSide,
  };
}

async function loadRows(db: Db, companyId: string) {
  const [accounts, materials, owners] = await Promise.all([
    db.ledgerAccount.findMany({ where: { companyId }, select: accountSelect }),
    db.material.findMany({
      where: { companyId, OR: [{ incomeAccountId: null }, { cogsAccountId: null }] },
      select: { id: true, name: true, incomeAccountId: true, cogsAccountId: true },
    }),
    db.material.findMany({
      where: {
        companyId,
        OR: [{ incomeAccountId: { not: null } }, { cogsAccountId: { not: null } }],
      },
      select: { incomeAccountId: true, cogsAccountId: true },
    }),
  ]);
  const ownedAccountIds = owners.flatMap((row) => [row.incomeAccountId, row.cogsAccountId].filter((id): id is string => Boolean(id)));
  const sales = accounts.find((row) => row.systemKey === 'sales');
  const cogs = accounts.find((row) => row.systemKey === 'cost_of_goods_sold');
  return {
    accounts: accounts.map(toSnapshot),
    chain: accounts.map((row) => ({ id: row.id, parentId: row.parentId })),
    materials,
    ownedAccountIds,
    incomeParent: toParent(sales),
    costParent: toParent(cogs),
  };
}

/** Materials share Sales of Product Income and Cost of sales. This no longer inserts a ledger per material. */
export async function writeMaterialLedgerBatch(
  _db: Db,
  _companyId: string,
  _options?: { priorityMaterialIds?: string[]; limit?: number },
): Promise<number> {
  return 0;
}

/** Used after import. Each batch commits on its own. */
export async function fillMaterialLedgersUntilDone(companyId: string): Promise<void> {
  for (let round = 0; round < 10000; round += 1) {
    const wrote = await writeMaterialLedgerBatch(prisma, companyId);
    if (wrote === 0) return;
  }
}

function accountById(accounts: MaterialLedgerAccountSnapshot[], id: string | null) {
  if (!id) return null;
  return accounts.find((row) => row.id === id) ?? null;
}

function assertChoice(
  side: MaterialLedgerSide,
  accountId: string | null,
  loaded: Awaited<ReturnType<typeof loadRows>>,
) {
  if (!accountId) return;
  const parent = side === 'income' ? loaded.incomeParent : loaded.costParent;
  const account = accountById(loaded.accounts, accountId);
  const problem = materialAccountProblem(side, account, parent, loaded.chain);
  if (problem) throw new AccountingError(problem, 422);
}

/** Fills a missing choice with Sales of Product Income or Cost of sales, then rejects a bad id. */
export async function resolveMaterialPostingAccounts(
  db: Db,
  input: { companyId: string; incomeAccountId?: string | null; cogsAccountId?: string | null },
): Promise<{ incomeAccountId: string; cogsAccountId: string }> {
  await ensureAccountingDefaults(db, input.companyId);
  const defaults = await db.ledgerAccount.findMany({
    where: { companyId: input.companyId, systemKey: { in: ['sales', 'cost_of_goods_sold'] } },
    select: { id: true, systemKey: true },
  });
  const salesId = defaults.find((row) => row.systemKey === 'sales')?.id;
  const cogsId = defaults.find((row) => row.systemKey === 'cost_of_goods_sold')?.id;
  if (!salesId || !cogsId) {
    throw new AccountingError('Sales of Product Income or Cost of sales is missing on the chart.');
  }
  const incomeAccountId = input.incomeAccountId?.trim() || salesId;
  const cogsAccountId = input.cogsAccountId?.trim() || cogsId;
  await assertMaterialLedgerChoices(db, { companyId: input.companyId, incomeAccountId, cogsAccountId });
  return { incomeAccountId, cogsAccountId };
}

/** Rejects a chosen account before a material row is inserted. Blank choices are left for later. */
export async function assertMaterialLedgerChoices(
  db: Db,
  input: { companyId: string; incomeAccountId: string | null; cogsAccountId: string | null },
) {
  if (!input.incomeAccountId && !input.cogsAccountId) return;
  await ensureAccountingDefaults(db, input.companyId);
  const loaded = await loadRows(db, input.companyId);
  const conflict = materialChoiceConflict(input.incomeAccountId, input.cogsAccountId);
  if (conflict) throw new AccountingError(conflict, 422);
  assertChoice('income', input.incomeAccountId, loaded);
  assertChoice('cost', input.cogsAccountId, loaded);
}
export async function attachMaterialLedgerChoices(
  db: Db,
  input: {
    companyId: string;
    materialId: string;
    materialName: string;
    incomeAccountId: string | null;
    cogsAccountId: string | null;
  },
): Promise<{ incomeAccountId: string | null; cogsAccountId: string | null }> {
  if (isRootClient(db)) {
    return db.$transaction((tx) => attachMaterialLedgerChoices(tx, input));
  }
  await ensureAccountingDefaults(db, input.companyId);
  const loaded = await loadRows(db, input.companyId);
  const conflict = materialChoiceConflict(input.incomeAccountId, input.cogsAccountId);
  if (conflict) throw new AccountingError(conflict, 422);
  assertChoice('income', input.incomeAccountId, loaded);
  assertChoice('cost', input.cogsAccountId, loaded);

  if (input.incomeAccountId || input.cogsAccountId) {
    await db.material.update({
      where: { id: input.materialId },
      data: {
        ...(input.incomeAccountId ? { incomeAccountId: input.incomeAccountId } : {}),
        ...(input.cogsAccountId ? { cogsAccountId: input.cogsAccountId } : {}),
      },
    });
  }

  const saved = await db.material.findFirst({
    where: { id: input.materialId, companyId: input.companyId },
    select: { incomeAccountId: true, cogsAccountId: true },
  });
  return {
    incomeAccountId: saved?.incomeAccountId ?? null,
    cogsAccountId: saved?.cogsAccountId ?? null,
  };
}

/** Stores a different account id. Does not create a leaf and does not clear a link. */
export async function saveChangedMaterialLedgerChoices(
  db: Db,
  input: {
    companyId: string;
    materialId: string;
    incomeAccountId?: string;
    cogsAccountId?: string;
  },
) {
  if (!input.incomeAccountId && !input.cogsAccountId) return;
  const loaded = await loadRows(db, input.companyId);
  const current = await db.material.findFirst({
    where: { id: input.materialId, companyId: input.companyId },
    select: { incomeAccountId: true, cogsAccountId: true },
  });
  const nextIncome = input.incomeAccountId ?? current?.incomeAccountId ?? null;
  const nextCogs = input.cogsAccountId ?? current?.cogsAccountId ?? null;
  const conflict = materialChoiceConflict(nextIncome, nextCogs);
  if (conflict) throw new AccountingError(conflict, 422);
  if (input.incomeAccountId) assertChoice('income', input.incomeAccountId, loaded);
  if (input.cogsAccountId) assertChoice('cost', input.cogsAccountId, loaded);
  await db.material.update({
    where: { id: input.materialId },
    data: {
      ...(input.incomeAccountId ? { incomeAccountId: input.incomeAccountId } : {}),
      ...(input.cogsAccountId ? { cogsAccountId: input.cogsAccountId } : {}),
    },
  });
}

export async function listMaterialLedgerChoices(companyId: string) {
  await ensureAccountingDefaults(prisma, companyId);
  const loaded = await loadRows(prisma, companyId);
  const income = choiceLabels(loaded, 'income');
  const cost = choiceLabels(loaded, 'cost');
  return { income, cost };
}

function choiceLabels(loaded: Awaited<ReturnType<typeof loadRows>>, side: MaterialLedgerSide) {
  const parent = side === 'income' ? loaded.incomeParent : loaded.costParent;
  const choices = loaded.accounts.filter((row) => materialAccountProblem(side, row, parent, loaded.chain) === null);
  const counts = new Map<string, number>();
  for (const row of choices) {
    const key = row.name.toLowerCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const byId = new Map(loaded.accounts.map((row) => [row.id, row]));
  return choices
    .map((row) => {
      const shared = (counts.get(row.name.toLowerCase()) ?? 0) > 1;
      const parentName = row.parentId ? byId.get(row.parentId)?.name : '';
      return {
        id: row.id,
        label: shared && parentName ? `${row.name} (${parentName})` : row.name,
        systemKey: row.systemKey,
      };
    })
    .sort((left, right) => left.label.localeCompare(right.label));
}

export async function materialLedgerStatus(
  db: Db,
  companyId: string,
  material: MaterialLinkSnapshot,
) {
  const loaded = await loadRows(db, companyId);
  return {
    incomeAccountName: accountById(loaded.accounts, material.incomeAccountId)?.name ?? null,
    cogsAccountName: accountById(loaded.accounts, material.cogsAccountId)?.name ?? null,
    incomeAccountProblem: openLinkProblem('income', material, loaded),
    cogsAccountProblem: openLinkProblem('cost', material, loaded),
  };
}

function openLinkProblem(
  side: MaterialLedgerSide,
  material: MaterialLinkSnapshot,
  loaded: Awaited<ReturnType<typeof loadRows>>,
): string | null {
  const parent = side === 'income' ? loaded.incomeParent : loaded.costParent;
  const accountId = side === 'income' ? material.incomeAccountId : material.cogsAccountId;
  const account = accountById(loaded.accounts, accountId);
  if (accountId) return materialAccountProblem(side, account, parent, loaded.chain);
  const parentProblem = materialParentProblem(side, parent);
  if (parentProblem) return parentProblem;
  const actions = planMaterialLeaves({
    materials: [material],
    accounts: loaded.accounts,
    incomeParent: loaded.incomeParent,
    costParent: loaded.costParent,
    ownedAccountIds: loaded.ownedAccountIds,
    priorityMaterialIds: [material.id],
    limit: 1,
  });
  if (actions.some((action) => action.materialId === material.id && action.side === side)) return null;
  return parent ? `${parent.name} already has an account named ${material.name}.` : null;
}

export async function renameMaterialLedgerLeaves(
  db: Db,
  input: {
    companyId: string;
    materialId: string;
    previousName: string;
    nextName: string;
    keepAccountIds: Array<string | null>;
  },
) {
  if (input.previousName === input.nextName) return;
  for (const accountId of input.keepAccountIds) {
    if (!accountId) continue;
    const account = await db.ledgerAccount.findFirst({
      where: { id: accountId, companyId: input.companyId },
      include: { _count: { select: { journalLines: true } } },
    });
    if (!account || account.systemKey) continue;
    if (account.name.toLowerCase() !== input.previousName.toLowerCase()) continue;
    if (account._count.journalLines > 0) continue;
    const others = await db.material.count({
      where: {
        companyId: input.companyId,
        id: { not: input.materialId },
        OR: [{ incomeAccountId: account.id }, { cogsAccountId: account.id }],
      },
    });
    if (others > 0) continue;
    const taken = await db.ledgerAccount.findFirst({
      where: {
        companyId: input.companyId,
        parentId: account.parentId,
        name: { equals: input.nextName, mode: 'insensitive' },
        NOT: { id: account.id },
      },
      select: { id: true },
    });
    if (taken) continue;
    await db.ledgerAccount.update({
      where: { id: account.id },
      data: { name: input.nextName },
    });
  }
}

/** Deletes a leaf this feature created, after the material no longer points at it. */
export async function removePrivateMaterialLeaf(
  db: Db,
  companyId: string,
  accountId: string | null,
  materialName: string,
) {
  if (!accountId) return;
  const account = await db.ledgerAccount.findFirst({
    where: { id: accountId, companyId },
    include: { _count: { select: { children: true, journalLines: true } } },
  });
  if (!account || account.systemKey) return;
  if (account._count.children > 0 || account._count.journalLines > 0) return;
  if (account.name.toLowerCase() !== materialName.toLowerCase()) return;
  const stillUsed = await db.material.count({
    where: {
      companyId,
      OR: [{ incomeAccountId: account.id }, { cogsAccountId: account.id }],
    },
  });
  if (stillUsed > 0) return;
  await db.ledgerAccount.delete({ where: { id: account.id } });
}
