import type { Prisma, PrismaClient } from '@prisma/client';
import { randomUUID } from 'crypto';
import { filsToDecimalString } from '@/lib/accounting/rules';
import { AccountingError, insertSavedJournalTx } from '@/lib/accounting/service';
import { loadMaterialStockValue, stockFils } from '@/lib/accounting/stockLedger';
import { dubaiTodayYmd } from '@/lib/hr/payroll/calendar';
import { NON_STOCK_TYPE } from '@/lib/materials/nonStock';
import { decimalToNumberOrZero } from '@/lib/utils/decimal';

type Tx = Prisma.TransactionClient;
type Db = PrismaClient | Tx;

export const TYPE_CHANGE_PREFIX = 'material-type-change:';

const accountSelect = {
  id: true,
  systemKey: true,
  isActive: true,
  customerId: true,
  supplierId: true,
  accountType: { select: { systemKey: true, increaseSide: true, statementGroup: { select: { reportsOn: true } } } },
  _count: { select: { children: true } },
} as const;

type AccountRow = Prisma.LedgerAccountGetPayload<{ select: typeof accountSelect }>;

function postable(account: AccountRow | null | undefined): boolean {
  return Boolean(account?.isActive && account._count.children === 0);
}

function holdsExpense(account: AccountRow | null | undefined): boolean {
  return Boolean(
    account && postable(account) && !account.customerId && !account.supplierId
    && account.accountType.increaseSide === 'DEBIT' && account.accountType.statementGroup.reportsOn !== 'BALANCE_SHEET',
  );
}

/** Purchases, or Cost of sales when Purchases can't be posted to. */
export async function defaultNonStockExpenseId(db: Db, companyId: string): Promise<string | null> {
  const rows = await db.ledgerAccount.findMany({
    where: { companyId, systemKey: { in: ['purchases', 'cost_of_goods_sold'] } },
    select: accountSelect,
  });
  const purchases = rows.find((row) => row.systemKey === 'purchases');
  if (purchases && holdsExpense(purchases)) return purchases.id;
  return rows.find((row) => row.systemKey === 'cost_of_goods_sold')?.id ?? null;
}

/** A Non-Stock material keeps one account, its expense account, in cogsAccountId. */
const notConverted = {
  stockType: { equals: NON_STOCK_TYPE, mode: 'insensitive' as const },
  OR: [{ cogsAccountId: null }, { incomeAccountId: { not: null } }, { inventoryAccountId: { not: null } }],
};

export async function hasUnconvertedNonStock(db: Db, companyId: string): Promise<boolean> {
  return Boolean(await db.material.findFirst({ where: { companyId, ...notConverted }, select: { id: true } }));
}

/**
 * The part of a material's stock value that the ledger holds, on the balance sheet for a stocked material and in
 * expense for a Non-Stock one. Stock that was never posted is not in it.
 */
async function postedStockFils(
  tx: Tx,
  companyId: string,
  material: { id: string; createdAt: Date },
  holding: 'BALANCE_SHEET' | 'EXPENSE',
): Promise<number> {
  const worth = stockFils(await loadMaterialStockValue(tx, companyId, material.id));
  if (worth <= 0) return 0;
  const [move, opening] = await Promise.all([
    tx.journalEntry.findFirst({
      where: { companyId, idempotencyKey: { startsWith: `${TYPE_CHANGE_PREFIX}${material.id}:` } },
      select: { entryNumber: true, lines: { select: { debit: true } } },
      orderBy: { entryNumber: 'desc' },
    }),
    holding === 'EXPENSE'
      ? null
      : tx.journalEntry.findFirst({
          where: { companyId, idempotencyKey: { startsWith: 'opening-stock:' }, reversedById: null, createdAt: { gt: material.createdAt } },
          select: { entryNumber: true },
          orderBy: { entryNumber: 'desc' },
        }),
  ]);
  // Opening stock brings the ledger to what all stock is worth, and every movement after it is posted.
  if (opening && opening.entryNumber > (move?.entryNumber ?? 0)) return worth;
  const lines = await tx.journalLine.findMany({
    where: {
      companyId,
      materialId: material.id,
      journalEntry: { status: 'SAVED', ...(move ? { entryNumber: { gt: move.entryNumber } } : {}) },
      account: { accountType: { statementGroup: { reportsOn: holding === 'BALANCE_SHEET' ? 'BALANCE_SHEET' : { not: 'BALANCE_SHEET' } } } },
    },
    select: { debit: true, credit: true },
  });
  const moved = move ? move.lines.reduce((sum, line) => sum + stockFils(decimalToNumberOrZero(line.debit)), 0) : 0;
  const posted = lines.reduce(
    (sum, line) => sum + stockFils(decimalToNumberOrZero(line.debit)) - stockFils(decimalToNumberOrZero(line.credit)),
    moved,
  );
  return Math.min(worth, Math.max(0, posted));
}

async function moveValue(
  tx: Tx,
  input: { companyId: string; userId: string | null; materialId: string; name: string; fromAccountId: string; toAccountId: string; fils: number },
) {
  if (input.fils <= 0 || input.fromAccountId === input.toAccountId) return;
  const amount = filsToDecimalString(input.fils);
  const memo = `Stock type changed: ${input.name}`;
  await insertSavedJournalTx(tx, {
    companyId: input.companyId,
    userId: input.userId,
    entryDate: new Date(`${dubaiTodayYmd()}T00:00:00.000Z`),
    idempotencyKey: `${TYPE_CHANGE_PREFIX}${input.materialId}:${randomUUID()}`,
    lines: [
      { accountId: input.toAccountId, debit: amount, credit: '', memo },
      { accountId: input.fromAccountId, debit: '', credit: amount, memo },
    ],
  });
}

const materialSelect = {
  id: true, name: true, createdAt: true, incomeAccountId: true, cogsAccountId: true, inventoryAccountId: true,
} as const;

/** Leaves a Non-Stock material with its expense account only, and expenses the stock value the ledger still holds for it. */
export async function convertToNonStock(
  tx: Tx,
  input: { companyId: string; userId: string | null; materialId: string; expenseAccountId?: string | null },
): Promise<void> {
  const material = await tx.material.findFirst({ where: { id: input.materialId, companyId: input.companyId }, select: materialSelect });
  if (!material) return;
  const [systemRows, current, defaultExpenseId] = await Promise.all([
    tx.ledgerAccount.findMany({
      where: { companyId: input.companyId, systemKey: 'inventory' },
      select: { id: true },
    }),
    material.cogsAccountId
      ? tx.ledgerAccount.findFirst({ where: { id: material.cogsAccountId, companyId: input.companyId }, select: accountSelect })
      : null,
    defaultNonStockExpenseId(tx, input.companyId),
  ]);
  const own = current && current.accountType.systemKey === 'expense' && holdsExpense(current) ? current.id : null;
  const toAccountId = input.expenseAccountId ?? own ?? defaultExpenseId;
  const fromAccountId = material.inventoryAccountId ?? systemRows[0]?.id;
  if (!toAccountId || !fromAccountId) throw new AccountingError('Purchases or Inventory is missing on the chart.');
  await moveValue(tx, {
    ...input,
    name: material.name,
    fromAccountId,
    toAccountId,
    fils: await postedStockFils(tx, input.companyId, material, 'BALANCE_SHEET'),
  });
  await tx.material.update({
    where: { id: material.id },
    data: { cogsAccountId: toAccountId, incomeAccountId: null, inventoryAccountId: null },
  });
}

/** Gives a material that was Non-Stock its three accounts, and brings the value of the stock on hand back to inventory. */
export async function convertFromNonStock(
  tx: Tx,
  input: {
    companyId: string;
    userId: string | null;
    materialId: string;
    incomeAccountId: string;
    cogsAccountId: string;
    inventoryAccountId: string;
  },
): Promise<void> {
  const material = await tx.material.findFirst({ where: { id: input.materialId, companyId: input.companyId }, select: materialSelect });
  if (!material) return;
  const issued = await tx.transactionBatch.findFirst({
    where: {
      costAmount: 0,
      batch: { materialId: material.id, unitCost: { gt: 0 } },
      transaction: { companyId: input.companyId, type: { in: ['STOCK_OUT', 'ADJUSTMENT'] } },
    },
    select: { id: true },
  });
  if (issued) {
    throw new AccountingError(
      `${material.name} already went out at 0.00 as Non-Stock, so its stock type can't be changed. Make a new material for it, or delete those stock-outs first.`,
      409,
    );
  }
  const fromAccountId = material.cogsAccountId ?? (await defaultNonStockExpenseId(tx, input.companyId));
  if (!fromAccountId) throw new AccountingError('Purchases is missing on the chart.');
  await moveValue(tx, {
    ...input,
    name: material.name,
    fromAccountId,
    toAccountId: input.inventoryAccountId,
    fils: await postedStockFils(tx, input.companyId, material, 'EXPENSE'),
  });
  await tx.material.update({
    where: { id: material.id },
    data: {
      incomeAccountId: input.incomeAccountId,
      cogsAccountId: input.cogsAccountId,
      inventoryAccountId: input.inventoryAccountId,
    },
  });
}

/** Brings Non-Stock materials saved before they had one account, or imported without any, to the one expense account. */
export async function convertUnconvertedNonStock(tx: Tx, companyId: string): Promise<void> {
  const materials = await tx.material.findMany({
    where: { companyId, ...notConverted },
    select: { id: true },
    orderBy: { createdAt: 'asc' },
  });
  for (const material of materials) {
    try {
      await convertToNonStock(tx, { companyId, userId: null, materialId: material.id });
    } catch (error) {
      // An inventory account that is inactive or has subaccounts can't be posted to. Try again once it can.
      if (!(error instanceof AccountingError)) throw error;
    }
  }
}
