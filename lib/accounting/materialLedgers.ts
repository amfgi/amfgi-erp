import { Prisma, type PrismaClient } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';
import { accountPathNames } from '@/lib/accounting/accountPath';
import { ensureAccountingDefaults } from '@/lib/accounting/defaults';
import {
  materialAccountProblem,
  materialChoiceConflict,
  materialInventoryAccountProblem,
  materialParentProblem,
  planMaterialLeaves,
  type MaterialLedgerAccountSnapshot,
  type MaterialLedgerSide,
  type MaterialLinkSnapshot,
  type MaterialParentSnapshot,
} from '@/lib/accounting/rules';
import { isPettyCashAccount } from '@/lib/accounting/paymentMethod';
import { moveMaterialStockAccount } from '@/lib/accounting/inventoryLedger';
import { convertFromNonStock, convertToNonStock, defaultNonStockExpenseId } from '@/lib/accounting/nonStockLedger';
import { loadMaterialStockValue } from '@/lib/accounting/stockLedger';
import { AccountingError } from '@/lib/accounting/service';
import { isNonStock } from '@/lib/materials/nonStock';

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
  employeeId: true,
  isPettyCash: true,
  accountTypeId: true,
  accountType: {
    select: {
      systemKey: true,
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
    employeeId: row.employeeId,
    childCount: row._count.children,
    accountTypeId: row.accountTypeId,
    increaseSide: row.accountType.increaseSide,
    reportsOn: row.accountType.statementGroup.reportsOn,
    normalSide: row.accountType.statementGroup.normalSide,
    typeKey: row.accountType.systemKey,
    pettyCash: isPettyCashAccount(row),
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
  const inventory = accounts.find((row) => row.systemKey === 'inventory');
  return {
    accounts: accounts.map(toSnapshot),
    chain: accounts.map((row) => ({ id: row.id, parentId: row.parentId })),
    materials,
    ownedAccountIds,
    incomeParent: toParent(sales),
    costParent: toParent(cogs),
    inventoryDefault: toParent(inventory),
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

function assertInventoryChoice(accountId: string | null, loaded: Awaited<ReturnType<typeof loadRows>>) {
  if (!accountId) return;
  const problem = materialInventoryAccountProblem(accountById(loaded.accounts, accountId), loaded.inventoryDefault);
  if (problem) throw new AccountingError(problem, 422);
}

type MaterialAccountChoices = { incomeAccountId?: string | null; cogsAccountId?: string | null; inventoryAccountId?: string | null };

/** The accounts of a new material. A Non-Stock one has an expense account only, Purchases when none is chosen. */
export async function newMaterialAccounts(
  db: Db,
  input: { companyId: string; stockType: string } & MaterialAccountChoices,
): Promise<{ incomeAccountId: string | null; cogsAccountId: string | null; inventoryAccountId: string | null }> {
  if (!isNonStock(input.stockType)) return resolveMaterialPostingAccounts(db, input);
  await ensureAccountingDefaults(db, input.companyId);
  const cogsAccountId = input.cogsAccountId?.trim() || (await defaultNonStockExpenseId(db, input.companyId));
  await assertMaterialLedgerChoices(db, { companyId: input.companyId, incomeAccountId: null, cogsAccountId });
  return { incomeAccountId: null, cogsAccountId, inventoryAccountId: null };
}

/**
 * Saves changed accounts, and moves the stock value when the material becomes Non-Stock or stops being it. Call it
 * before the new stock type is written.
 */
export async function saveMaterialAccounts(
  tx: Prisma.TransactionClient,
  input: { companyId: string; materialId: string; userId: string | null; previousStockType: string; stockType: string } & MaterialAccountChoices,
): Promise<void> {
  const { companyId, materialId, userId } = input;
  const nonStock = isNonStock(input.stockType);
  const typeChanged = nonStock !== isNonStock(input.previousStockType);
  if (!typeChanged && !nonStock) {
    if (!input.incomeAccountId && !input.cogsAccountId && !input.inventoryAccountId) return;
    await ensureAccountingDefaults(tx, companyId);
    await saveChangedMaterialLedgerChoices(tx, {
      companyId,
      materialId,
      userId,
      ...(input.incomeAccountId ? { incomeAccountId: input.incomeAccountId } : {}),
      ...(input.cogsAccountId ? { cogsAccountId: input.cogsAccountId } : {}),
      ...(input.inventoryAccountId ? { inventoryAccountId: input.inventoryAccountId } : {}),
    });
    return;
  }
  if (nonStock) {
    if (!typeChanged && !input.cogsAccountId) return;
    await ensureAccountingDefaults(tx, companyId);
    await assertMaterialLedgerChoices(tx, { companyId, incomeAccountId: null, cogsAccountId: input.cogsAccountId ?? null });
    if (typeChanged) await convertToNonStock(tx, { companyId, userId, materialId, expenseAccountId: input.cogsAccountId });
    else await tx.material.update({ where: { id: materialId }, data: { cogsAccountId: input.cogsAccountId } });
    return;
  }
  const accounts = await resolveMaterialPostingAccounts(tx, input);
  await convertFromNonStock(tx, { companyId, userId, materialId, ...accounts });
}

/** Fills a missing choice with Sales of Product Income, Cost of sales or Inventory, then rejects a bad id. */
export async function resolveMaterialPostingAccounts(
  db: Db,
  input: { companyId: string } & MaterialAccountChoices,
): Promise<{ incomeAccountId: string; cogsAccountId: string; inventoryAccountId: string }> {
  await ensureAccountingDefaults(db, input.companyId);
  const defaults = await db.ledgerAccount.findMany({
    where: { companyId: input.companyId, systemKey: { in: ['sales', 'cost_of_goods_sold', 'inventory'] } },
    select: { id: true, systemKey: true },
  });
  const salesId = defaults.find((row) => row.systemKey === 'sales')?.id;
  const cogsId = defaults.find((row) => row.systemKey === 'cost_of_goods_sold')?.id;
  const inventoryId = defaults.find((row) => row.systemKey === 'inventory')?.id;
  if (!salesId || !cogsId || !inventoryId) {
    throw new AccountingError('Sales of Product Income, Cost of sales or Inventory is missing on the chart.');
  }
  const incomeAccountId = input.incomeAccountId?.trim() || salesId;
  const cogsAccountId = input.cogsAccountId?.trim() || cogsId;
  const inventoryAccountId = input.inventoryAccountId?.trim() || inventoryId;
  await assertMaterialLedgerChoices(db, { companyId: input.companyId, incomeAccountId, cogsAccountId, inventoryAccountId });
  return { incomeAccountId, cogsAccountId, inventoryAccountId };
}

/** Rejects a chosen account before a material row is inserted. Blank choices are left for later. */
export async function assertMaterialLedgerChoices(
  db: Db,
  input: { companyId: string; incomeAccountId: string | null; cogsAccountId: string | null; inventoryAccountId?: string | null },
) {
  if (!input.incomeAccountId && !input.cogsAccountId && !input.inventoryAccountId) return;
  await ensureAccountingDefaults(db, input.companyId);
  const loaded = await loadRows(db, input.companyId);
  const conflict = materialChoiceConflict(input.incomeAccountId, input.cogsAccountId);
  if (conflict) throw new AccountingError(conflict, 422);
  assertChoice('income', input.incomeAccountId, loaded);
  assertChoice('cost', input.cogsAccountId, loaded);
  assertInventoryChoice(input.inventoryAccountId ?? null, loaded);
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

/**
 * Stores a different account id. Does not create a leaf and does not clear a link. A different inventory account
 * also moves what the material's stock is worth now to the new account.
 */
export async function saveChangedMaterialLedgerChoices(
  db: Prisma.TransactionClient,
  input: {
    companyId: string;
    materialId: string;
    userId?: string | null;
    incomeAccountId?: string;
    cogsAccountId?: string;
    inventoryAccountId?: string;
  },
) {
  if (!input.incomeAccountId && !input.cogsAccountId && !input.inventoryAccountId) return;
  const loaded = await loadRows(db, input.companyId);
  const current = await db.material.findFirst({
    where: { id: input.materialId, companyId: input.companyId },
    select: { incomeAccountId: true, cogsAccountId: true, inventoryAccountId: true },
  });
  const nextIncome = input.incomeAccountId ?? current?.incomeAccountId ?? null;
  const nextCogs = input.cogsAccountId ?? current?.cogsAccountId ?? null;
  const conflict = materialChoiceConflict(nextIncome, nextCogs);
  if (conflict) throw new AccountingError(conflict, 422);
  if (input.incomeAccountId) assertChoice('income', input.incomeAccountId, loaded);
  if (input.cogsAccountId) assertChoice('cost', input.cogsAccountId, loaded);
  const currentInventory = current?.inventoryAccountId ?? loaded.inventoryDefault?.id ?? null;
  const movesStock = Boolean(input.inventoryAccountId) && input.inventoryAccountId !== currentInventory;
  if (movesStock) assertInventoryChoice(input.inventoryAccountId ?? null, loaded);
  await db.material.update({
    where: { id: input.materialId },
    data: {
      ...(input.incomeAccountId ? { incomeAccountId: input.incomeAccountId } : {}),
      ...(input.cogsAccountId ? { cogsAccountId: input.cogsAccountId } : {}),
      ...(input.inventoryAccountId ? { inventoryAccountId: input.inventoryAccountId } : {}),
    },
  });
  if (movesStock && currentInventory && input.inventoryAccountId) {
    await moveMaterialStockAccount(db, {
      companyId: input.companyId,
      userId: input.userId ?? null,
      materialId: input.materialId,
      fromAccountId: currentInventory,
      toAccountId: input.inventoryAccountId,
    });
  }
}

export async function listMaterialLedgerChoices(companyId: string) {
  await ensureAccountingDefaults(prisma, companyId);
  const loaded = await loadRows(prisma, companyId);
  const income = choiceLabels(loaded, 'income');
  const cost = choiceLabels(loaded, 'cost');
  const inventory = choiceLabels(loaded, 'inventory');
  return { income, cost, inventory };
}

function choiceLabels(loaded: Awaited<ReturnType<typeof loadRows>>, side: MaterialLedgerSide | 'inventory') {
  const choices = loaded.accounts.filter((row) => {
    if (side === 'inventory') return materialInventoryAccountProblem(row, loaded.inventoryDefault) === null;
    const parent = side === 'income' ? loaded.incomeParent : loaded.costParent;
    return materialAccountProblem(side, row, parent, loaded.chain) === null;
  });
  const paths = accountPathNames(loaded.accounts);
  return choices
    .map((row) => ({ id: row.id, label: paths.get(row.id) ?? row.name, systemKey: row.systemKey }))
    .sort((left, right) => left.label.localeCompare(right.label));
}

export async function materialLedgerStatus(
  db: Db,
  companyId: string,
  material: MaterialLinkSnapshot & { inventoryAccountId?: string | null; stockType: string },
) {
  if (isNonStock(material.stockType)) {
    const loaded = await loadRows(db, companyId);
    const expense = accountById(loaded.accounts, material.cogsAccountId);
    return {
      inventoryAccountId: null,
      inventoryAccountName: null,
      inventoryAccountProblem: null,
      stockValue: 0,
      incomeAccountName: null,
      cogsAccountName: expense?.name ?? null,
      incomeAccountProblem: null,
      cogsAccountProblem: material.cogsAccountId ? materialAccountProblem('cost', expense, loaded.costParent, loaded.chain) : null,
    };
  }
  const [loaded, stockValue] = await Promise.all([
    loadRows(db, companyId),
    loadMaterialStockValue(db, companyId, material.id),
  ]);
  const inventoryAccountId = material.inventoryAccountId ?? loaded.inventoryDefault?.id ?? null;
  const inventoryAccount = accountById(loaded.accounts, inventoryAccountId);
  return {
    inventoryAccountId,
    inventoryAccountName: inventoryAccount ? accountPathNames(loaded.accounts).get(inventoryAccount.id) ?? null : null,
    inventoryAccountProblem: materialInventoryAccountProblem(inventoryAccount, loaded.inventoryDefault),
    /** What the stock on hand is worth, zero for Non-Stock. It moves along when the inventory account changes. */
    stockValue: Math.round(stockValue * 100) / 100,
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
        OR: [{ incomeAccountId: account.id }, { cogsAccountId: account.id }, { inventoryAccountId: account.id }],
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
      OR: [{ incomeAccountId: account.id }, { cogsAccountId: account.id }, { inventoryAccountId: account.id }],
    },
  });
  if (stillUsed > 0) return;
  await db.ledgerAccount.delete({ where: { id: account.id } });
}
