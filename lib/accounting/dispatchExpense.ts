import type { Prisma } from '@prisma/client';
import { createStockAccounts, reverseStockEntry, stockFils, syncStockEntry } from '@/lib/accounting/stockLedger';

type Tx = Prisma.TransactionClient;

export function dispatchCogsKey(stockOutId: string): string {
  return `dispatch-cogs:${stockOutId}`;
}

export function dispatchCogsReturnKey(returnId: string): string {
  return `dispatch-cogs-return:${returnId}`;
}

export function dispatchExpenseFils(stockOutCost: number, returnCost: number): { stockOutFils: number; returnFils: number } {
  const stockOutFils = Math.max(0, stockFils(stockOutCost));
  const rawReturn = Math.max(0, stockFils(returnCost));
  const returnFils = stockOutFils <= 0 || rawReturn <= 0 ? 0 : Math.min(rawReturn, stockOutFils);
  return { stockOutFils, returnFils };
}

/** Stock out: debit the material's expense account, credit its inventory account. A return is the other way round. */
export function createDispatchExpensePoster(
  tx: Tx,
  input: { companyId: string; userId: string | null; entryDate: Date },
) {
  const accounts = createStockAccounts(tx, input.companyId);

  return {
    async postStockOut(stockOutId: string, materialId: string, totalCost: number, memo?: string | null) {
      const fils = dispatchExpenseFils(totalCost, 0).stockOutFils;
      if (fils <= 0) return;
      await syncStockEntry(tx, {
        ...input,
        baseKey: dispatchCogsKey(stockOutId),
        materialId,
        fils: -fils,
        otherAccountId: await accounts.cost(materialId),
        accounts,
        memo,
      });
    },
    async postReturn(returnId: string, materialId: string, returnCost: number, stockOutCost: number) {
      const fils = dispatchExpenseFils(stockOutCost, returnCost).returnFils;
      if (fils <= 0) return;
      await syncStockEntry(tx, {
        ...input,
        baseKey: dispatchCogsReturnKey(returnId),
        materialId,
        fils,
        otherAccountId: await accounts.cost(materialId),
        accounts,
      });
    },
  };
}

/** Reverses one dispatch expense journal. A missing journal is left alone. */
export async function reverseDispatchExpenseJournal(
  tx: Tx,
  input: {
    companyId: string;
    userId: string | null;
    stockOutId?: string;
    returnId?: string;
    /** Left out, the reversal takes the date of the entry it undoes. */
    entryDate?: Date;
  },
): Promise<void> {
  const baseKey = input.stockOutId
    ? dispatchCogsKey(input.stockOutId)
    : input.returnId
      ? dispatchCogsReturnKey(input.returnId)
      : '';
  if (!baseKey) return;
  await reverseStockEntry(tx, { companyId: input.companyId, userId: input.userId, baseKey, entryDate: input.entryDate });
}

/** Puts the posted expense of a stock-out or return at its new cost. One that was never posted stays that way. */
export async function resyncDispatchExpense(
  tx: Tx,
  input: {
    companyId: string;
    userId: string | null;
    materialId: string;
    stockOutId: string;
    stockOutCost: number;
    returns: Array<{ id: string; cost: number }>;
  },
): Promise<void> {
  const accounts = createStockAccounts(tx, input.companyId);
  const otherAccountId = await accounts.cost(input.materialId);
  const shared = {
    companyId: input.companyId,
    userId: input.userId,
    materialId: input.materialId,
    otherAccountId,
    accounts,
    onlyIfPosted: true,
  };
  await syncStockEntry(tx, {
    ...shared,
    baseKey: dispatchCogsKey(input.stockOutId),
    fils: -dispatchExpenseFils(input.stockOutCost, 0).stockOutFils,
  });
  for (const row of input.returns) {
    await syncStockEntry(tx, {
      ...shared,
      baseKey: dispatchCogsReturnKey(row.id),
      fils: dispatchExpenseFils(input.stockOutCost, row.cost).returnFils,
    });
  }
}
