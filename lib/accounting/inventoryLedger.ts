import type { Prisma, PrismaClient } from '@prisma/client';
import { randomUUID } from 'crypto';
import { loadAccountPathNames } from '@/lib/accounting/accountPath';
import { filsToDecimalString } from '@/lib/accounting/rules';
import { AccountingError, insertSavedJournalTx, insertSavedReversalTx } from '@/lib/accounting/service';
import {
  createStockAccounts,
  loadMaterialStockValue,
  materialStockValue,
  reverseStockEntry,
  stockFils,
  stockVoidKey,
  syncStockEntry,
} from '@/lib/accounting/stockLedger';
import { EARLIER_OR_TODAY_MESSAGE, documentDateProblem } from '@/lib/documents/documentDateLimit';
import { dubaiTodayYmd } from '@/lib/hr/payroll/calendar';
import { TYPE_CHANGE_PREFIX } from '@/lib/accounting/nonStockLedger';
import { isNonStock } from '@/lib/materials/nonStock';
import { decimalToNumberOrZero } from '@/lib/utils/decimal';

type Tx = Prisma.TransactionClient;
type Db = PrismaClient | Tx;
type Actor = { companyId: string; userId: string | null };

const OPENING_STOCK_PREFIX = 'opening-stock:';
const ACCOUNT_MOVE_PREFIX = 'material-inventory-move:';

function dayUtc(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

function today(): Date {
  return dayUtc(dubaiTodayYmd());
}

function side(fils: number): { debit: string; credit: string } {
  const amount = filsToDecimalString(Math.abs(fils));
  return fils > 0 ? { debit: amount, credit: '' } : { debit: '', credit: amount };
}

/** Changing a material's inventory account moves what its stock is worth now to the new account. */
export async function moveMaterialStockAccount(
  tx: Tx,
  input: Actor & { materialId: string; fromAccountId: string; toAccountId: string },
): Promise<void> {
  if (input.fromAccountId === input.toAccountId) return;
  const fils = stockFils(await loadMaterialStockValue(tx, input.companyId, input.materialId));
  if (fils === 0) return;
  const material = await tx.material.findFirst({
    where: { id: input.materialId, companyId: input.companyId },
    select: { name: true },
  });
  const memo = `Inventory account changed: ${material?.name ?? ''}`.trim();
  await insertSavedJournalTx(tx, {
    companyId: input.companyId,
    userId: input.userId,
    entryDate: today(),
    idempotencyKey: `${ACCOUNT_MOVE_PREFIX}${input.materialId}:${randomUUID()}`,
    lines: [
      { accountId: input.toAccountId, ...side(fils), memo },
      { accountId: input.fromAccountId, ...side(-fils), memo },
    ],
  });
}

/** Opening stock typed on new materials: debit inventory, credit Opening Balance Equity. */
export async function postMaterialOpeningStock(
  tx: Tx,
  input: Actor & { key: string; materials: Array<{ materialId: string; name: string; value: number }> },
): Promise<void> {
  const rows = input.materials
    .map((row) => ({ ...row, fils: stockFils(row.value) }))
    .filter((row) => row.fils !== 0);
  if (rows.length === 0) return;
  const accounts = createStockAccounts(tx, input.companyId);
  const equity = await accounts.system('opening_balance_equity');
  const lines = [];
  for (const row of rows) {
    lines.push({
      accountId: await accounts.inventory(row.materialId),
      ...side(row.fils),
      memo: `Opening stock: ${row.name}`,
      materialId: row.materialId,
    });
  }
  const total = rows.reduce((sum, row) => sum + row.fils, 0);
  await insertSavedJournalTx(tx, {
    companyId: input.companyId,
    userId: input.userId,
    entryDate: today(),
    idempotencyKey: input.key,
    lines: [...lines, { accountId: equity, ...side(-total), memo: 'Opening stock' }],
  });
}

/** A material that is deleted with stock left on it takes that value back out of the ledger. */
export async function removeMaterialStockValue(tx: Tx, input: Actor & { materialId: string }): Promise<void> {
  const fils = stockFils(await loadMaterialStockValue(tx, input.companyId, input.materialId));
  if (fils === 0) return;
  const [tagged, opening] = await Promise.all([
    tx.journalLine.findFirst({
      where: { companyId: input.companyId, materialId: input.materialId },
      select: { id: true },
    }),
    liveOpeningStock(tx, input.companyId),
  ]);
  if (!tagged && !opening) return;
  const accounts = createStockAccounts(tx, input.companyId);
  await syncStockEntry(tx, {
    companyId: input.companyId,
    userId: input.userId,
    baseKey: `material-removed:${input.materialId}`,
    materialId: input.materialId,
    entryDate: today(),
    fils: -fils,
    otherAccountId: await accounts.system('opening_balance_equity'),
    accounts,
    memo: 'Material deleted with stock left',
  });
}

export function stockAdjustmentKey(transactionId: string): string {
  return `stock-adjustment:${transactionId}`;
}

/** A stock count difference. Above zero is stock found, below zero is stock lost. */
export async function postStockAdjustmentEntry(
  tx: Tx,
  input: Actor & { transactionId: string; materialId: string; value: number; entryDate?: Date; onlyIfPosted?: boolean },
): Promise<void> {
  const accounts = createStockAccounts(tx, input.companyId);
  await syncStockEntry(tx, {
    companyId: input.companyId,
    userId: input.userId,
    baseKey: stockAdjustmentKey(input.transactionId),
    materialId: input.materialId,
    entryDate: input.entryDate,
    fils: stockFils(input.value),
    otherAccountId: await accounts.system('inventory_adjustment'),
    accounts,
    memo: 'Stock adjustment',
    onlyIfPosted: input.onlyIfPosted,
  });
}

function productionKey(transactionId: string): string {
  return `production-stock:${transactionId}`;
}

/** Finished goods made in-house: debit their inventory account, credit the material's expense account. */
export async function postProductionStockEntry(
  tx: Tx,
  input: Actor & { transactionId: string; materialId: string; value: number; entryDate?: Date; onlyIfPosted?: boolean },
): Promise<void> {
  const accounts = createStockAccounts(tx, input.companyId);
  await syncStockEntry(tx, {
    companyId: input.companyId,
    userId: input.userId,
    baseKey: productionKey(input.transactionId),
    materialId: input.materialId,
    entryDate: input.entryDate,
    fils: stockFils(input.value),
    otherAccountId: await accounts.cost(input.materialId),
    accounts,
    memo: 'Production',
    onlyIfPosted: input.onlyIfPosted,
  });
}

export async function reverseProductionStockEntry(tx: Tx, input: Actor & { transactionId: string }): Promise<void> {
  await reverseStockEntry(tx, {
    companyId: input.companyId,
    userId: input.userId,
    baseKey: productionKey(input.transactionId),
    entryDate: today(),
  });
}

async function liveOpeningStock(db: Db, companyId: string) {
  return db.journalEntry.findFirst({
    where: {
      companyId,
      idempotencyKey: { startsWith: OPENING_STOCK_PREFIX },
      reversedById: null,
    },
    select: { id: true, entryNumber: true, entryDate: true, idempotencyKey: true, lines: { select: { accountId: true, debit: true, credit: true } } },
    orderBy: { entryNumber: 'desc' },
  });
}

export type InventoryAccountRow = {
  accountId: string;
  name: string;
  materialCount: number;
  stockFils: number;
  ledgerFils: number;
  /** Stock value less ledger balance. Zero means the two agree. */
  differenceFils: number;
  /** The difference is only the fils that rounding each entry leaves behind. */
  roundingOnly: boolean;
};

const MOST_ROUNDING_FILS = 100;

/** Every entry is rounded to a fils, so it can be up to half a fils away from the stock value. */
export function isRoundingDifference(differenceFils: number, entryLines: number): boolean {
  return differenceFils !== 0 && Math.abs(differenceFils) <= Math.min(MOST_ROUNDING_FILS, Math.ceil(entryLines / 2));
}

export type InventoryCheck = {
  accounts: InventoryAccountRow[];
  stockFils: number;
  ledgerFils: number;
  differenceFils: number;
  /** Materials with stock on hand that has no price, so it is worth nothing in the ledger. */
  unpricedMaterials: Array<{ id: string; name: string; currentStock: number; unit: string }>;
  /** Materials issued below zero. */
  negativeMaterials: Array<{ id: string; name: string; currentStock: number; unit: string }>;
  opening: { id: string; entryNumber: number; entryDate: string; amountFils: number } | null;
};

/** Compares what the stock is worth with the ledger balance, for each account that holds stock. */
export async function loadInventoryCheck(db: Db, companyId: string): Promise<InventoryCheck> {
  const [inventory, materials, batches, moves, opening] = await Promise.all([
    db.ledgerAccount.findFirst({ where: { companyId, systemKey: 'inventory' }, select: { id: true } }),
    db.material.findMany({
      where: { companyId },
      select: { id: true, name: true, unit: true, currentStock: true, unitCost: true, stockType: true, inventoryAccountId: true },
      orderBy: { name: 'asc' },
    }),
    db.stockBatch.findMany({
      where: { companyId, quantityAvailable: { not: 0 } },
      select: { materialId: true, quantityAvailable: true, unitCost: true },
    }),
    db.journalLine.findMany({
      where: {
        companyId,
        journalEntry: { OR: [{ idempotencyKey: { startsWith: ACCOUNT_MOVE_PREFIX } }, { idempotencyKey: { startsWith: TYPE_CHANGE_PREFIX } }] },
        account: { accountType: { statementGroup: { reportsOn: 'BALANCE_SHEET' } } },
      },
      select: { accountId: true },
      distinct: ['accountId'],
    }),
    liveOpeningStock(db, companyId),
  ]);
  if (!inventory) throw new AccountingError('The Inventory account is missing on the chart.');

  const batchesOf = new Map<string, Array<{ quantityAvailable: number; unitCost: number }>>();
  for (const batch of batches) {
    const list = batchesOf.get(batch.materialId) ?? [];
    list.push({
      quantityAvailable: decimalToNumberOrZero(batch.quantityAvailable),
      unitCost: decimalToNumberOrZero(batch.unitCost),
    });
    batchesOf.set(batch.materialId, list);
  }

  const stockOf = new Map<string, { value: number; count: number }>([[inventory.id, { value: 0, count: 0 }]]);
  for (const line of moves) stockOf.set(line.accountId, { value: 0, count: 0 });
  const unpricedMaterials: InventoryCheck['unpricedMaterials'] = [];
  const negativeMaterials: InventoryCheck['negativeMaterials'] = [];
  for (const material of materials) {
    // Expensed at stock in, so it is not in the ledger's stock.
    if (isNonStock(material.stockType)) continue;
    const accountId = material.inventoryAccountId ?? inventory.id;
    const row = stockOf.get(accountId) ?? { value: 0, count: 0 };
    const currentStock = decimalToNumberOrZero(material.currentStock);
    const value = materialStockValue({
      currentStock,
      unitCost: decimalToNumberOrZero(material.unitCost),
      batches: batchesOf.get(material.id) ?? [],
    });
    row.value += value;
    row.count += 1;
    stockOf.set(accountId, row);
    const brief = { id: material.id, name: material.name, currentStock, unit: material.unit };
    if (currentStock > 0.0005 && stockFils(value) === 0) unpricedMaterials.push(brief);
    if (currentStock < -0.0005) negativeMaterials.push(brief);
  }

  const accountIds = [...stockOf.keys()];
  const [nameOf, sums] = await Promise.all([
    loadAccountPathNames(db, companyId),
    db.journalLine.groupBy({
      by: ['accountId'],
      where: { companyId, accountId: { in: accountIds }, journalEntry: { status: 'SAVED' } },
      _sum: { debit: true, credit: true },
      _count: { _all: true },
    }),
  ]);
  const linesOf = new Map(sums.map((row) => [row.accountId, row._count._all]));
  const ledgerOf = new Map(
    sums.map((row) => [
      row.accountId,
      stockFils(decimalToNumberOrZero(row._sum.debit)) - stockFils(decimalToNumberOrZero(row._sum.credit)),
    ]),
  );
  const accounts = accountIds
    .map((accountId) => {
      const stock = stockOf.get(accountId) ?? { value: 0, count: 0 };
      const worth = stockFils(stock.value);
      const ledgerFils = ledgerOf.get(accountId) ?? 0;
      return {
        accountId,
        name: nameOf.get(accountId) ?? 'Unknown account',
        materialCount: stock.count,
        stockFils: worth,
        ledgerFils,
        differenceFils: worth - ledgerFils,
        roundingOnly: isRoundingDifference(worth - ledgerFils, linesOf.get(accountId) ?? 0),
      };
    })
    .sort((left, right) => (left.accountId === inventory.id ? -1 : right.accountId === inventory.id ? 1 : left.name.localeCompare(right.name)));
  const total = (key: 'stockFils' | 'ledgerFils' | 'differenceFils') => accounts.reduce((sum, row) => sum + row[key], 0);
  return {
    accounts,
    stockFils: total('stockFils'),
    ledgerFils: total('ledgerFils'),
    differenceFils: total('differenceFils'),
    unpricedMaterials,
    negativeMaterials,
    opening: opening
      ? {
          id: opening.id,
          entryNumber: opening.entryNumber,
          entryDate: opening.entryDate.toISOString().slice(0, 10),
          amountFils: opening.lines
            .filter((line) => stockOf.has(line.accountId))
            .reduce((sum, line) => sum + stockFils(decimalToNumberOrZero(line.debit)) - stockFils(decimalToNumberOrZero(line.credit)), 0),
        }
      : null,
  };
}

/**
 * Brings the ledger to what the stock is worth, against Opening Balance Equity. Entries already posted for purchases
 * and dispatches are in the ledger balance, so only what is missing is added. One opening entry stands at a time.
 */
export async function postOpeningStock(tx: Tx, input: Actor & { entryDate: string }): Promise<{ entryId: string }> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.entryDate) || Number.isNaN(dayUtc(input.entryDate).getTime())) {
    throw new AccountingError('Enter a valid date.');
  }
  const later = documentDateProblem(input.entryDate, dubaiTodayYmd(), EARLIER_OR_TODAY_MESSAGE);
  if (later) throw new AccountingError(later);
  await tx.$queryRaw`SELECT id FROM "Company" WHERE id = ${input.companyId} FOR UPDATE`;
  const accounts = createStockAccounts(tx, input.companyId);
  const equity = await accounts.system('opening_balance_equity');
  const check = await loadInventoryCheck(tx, input.companyId);
  if (check.opening) throw new AccountingError('Opening stock is already posted. Cancel it before posting again.', 409);
  const rows = check.accounts.filter((row) => row.differenceFils !== 0);
  if (rows.length === 0) throw new AccountingError('The ledger already matches the stock. There is nothing to post.');
  const total = rows.reduce((sum, row) => sum + row.differenceFils, 0);
  const memo = 'Opening stock';
  const entryId = await insertSavedJournalTx(tx, {
    companyId: input.companyId,
    userId: input.userId,
    entryDate: dayUtc(input.entryDate),
    idempotencyKey: `${OPENING_STOCK_PREFIX}${randomUUID()}`,
    lines: [
      ...rows.map((row) => ({ accountId: row.accountId, ...side(row.differenceFils), memo })),
      ...(total === 0 ? [] : [{ accountId: equity, ...side(-total), memo }]),
    ],
  });
  return { entryId };
}

export async function cancelOpeningStock(tx: Tx, input: Actor): Promise<void> {
  await tx.$queryRaw`SELECT id FROM "Company" WHERE id = ${input.companyId} FOR UPDATE`;
  const opening = await liveOpeningStock(tx, input.companyId);
  if (!opening?.idempotencyKey) throw new AccountingError('Opening stock is not posted.', 404);
  await insertSavedReversalTx(tx, {
    companyId: input.companyId,
    userId: input.userId,
    sourceId: opening.id,
    idempotencyKey: stockVoidKey(opening.idempotencyKey),
    entryDate: opening.entryDate,
  });
}
