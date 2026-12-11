import type { Prisma } from '@prisma/client';
import { filsToDecimalString } from '@/lib/accounting/rules';
import { AccountingError, insertSavedJournalTx, insertSavedReversalTx } from '@/lib/accounting/service';

type Tx = Prisma.TransactionClient;

function toFils(amount: number): number {
  if (!Number.isFinite(amount)) return 0;
  return Math.round((amount + Number.EPSILON) * 100);
}

export function dispatchCogsKey(stockOutId: string): string {
  return `dispatch-cogs:${stockOutId}`;
}

export function dispatchCogsReturnKey(returnId: string): string {
  return `dispatch-cogs-return:${returnId}`;
}

export function dispatchExpenseFils(stockOutCost: number, returnCost: number): { stockOutFils: number; returnFils: number } {
  const stockOutFils = Math.max(0, toFils(stockOutCost));
  const rawReturn = Math.max(0, toFils(returnCost));
  const returnFils = stockOutFils <= 0 || rawReturn <= 0 ? 0 : Math.min(rawReturn, stockOutFils);
  return { stockOutFils, returnFils };
}

export function createDispatchExpensePoster(
  tx: Tx,
  input: { companyId: string; userId: string | null; entryDate: Date },
) {
  let inventoryAccountId: string | null = null;
  const expenseByMaterial = new Map<string, string>();

  async function inventoryId(): Promise<string> {
    if (inventoryAccountId) return inventoryAccountId;
    const row = await tx.ledgerAccount.findFirst({
      where: { companyId: input.companyId, systemKey: 'inventory' },
      select: { id: true },
    });
    if (!row) throw new AccountingError('The Inventory account is missing on the chart.');
    inventoryAccountId = row.id;
    return row.id;
  }

  async function expenseId(materialId: string): Promise<string> {
    const cached = expenseByMaterial.get(materialId);
    if (cached) return cached;
    const material = await tx.material.findFirst({
      where: { id: materialId, companyId: input.companyId },
      select: { cogsAccountId: true },
    });
    let accountId = material?.cogsAccountId ?? null;
    if (!accountId) {
      const cogs = await tx.ledgerAccount.findFirst({
        where: { companyId: input.companyId, systemKey: 'cost_of_goods_sold' },
        include: { _count: { select: { children: true } } },
      });
      if (!cogs) throw new AccountingError('The cost of goods account is missing on the chart.');
      if (!cogs.isActive) throw new AccountingError(`${cogs.name} is inactive. Choose another account.`);
      if (cogs._count.children > 0) {
        throw new AccountingError(`${cogs.name} has subaccounts. Post to a subaccount.`);
      }
      accountId = cogs.id;
    }
    expenseByMaterial.set(materialId, accountId);
    return accountId;
  }

  return {
    async postStockOut(stockOutId: string, materialId: string, totalCost: number) {
      const fils = dispatchExpenseFils(totalCost, 0).stockOutFils;
      if (fils <= 0) return;
      const [debitAccountId, creditAccountId] = await Promise.all([expenseId(materialId), inventoryId()]);
      await insertSavedJournalTx(tx, {
        companyId: input.companyId,
        userId: input.userId,
        entryDate: input.entryDate,
        idempotencyKey: dispatchCogsKey(stockOutId),
        lines: [
          { accountId: debitAccountId, debit: filsToDecimalString(fils), credit: '' },
          { accountId: creditAccountId, debit: '', credit: filsToDecimalString(fils) },
        ],
      });
    },
    async postReturn(returnId: string, materialId: string, returnCost: number, stockOutCost: number) {
      const fils = dispatchExpenseFils(stockOutCost, returnCost).returnFils;
      if (fils <= 0) return;
      const [expenseAccountId, inventory] = await Promise.all([expenseId(materialId), inventoryId()]);
      await insertSavedJournalTx(tx, {
        companyId: input.companyId,
        userId: input.userId,
        entryDate: input.entryDate,
        idempotencyKey: dispatchCogsReturnKey(returnId),
        lines: [
          { accountId: inventory, debit: filsToDecimalString(fils), credit: '' },
          { accountId: expenseAccountId, debit: '', credit: filsToDecimalString(fils) },
        ],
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
  },
): Promise<void> {
  const originalKey = input.stockOutId
    ? dispatchCogsKey(input.stockOutId)
    : input.returnId
      ? dispatchCogsReturnKey(input.returnId)
      : '';
  if (!originalKey) return;
  const source = await tx.journalEntry.findFirst({
    where: { companyId: input.companyId, idempotencyKey: originalKey },
    select: { id: true, entryDate: true },
  });
  if (!source) return;
  const voidKey = input.stockOutId
    ? `dispatch-cogs-void:${input.stockOutId}`
    : `dispatch-cogs-return-void:${input.returnId}`;
  await insertSavedReversalTx(tx, {
    companyId: input.companyId,
    userId: input.userId,
    sourceId: source.id,
    idempotencyKey: voidKey,
    entryDate: source.entryDate,
  });
}
