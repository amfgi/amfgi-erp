import type { Prisma, PrismaClient } from '@prisma/client';

import { filsToAmount, stockBatchMatchesSupplier } from '@/lib/suppliers/supplierHistoryRules';
import { loadSupplierPayable } from '@/lib/suppliers/supplierLedger';
import { parseReceiptCancellationMetadata } from '@/lib/utils/receiptCancellation';

type Db = PrismaClient | Prisma.TransactionClient;

const batchScope = (companyId: string, supplierId: string, supplierName: string): Prisma.StockBatchWhereInput => ({
  companyId,
  AND: [{ receiptNumber: { not: null } }, { NOT: { receiptNumber: '' } }],
  OR: [{ supplierId }, { supplierId: null, supplier: supplierName }],
});

export async function loadSupplierSummary(
  db: Db,
  input: { companyId: string; supplierId: string; supplierName: string },
) {
  const { companyId, supplierId, supplierName } = input;
  const [fileCount, lpoCount, receiptGroups, bills, markedBatches] = await Promise.all([
    db.supplierFile.count({ where: { companyId, supplierId } }),
    db.localPurchaseOrder.count({ where: { companyId, supplierId, isDraft: false } }),
    db.stockBatch.groupBy({
      by: ['receiptNumber'],
      where: batchScope(companyId, supplierId, supplierName),
    }),
    db.supplierBill.findMany({
      where: { companyId, supplierId, voidedAt: null },
      select: {
        receiptNumber: true,
        payableAccountId: true,
        total: true,
        payments: { select: { amount: true, voidedAt: true } },
      },
    }),
    db.stockBatch.findMany({
      where: {
        ...batchScope(companyId, supplierId, supplierName),
        notes: { contains: '[RECEIPT_CANCELLED_AT:' },
      },
      select: { receiptNumber: true, supplierId: true, supplier: true, notes: true },
    }),
  ]);

  const cancelledReceipts = new Set(
    markedBatches
      .filter(
        (batch) =>
          stockBatchMatchesSupplier(
            { supplierId: batch.supplierId, supplier: batch.supplier },
            { id: supplierId, name: supplierName },
          ) && parseReceiptCancellationMetadata(batch.notes).isCancelled,
      )
      .map((batch) => batch.receiptNumber)
      .filter((receiptNumber): receiptNumber is string => Boolean(receiptNumber)),
  );

  const openBills = bills.filter((bill) => !cancelledReceipts.has(bill.receiptNumber));
  const receiptCount = receiptGroups.filter((group) => group.receiptNumber && group.receiptNumber.trim()).length;

  const payable = await loadSupplierPayable(db, { companyId, supplierId, openBills });

  return {
    fileCount,
    lpoCount,
    receiptCount,
    openPayable: filsToAmount(payable.payableFils),
    unpaidBills: filsToAmount(payable.unpaidBillsFils),
    otherEntries: filsToAmount(payable.otherEntriesFils),
  };
}
