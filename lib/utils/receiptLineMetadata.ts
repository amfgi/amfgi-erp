import type { Prisma } from '@prisma/client';

export const STOCK_BATCH_RECEIPT_LINE_META_KEY = 'receiptLine';

export interface ReceiptLineDisplayMetadata {
  quantityUomId: string | null;
  displayQuantity: number | null;
  displayUnitCost: number | null;
  /** Unit cost as typed, when the bill is in another currency. displayUnitCost is the default currency one. */
  currencyUnitCost: number | null;
  billQuantity: number | null;
  inventoryValue: number | null;
  revalue: number | null;
  prepaidDebit: number | null;
  prepaidCredit: number | null;
  unbilledDebit: number | null;
  unbilledCredit: number | null;
}

export interface StockBatchReceiptLineMetaInput {
  quantityUomId?: string | null;
  displayQuantity: number;
  displayUnitCost?: number | null;
  currencyUnitCost?: number | null;
  billQuantity?: number | null;
  inventoryValue?: number | null;
  revalue?: number | null;
  prepaidDebit?: number | null;
  prepaidCredit?: number | null;
  unbilledDebit?: number | null;
  unbilledCredit?: number | null;
}

const EMPTY_METADATA: ReceiptLineDisplayMetadata = {
  quantityUomId: null,
  displayQuantity: null,
  displayUnitCost: null,
  currencyUnitCost: null,
  billQuantity: null,
  inventoryValue: null,
  revalue: null,
  prepaidDebit: null,
  prepaidCredit: null,
  unbilledDebit: null,
  unbilledCredit: null,
};

export function parseReceiptLineMetadata(meta: unknown): ReceiptLineDisplayMetadata {
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) {
    return EMPTY_METADATA;
  }

  const receiptLine = (meta as Record<string, unknown>)[STOCK_BATCH_RECEIPT_LINE_META_KEY];
  if (!receiptLine || typeof receiptLine !== 'object' || Array.isArray(receiptLine)) {
    return EMPTY_METADATA;
  }

  const row = receiptLine as Record<string, unknown>;
  const quantityUomId =
    typeof row.quantityUomId === 'string' && row.quantityUomId.trim()
      ? row.quantityUomId.trim()
      : null;
  const displayQuantity =
    typeof row.displayQuantity === 'number' && Number.isFinite(row.displayQuantity)
      ? row.displayQuantity
      : null;
  const displayUnitCost =
    typeof row.displayUnitCost === 'number' && Number.isFinite(row.displayUnitCost)
      ? row.displayUnitCost
      : null;
  const numberOrNull = (value: unknown) =>
    typeof value === 'number' && Number.isFinite(value) ? value : null;

  return {
    quantityUomId,
    displayQuantity,
    displayUnitCost,
    currencyUnitCost: numberOrNull(row.currencyUnitCost),
    billQuantity: numberOrNull(row.billQuantity),
    inventoryValue: numberOrNull(row.inventoryValue),
    revalue: numberOrNull(row.revalue),
    prepaidDebit: numberOrNull(row.prepaidDebit),
    prepaidCredit: numberOrNull(row.prepaidCredit),
    unbilledDebit: numberOrNull(row.unbilledDebit),
    unbilledCredit: numberOrNull(row.unbilledCredit),
  };
}

export function buildStockBatchReceiptLineMeta(
  input: StockBatchReceiptLineMetaInput
): Prisma.InputJsonValue | undefined {
  const quantityUomId = input.quantityUomId?.trim() || undefined;
  const hasQty = Number.isFinite(input.displayQuantity);
  const hasCost =
    input.displayUnitCost != null && Number.isFinite(input.displayUnitCost);

  if (!quantityUomId && !hasQty && !hasCost) return undefined;

  const receiptLine: Record<string, string | number> = {};
  if (quantityUomId) receiptLine.quantityUomId = quantityUomId;
  if (hasQty) receiptLine.displayQuantity = input.displayQuantity;
  if (hasCost) receiptLine.displayUnitCost = input.displayUnitCost as number;
  const optionalNumber = (key: string, value: number | null | undefined) => {
    if (value != null && Number.isFinite(value)) receiptLine[key] = value;
  };
  optionalNumber('currencyUnitCost', input.currencyUnitCost);
  optionalNumber('billQuantity', input.billQuantity);
  optionalNumber('inventoryValue', input.inventoryValue);
  optionalNumber('revalue', input.revalue);
  optionalNumber('prepaidDebit', input.prepaidDebit);
  optionalNumber('prepaidCredit', input.prepaidCredit);
  optionalNumber('unbilledDebit', input.unbilledDebit);
  optionalNumber('unbilledCredit', input.unbilledCredit);

  return { [STOCK_BATCH_RECEIPT_LINE_META_KEY]: receiptLine };
}
