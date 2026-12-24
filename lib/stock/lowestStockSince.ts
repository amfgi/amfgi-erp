import type { Prisma } from '@prisma/client';
import {
  asOfWarehouseStock,
  dubaiToday,
  endOfDubaiDay,
  type AsOfMovement,
  type AsOfReceiptAnchor,
} from '@/lib/stock/asOfStock';
import { decimalToNumberOrZero } from '@/lib/utils/decimal';

type Tx = Prisma.TransactionClient;

export type LowestStock = { quantity: number; day: string };

/**
 * The least stock a warehouse had on any day from `day` until yesterday, worked out the same way as the
 * inventory report of a past date. More than this cannot leave on `day` without a past balance going below zero.
 */
export async function lowestStockSince(
  tx: Tx,
  input: { companyId: string; warehouseId: string; materialIds: string[]; day: string },
): Promise<Map<string, LowestStock>> {
  const { companyId, warehouseId, day } = input;
  const today = dubaiToday();
  const cutoff = endOfDubaiDay(day);
  const lowest = new Map<string, LowestStock>();
  if (!cutoff || day >= today) return lowest;

  const materialId = { in: input.materialIds };
  const company = await tx.company.findUnique({
    where: { id: companyId },
    select: { stockFallbackWarehouseId: true },
  });
  const stocks = await tx.materialWarehouseStock.findMany({
    where: { companyId, warehouseId, materialId },
    select: { materialId: true, warehouseId: true, currentStock: true },
  });
  const transactions = await tx.transaction.findMany({
    where: { companyId, materialId, date: { gt: cutoff } },
    select: { materialId: true, warehouseId: true, type: true, quantity: true, date: true, notes: true },
  });
  const batches = await tx.stockBatch.findMany({
    where: { companyId, materialId },
    select: {
      materialId: true,
      warehouseId: true,
      quantityReceived: true,
      receivedDate: true,
      receiptNumber: true,
      notes: true,
    },
  });

  const fallbackWarehouseId = company?.stockFallbackWarehouseId ?? null;
  const movements: AsOfMovement[] = transactions.map((row) => ({
    ...row,
    quantity: decimalToNumberOrZero(row.quantity),
  }));
  const receiptAnchors = batches.flatMap((batch): AsOfReceiptAnchor[] => {
    const anchorWarehouseId = batch.warehouseId || fallbackWarehouseId;
    return batch.receiptNumber && anchorWarehouseId
      ? [{ ...batch, receiptNumber: batch.receiptNumber, warehouseId: anchorWarehouseId }]
      : [];
  });

  // The balance only changes on days when something moved.
  const days = new Set([day]);
  for (const date of [...movements.map((row) => row.date), ...batches.map((row) => row.receivedDate)]) {
    const moved = dubaiToday(date);
    if (moved > day && moved < today) days.add(moved);
  }

  for (const current of [...days].sort()) {
    const balances = asOfWarehouseStock({
      live: stocks.map((row) => ({ ...row, quantity: decimalToNumberOrZero(row.currentStock) })),
      movements,
      receiptAnchors,
      openingBatches: batches.map((batch) => ({
        ...batch,
        quantityReceived: decimalToNumberOrZero(batch.quantityReceived),
      })),
      fallbackWarehouseId,
      cutoff: endOfDubaiDay(current)!,
    });
    const here = new Map(
      balances.filter((row) => row.warehouseId === warehouseId).map((row) => [row.materialId, row.quantity]),
    );
    for (const id of input.materialIds) {
      const quantity = here.get(id) ?? 0;
      const known = lowest.get(id);
      if (!known || quantity < known.quantity) lowest.set(id, { quantity, day: current });
    }
  }
  return lowest;
}
