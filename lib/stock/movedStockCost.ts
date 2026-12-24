import type { Prisma } from '@prisma/client';
import { decimalToNumberOrZero } from '@/lib/utils/decimal';

type Tx = Prisma.TransactionClient;

const TOLERANCE = 0.0005;

/** The layer a moved layer was taken from. Transfers saved before this was kept have none. */
export function sourceBatchIdFromMeta(meta: unknown): string | null {
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return null;
  const id = (meta as { sourceBatchId?: unknown }).sourceBatchId;
  return typeof id === 'string' && id ? id : null;
}

/**
 * A transfer copies the unit cost into a new layer at the destination. When the cost of the source layer is corrected,
 * the copy, everything issued from it and every later transfer of it take the same cost.
 * Returns how much the cost of each stock transaction changed.
 */
export async function repriceMovedLayer(
  tx: Tx,
  input: {
    companyId: string;
    transferOutId: string;
    sourceBatchId: string;
    quantity: number;
    unitCostBefore: number;
    unitCostAfter: number;
  },
): Promise<Map<string, number>> {
  const deltas = new Map<string, number>();
  const add = (transactionId: string, delta: number) =>
    deltas.set(transactionId, (deltas.get(transactionId) ?? 0) + delta);

  const inbound = await tx.transaction.findMany({
    where: { companyId: input.companyId, parentTransactionId: input.transferOutId, type: 'TRANSFER_IN' },
    select: { batchesUsed: { select: { quantityFromBatch: true, batch: true } } },
  });
  const layers = inbound.flatMap((row) => row.batchesUsed);
  const moved =
    layers.find((layer) => sourceBatchIdFromMeta(layer.batch.meta) === input.sourceBatchId) ??
    layers.find(
      (layer) =>
        !sourceBatchIdFromMeta(layer.batch.meta) &&
        Math.abs(decimalToNumberOrZero(layer.quantityFromBatch) - input.quantity) <= TOLERANCE &&
        Math.abs(decimalToNumberOrZero(layer.batch.unitCost) - input.unitCostBefore) <= TOLERANCE,
    );
  if (!moved) return deltas;

  await tx.stockBatch.update({
    where: { id: moved.batch.id },
    data: {
      unitCost: input.unitCostAfter,
      totalCost: decimalToNumberOrZero(moved.batch.quantityReceived) * input.unitCostAfter,
    },
  });

  const links = await tx.transactionBatch.findMany({
    where: { batchId: moved.batch.id, transaction: { type: { not: 'REVERSAL' } } },
    include: { transaction: { select: { type: true } } },
  });
  for (const link of links) {
    const quantity = decimalToNumberOrZero(link.quantityFromBatch);
    const costAmount = quantity * input.unitCostAfter;
    await tx.transactionBatch.update({
      where: { id: link.id },
      data: { unitCost: input.unitCostAfter, costAmount },
    });
    add(link.transactionId, costAmount - decimalToNumberOrZero(link.costAmount));

    if (link.transaction.type !== 'TRANSFER_OUT') continue;
    const further = await repriceMovedLayer(tx, {
      companyId: input.companyId,
      transferOutId: link.transactionId,
      sourceBatchId: moved.batch.id,
      quantity,
      unitCostBefore: decimalToNumberOrZero(link.unitCost),
      unitCostAfter: input.unitCostAfter,
    });
    for (const [transactionId, delta] of further) add(transactionId, delta);
  }
  return deltas;
}
