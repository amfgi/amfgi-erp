import type { Prisma, PrismaClient } from '@prisma/client';
import { ensureAccountingDefaults } from '@/lib/accounting/defaults';
import { defaultNonStockExpenseId } from '@/lib/accounting/nonStockLedger';
import { filsToDecimalString, type ChartAccountKey } from '@/lib/accounting/rules';
import { AccountingError, insertSavedJournalTx, insertSavedReversalTx } from '@/lib/accounting/service';
import { dubaiTodayYmd } from '@/lib/hr/payroll/calendar';
import { isNonStock } from '@/lib/materials/nonStock';
import { decimalToNumberOrZero } from '@/lib/utils/decimal';

type Tx = Prisma.TransactionClient;
type Db = PrismaClient | Tx;

export function stockFils(amount: number): number {
  if (!Number.isFinite(amount)) return 0;
  const fils = Math.round((Math.abs(amount) + Number.EPSILON) * 100);
  return amount < 0 ? -fils : fils;
}

/** Splits a rounded total over uneven shares. The largest share takes what rounding leaves. */
export function splitFils<T extends { amount: number }>(totalFils: number, shares: T[]): Array<T & { fils: number }> {
  const rows = shares.map((share) => ({ ...share, fils: stockFils(share.amount) }));
  if (rows.length === 0) return rows;
  const left = totalFils - rows.reduce((sum, row) => sum + row.fils, 0);
  const largest = rows.reduce((best, row) => (Math.abs(row.amount) > Math.abs(best.amount) ? row : best));
  largest.fils += left;
  return rows;
}

/** What a material's stock is worth: its open batches, and any stock without a batch at the material's price. */
export function materialStockValue(input: {
  currentStock: number;
  unitCost: number;
  batches: Array<{ quantityAvailable: number; unitCost: number }>;
}): number {
  const batched = input.batches.reduce((sum, batch) => sum + batch.quantityAvailable, 0);
  const batchValue = input.batches.reduce((sum, batch) => sum + batch.quantityAvailable * batch.unitCost, 0);
  const rest = input.currentStock - batched;
  return batchValue + (Math.abs(rest) < 0.0005 ? 0 : rest * input.unitCost);
}

export async function loadMaterialStockValue(db: Db, companyId: string, materialId: string): Promise<number> {
  const [material, batches] = await Promise.all([
    db.material.findFirst({ where: { id: materialId, companyId }, select: { currentStock: true, unitCost: true } }),
    db.stockBatch.findMany({
      where: { companyId, materialId, quantityAvailable: { not: 0 } },
      select: { quantityAvailable: true, unitCost: true },
    }),
  ]);
  if (!material) return 0;
  return materialStockValue({
    currentStock: decimalToNumberOrZero(material.currentStock),
    unitCost: decimalToNumberOrZero(material.unitCost),
    batches: batches.map((batch) => ({
      quantityAvailable: decimalToNumberOrZero(batch.quantityAvailable),
      unitCost: decimalToNumberOrZero(batch.unitCost),
    })),
  });
}

/** The accounts stock entries use, read once per transaction. A Non-Stock material has its expense account for both. */
export function createStockAccounts(tx: Tx, companyId: string) {
  const system = new Map<ChartAccountKey, string>();
  const materials = new Map<string, { inventory: string; cost: string }>();

  async function systemAccount(key: ChartAccountKey): Promise<string> {
    const cached = system.get(key);
    if (cached) return cached;
    if (system.size === 0) await ensureAccountingDefaults(tx, companyId);
    const row = await tx.ledgerAccount.findFirst({ where: { companyId, systemKey: key }, select: { id: true } });
    if (!row) throw new AccountingError(`The ${key.replaceAll('_', ' ')} account is missing on the chart.`);
    system.set(key, row.id);
    return row.id;
  }

  async function material(materialId: string) {
    const cached = materials.get(materialId);
    if (cached) return cached;
    const find = () => tx.material.findFirst({
      where: { id: materialId, companyId },
      select: { stockType: true, cogsAccountId: true, inventoryAccountId: true },
    });
    let row = await find();
    let accounts: { inventory: string; cost: string };
    if (isNonStock(row?.stockType)) {
      const costOfSales = await systemAccount('cost_of_goods_sold');
      row = await find();
      const expense = row?.cogsAccountId ?? (await defaultNonStockExpenseId(tx, companyId)) ?? costOfSales;
      accounts = { inventory: expense, cost: expense };
    } else {
      accounts = {
        inventory: row?.inventoryAccountId ?? (await systemAccount('inventory')),
        cost: row?.cogsAccountId ?? (await systemAccount('cost_of_goods_sold')),
      };
    }
    materials.set(materialId, accounts);
    return accounts;
  }

  return {
    system: systemAccount,
    inventory: async (materialId: string) => (await material(materialId)).inventory,
    cost: async (materialId: string) => (await material(materialId)).cost,
  };
}

export type StockAccounts = ReturnType<typeof createStockAccounts>;

/** `dispatch-cogs:abc` is undone by `dispatch-cogs-void:abc`. */
export function stockVoidKey(key: string): string {
  const colon = key.indexOf(':');
  return colon < 0 ? `${key}-void` : `${key.slice(0, colon)}-void${key.slice(colon)}`;
}

/** Every version of one stock entry: the first has the plain key, each correction adds `:r1`, `:r2`. */
async function stockEntryVersions(tx: Tx, companyId: string, baseKey: string) {
  return tx.journalEntry.findMany({
    where: { companyId, OR: [{ idempotencyKey: baseKey }, { idempotencyKey: { startsWith: `${baseKey}:r` } }] },
    select: { id: true, idempotencyKey: true, entryDate: true, reversedById: true, lines: { select: { debit: true, credit: true, materialId: true } } },
    orderBy: { entryNumber: 'desc' },
  });
}

/** True while an entry with this key stands. */
export async function stockEntryStands(tx: Tx, companyId: string, baseKey: string): Promise<boolean> {
  return (await stockEntryVersions(tx, companyId, baseKey)).some((entry) => !entry.reversedById);
}

/** The key for the next version of an entry. Keys are never reused, so a reversed entry keeps its own. */
export async function nextStockEntryKey(tx: Tx, companyId: string, baseKey: string): Promise<string> {
  const versions = await stockEntryVersions(tx, companyId, baseKey);
  return versions.length === 0 ? baseKey : `${baseKey}:r${versions.length}`;
}

/** Reverses the entry that stands now. When there is none, nothing is posted. */
export async function reverseStockEntry(
  tx: Tx,
  input: { companyId: string; userId: string | null; baseKey: string; entryDate?: Date },
): Promise<boolean> {
  const live = (await stockEntryVersions(tx, input.companyId, input.baseKey)).find((entry) => !entry.reversedById);
  if (!live?.idempotencyKey) return false;
  await insertSavedReversalTx(tx, {
    companyId: input.companyId,
    userId: input.userId,
    sourceId: live.id,
    idempotencyKey: stockVoidKey(live.idempotencyKey),
    entryDate: input.entryDate ?? live.entryDate,
  });
  return true;
}

export type StockEntryInput = {
  companyId: string;
  userId: string | null;
  baseKey: string;
  materialId: string;
  /** Left out, a replaced entry keeps its date and a new one is dated today. */
  entryDate?: Date;
  /** Above zero adds stock value (debit inventory), below zero takes it out. */
  fils: number;
  /** The account on the other side. */
  otherAccountId: string;
  accounts: StockAccounts;
  memo?: string | null;
};

/** Posts one stock movement, or replaces the entry that stands when its amount or date changed. */
export async function syncStockEntry(
  tx: Tx,
  input: StockEntryInput & { onlyIfPosted?: boolean },
): Promise<void> {
  const versions = await stockEntryVersions(tx, input.companyId, input.baseKey);
  const live = versions.find((entry) => !entry.reversedById);
  if (!live && input.onlyIfPosted) return;
  if (live) {
    const stockLines = live.lines.filter((line) => line.materialId);
    const posted = stockLines.reduce(
      (sum, line) => sum + stockFils(decimalToNumberOrZero(line.debit)) - stockFils(decimalToNumberOrZero(line.credit)),
      0,
    );
    const sameDay = !input.entryDate || live.entryDate.toISOString().slice(0, 10) === input.entryDate.toISOString().slice(0, 10);
    if (stockLines.length > 0 && posted === input.fils && sameDay) return;
    await reverseStockEntry(tx, { companyId: input.companyId, userId: input.userId, baseKey: input.baseKey });
  }
  if (input.fils === 0) return;
  const inventoryAccountId = await input.accounts.inventory(input.materialId);
  // A Non-Stock material was expensed at stock in, so nothing moves between accounts after that.
  if (inventoryAccountId === input.otherAccountId) return;
  const amount = filsToDecimalString(Math.abs(input.fils));
  const adding = input.fils > 0;
  const inventoryLine = {
    accountId: inventoryAccountId,
    debit: adding ? amount : '',
    credit: adding ? '' : amount,
    memo: input.memo,
    materialId: input.materialId,
  };
  const otherLine = {
    accountId: input.otherAccountId,
    debit: adding ? '' : amount,
    credit: adding ? amount : '',
    memo: input.memo,
  };
  await insertSavedJournalTx(tx, {
    companyId: input.companyId,
    userId: input.userId,
    entryDate: input.entryDate ?? live?.entryDate ?? new Date(`${dubaiTodayYmd()}T00:00:00.000Z`),
    idempotencyKey: versions.length === 0 ? input.baseKey : `${input.baseKey}:r${versions.length}`,
    lines: adding ? [inventoryLine, otherLine] : [otherLine, inventoryLine],
  });
}
