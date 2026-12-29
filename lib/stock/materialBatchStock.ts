import { materialStockValue, splitFils } from '@/lib/accounting/stockLedger';
import { isWarehouseTransferReceiptNumber } from '@/lib/stock/warehouseTransferConstants';
import { isNonStock } from '@/lib/materials/nonStock';
import { roundStockQty } from '@/lib/utils/decimal';

export type MaterialBatchInput = {
  id: string;
  batchNumber: string;
  warehouseId: string | null;
  warehouseName: string | null;
  quantityAvailable: number;
  unitCost: number;
  receiptNumber: string | null;
  supplierName: string | null;
  transfer: { id: string; transferNumber: string } | null;
  receivedDate: Date;
  createdAt: Date;
};

export type MaterialBatchStockRow = {
  id: string;
  receivedDate: string | null;
  source: string;
  href: string | null;
  supplierName: string | null;
  warehouseName: string | null;
  quantity: number;
  unitCost: number;
  value: number;
};

export type MaterialBatchStock = {
  rows: MaterialBatchStockRow[];
  /** Stock on hand that no batch holds, at the material's unit cost. Below zero when more went out than the batches had. */
  unbatched: { quantity: number; unitCost: number; value: number } | null;
  quantity: number;
  value: number;
};

export function batchSource(batch: MaterialBatchInput): Pick<MaterialBatchStockRow, 'source' | 'href' | 'supplierName'> {
  if (batch.transfer) {
    return {
      source: `Transfer ${batch.transfer.transferNumber}`,
      href: `/stock/warehouse-transfers/${batch.transfer.id}`,
      supplierName: batch.supplierName,
    };
  }
  const receipt = batch.receiptNumber;
  if (!receipt) return { source: batch.supplierName || batch.batchNumber, href: null, supplierName: null };
  // Stock moved between warehouses or companies has a number of its own, not a goods receipt to open.
  const moved = isWarehouseTransferReceiptNumber(receipt) || receipt.startsWith('XFER-');
  return {
    source: moved ? receipt : `Receipt ${receipt}`,
    href: moved ? null : `/stock/goods-receipt/receive?view=${encodeURIComponent(receipt)}`,
    supplierName: batch.supplierName,
  };
}

/** An opening batch made by the system has a stand-in date. */
export function batchReceivedDate(batch: Pick<MaterialBatchInput, 'batchNumber' | 'receivedDate'>): string | null {
  return batch.batchNumber.startsWith('OPENING-') ? null : batch.receivedDate.toISOString();
}

/** The same order as FIFO_BATCH_ORDER. */
export function compareFifoBatches(left: MaterialBatchInput, right: MaterialBatchInput): number {
  return (
    left.receivedDate.getTime() - right.receivedDate.getTime() ||
    left.createdAt.getTime() - right.createdAt.getTime() ||
    left.id.localeCompare(right.id)
  );
}

/**
 * The batches that still hold stock, in the order dispatch takes them: oldest first inside each warehouse.
 * Adds up to the stock on hand and to the stock value of the material, which is zero for Non-Stock.
 */
export function materialBatchStock(input: {
  stockType: string;
  currentStock: number;
  unitCost: number;
  batches: MaterialBatchInput[];
}): MaterialBatchStock {
  const open = input.batches
    .filter((batch) => batch.quantityAvailable !== 0)
    .sort(
      (left, right) =>
        (left.warehouseName ?? '').localeCompare(right.warehouseName ?? '') ||
        (left.warehouseId ?? '').localeCompare(right.warehouseId ?? '') ||
        compareFifoBatches(left, right),
    );
  const rest = roundStockQty(input.currentStock - open.reduce((sum, batch) => sum + batch.quantityAvailable, 0));
  const valued = !isNonStock(input.stockType);
  const totalFils = valued ? Math.round(materialStockValue({ ...input, batches: open }) * 100) : 0;
  // Rounded so that the rows add up to the total that is shown.
  const shares = splitFils(totalFils, [
    ...open.map((batch) => ({ amount: valued ? batch.quantityAvailable * batch.unitCost : 0 })),
    ...(rest !== 0 ? [{ amount: valued ? rest * input.unitCost : 0 }] : []),
  ]);

  return {
    rows: open.map((batch, index) => ({
      id: batch.id,
      receivedDate: batchReceivedDate(batch),
      ...batchSource(batch),
      warehouseName: batch.warehouseName,
      quantity: batch.quantityAvailable,
      unitCost: batch.unitCost,
      value: shares[index].fils / 100,
    })),
    unbatched: rest !== 0 ? { quantity: rest, unitCost: input.unitCost, value: shares[open.length].fils / 100 } : null,
    quantity: roundStockQty(input.currentStock),
    value: totalFils / 100,
  };
}
