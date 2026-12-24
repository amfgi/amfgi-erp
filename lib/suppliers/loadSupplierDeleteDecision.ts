import type { PrismaClient } from '@prisma/client';

import { supplierDeleteDecision, type SupplierDeleteDecision } from '@/lib/suppliers/supplierDeleteDecision';

export async function loadSupplierDeleteDecision(
  db: PrismaClient,
  input: { companyId: string; supplierId: string; supplierName: string; source: string },
): Promise<SupplierDeleteDecision> {
  const { companyId, supplierId, supplierName } = input;
  const [batchCount, orderCount, billCount, ledgerCount, journalLineCount, deliveryNoteCount] = await Promise.all([
    db.stockBatch.count({
      where: {
        companyId,
        OR: [{ supplierId }, { supplier: supplierName }],
      },
    }),
    db.localPurchaseOrder.count({ where: { companyId, supplierId } }),
    db.supplierBill.count({ where: { companyId, supplierId } }),
    db.ledgerAccount.count({ where: { companyId, supplierId } }),
    db.journalLine.count({ where: { companyId, supplierId } }),
    db.deliveryNote.count({ where: { companyId, supplierId } }),
  ]);

  return supplierDeleteDecision({
    source: input.source,
    batchCount,
    orderCount,
    billCount,
    ledgerCount,
    journalLineCount,
    deliveryNoteCount,
  });
}
