import { Prisma } from '@prisma/client';
import { decimalToNumberOrZero } from '@/lib/utils/decimal';
import { recalculateAssemblyAncestorsTx } from '@/lib/utils/materialAssembly';
import { buildReceiptPriceLogNote } from '@/lib/utils/priceLogNotes';

type TxClient = Prisma.TransactionClient;

export { buildReceiptPriceLogNote } from '@/lib/utils/priceLogNotes';

/** Removes price-log rows from a goods receipt and reverts material unit cost when that receipt is still the latest price. */
export async function reverseReceiptPriceLogUpdates(
  tx: TxClient,
  args: {
    companyId: string;
    receiptNumber: string;
    changedBy: string;
  }
) {
  const note = buildReceiptPriceLogNote(args.receiptNumber);
  const logs = await tx.priceLog.findMany({
    where: {
      companyId: args.companyId,
      notes: note,
    },
    orderBy: [{ timestamp: 'desc' }, { id: 'desc' }],
  });

  if (logs.length === 0) return;

  const logsByMaterial = new Map<string, typeof logs>();
  for (const log of logs) {
    const bucket = logsByMaterial.get(log.materialId) ?? [];
    bucket.push(log);
    logsByMaterial.set(log.materialId, bucket);
  }

  const reverted: Array<{ materialId: string; previousPrice: number }> = [];

  for (const [materialId, materialLogs] of logsByMaterial) {
    const latestReceiptLog = materialLogs[0];
    const latestAny = await tx.priceLog.findFirst({
      where: { companyId: args.companyId, materialId },
      orderBy: [{ timestamp: 'desc' }, { id: 'desc' }],
      select: { id: true },
    });
    if (!latestAny || latestAny.id !== latestReceiptLog.id) continue;

    reverted.push({
      materialId,
      previousPrice: decimalToNumberOrZero(latestReceiptLog.previousPrice),
    });
  }

  for (const row of reverted) {
    await tx.material.update({
      where: { id: row.materialId },
      data: { unitCost: row.previousPrice },
    });
    await tx.priceLog.deleteMany({
      where: {
        companyId: args.companyId,
        materialId: row.materialId,
        notes: note,
      },
    });
  }

  for (const row of reverted) {
    await recalculateAssemblyAncestorsTx(tx, args.companyId, row.materialId, args.changedBy);
  }
}
