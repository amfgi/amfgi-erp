import { Prisma } from '@prisma/client';

import { AccountingError } from '@/lib/accounting/service';
import {
  emptyBillState,
  laterReceiptUsedPrepaid,
  settleReceiptLine,
  type LpoBillState,
} from '@/lib/stock/lpoBalance';
import { decimalToNumberOrZero } from '@/lib/utils/decimal';
import { resolveFactorToBase } from '@/lib/utils/materialUomDb';
import { parseReceiptCancellationMetadata } from '@/lib/utils/receiptCancellation';
import {
  buildStockBatchReceiptHeaderMeta,
  mergeStockBatchReceiptMeta,
  parseReceiptHeaderMetadata,
} from '@/lib/utils/receiptHeaderMetadata';
import {
  buildStockBatchReceiptLineMeta,
  parseReceiptLineMetadata,
} from '@/lib/utils/receiptLineMetadata';

type Tx = Prisma.TransactionClient;

const LATER_PREPAID_MESSAGE =
  'A later receipt already received goods that were billed on this receipt. Cancel that later receipt first.';

type PriorRow = {
  id: string;
  materialId: string;
  receiptNumber: string | null;
  quantityReceived: Prisma.Decimal;
  unitCost: Prisma.Decimal;
  totalCost: Prisma.Decimal;
  notes: string | null;
  meta: Prisma.JsonValue;
  createdAt: Date;
};

function headerFromBatch(meta: Prisma.JsonValue) {
  return parseReceiptHeaderMetadata(meta);
}

async function priorRows(tx: Tx, companyId: string, localPurchaseOrderId: string): Promise<PriorRow[]> {
  return tx.stockBatch.findMany({
    where: {
      companyId,
      meta: {
        path: ['receiptHeader', 'localPurchaseOrderId'],
        equals: localPurchaseOrderId,
      },
    },
    select: {
      id: true,
      materialId: true,
      receiptNumber: true,
      quantityReceived: true,
      unitCost: true,
      totalCost: true,
      notes: true,
      meta: true,
      createdAt: true,
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
}

async function foldRows(
  tx: Tx,
  rows: PriorRow[],
  materialId: string,
  targetFactor: number,
  excludeReceiptNumber: string,
): Promise<LpoBillState> {
  let state = emptyBillState();
  for (const row of rows) {
    if (row.materialId !== materialId) continue;
    if ((row.receiptNumber ?? '') === excludeReceiptNumber) continue;
    if (parseReceiptCancellationMetadata(row.notes).isCancelled) continue;
    const line = parseReceiptLineMetadata(row.meta);
    const priorFactor = await resolveFactorToBase(tx, row.materialId, line.quantityUomId);
    const baseReceived = decimalToNumberOrZero(row.quantityReceived);
    const received = targetFactor > 0 ? baseReceived / targetFactor : baseReceived;
    const billBase = line.billQuantity == null ? baseReceived : line.billQuantity * priorFactor;
    const bill = targetFactor > 0 ? billBase / targetFactor : billBase;
    const costPerBase = line.displayUnitCost != null
      ? (priorFactor > 0 ? line.displayUnitCost / priorFactor : line.displayUnitCost)
      : decimalToNumberOrZero(row.unitCost);
    const unitCost = costPerBase * (targetFactor > 0 ? targetFactor : 1);
    state = settleReceiptLine(state, { receivedQty: received, billQty: bill, unitCost }).next;
  }
  return state;
}

export async function recomputeReceiptSettlement(tx: Tx, companyId: string, receiptNumber: string): Promise<void> {
  const batches = await tx.stockBatch.findMany({
    where: { companyId, receiptNumber },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  const running = new Map<string, LpoBillState>();
  const priorCache = new Map<string, PriorRow[]>();

  for (const batch of batches) {
    if (parseReceiptCancellationMetadata(batch.notes).isCancelled) continue;
    const header = headerFromBatch(batch.meta);
    const line = parseReceiptLineMetadata(batch.meta);
    const factor = await resolveFactorToBase(tx, batch.materialId, line.quantityUomId);
    const baseReceived = decimalToNumberOrZero(batch.quantityReceived);
    const received = line.displayQuantity ?? (factor > 0 ? baseReceived / factor : baseReceived);
    const bill = line.billQuantity ?? received;
    const unitCost = line.displayUnitCost ?? decimalToNumberOrZero(batch.unitCost) * (factor > 0 ? factor : 1);
    const stateKey = `${batch.materialId}:${line.quantityUomId ?? ''}`;
    let state = running.get(stateKey);
    if (!state) {
      if (header.localPurchaseOrderId) {
        let rows = priorCache.get(header.localPurchaseOrderId);
        if (!rows) {
          rows = await priorRows(tx, companyId, header.localPurchaseOrderId);
          priorCache.set(header.localPurchaseOrderId, rows);
        }
        state = await foldRows(tx, rows, batch.materialId, factor, receiptNumber);
      } else {
        state = emptyBillState();
      }
    }
    const settlement = settleReceiptLine(state, { receivedQty: received, billQty: bill, unitCost });
    running.set(stateKey, settlement.next);

    for (const revalue of settlement.revalueByBatch) {
      const prior = await tx.stockBatch.findFirst({
        where: { id: revalue.batchId, companyId },
        select: { quantityReceived: true, totalCost: true },
      });
      if (!prior) continue;
      const qty = decimalToNumberOrZero(prior.quantityReceived);
      const total = decimalToNumberOrZero(prior.totalCost) + revalue.amount;
      await tx.stockBatch.update({
        where: { id: revalue.batchId },
        data: {
          totalCost: total,
          unitCost: qty > 0 ? total / qty : 0,
        },
      });
    }

    const stockUnitCost = baseReceived > 0 ? settlement.stockValue / baseReceived : 0;
    const lineMeta = buildStockBatchReceiptLineMeta({
      quantityUomId: line.quantityUomId,
      displayQuantity: received,
      displayUnitCost: unitCost,
      currencyUnitCost: line.currencyUnitCost,
      billQuantity: bill,
      inventoryValue: settlement.stockValue,
      revalue: settlement.revalue,
      prepaidDebit: settlement.prepaidDebit,
      prepaidCredit: settlement.prepaidCredit,
      unbilledDebit: settlement.unbilledDebit,
      unbilledCredit: settlement.unbilledCredit,
    });
    const headerMeta = buildStockBatchReceiptHeaderMeta(header);
    await tx.stockBatch.update({
      where: { id: batch.id },
      data: {
        totalCost: settlement.stockValue,
        unitCost: stockUnitCost,
        meta: mergeStockBatchReceiptMeta(lineMeta, headerMeta),
      },
    });
  }
}

export async function assertReceiptPrepaidNotUsedLater(
  tx: Tx,
  companyId: string,
  receiptNumber: string,
): Promise<void> {
  const own = await tx.stockBatch.findMany({
    where: { companyId, receiptNumber },
    select: { meta: true },
  });
  const lpoId = own
    .map((batch) => parseReceiptHeaderMetadata(batch.meta).localPurchaseOrderId)
    .find((id): id is string => Boolean(id));
  if (!lpoId) return;

  const rows = await priorRows(tx, companyId, lpoId);
  const events = [];
  for (const row of rows) {
    const line = parseReceiptLineMetadata(row.meta);
    const factor = await resolveFactorToBase(tx, row.materialId, line.quantityUomId);
    const baseReceived = decimalToNumberOrZero(row.quantityReceived);
    const bill = line.billQuantity == null ? baseReceived : line.billQuantity * factor;
    events.push({
      receiptNumber: row.receiptNumber ?? '',
      materialId: row.materialId,
      receivedQty: baseReceived,
      billQty: bill,
      unitCost: 1,
      at: row.createdAt.getTime(),
      cancelled: parseReceiptCancellationMetadata(row.notes).isCancelled,
    });
  }
  if (laterReceiptUsedPrepaid({ receiptNumber, events })) {
    throw new AccountingError(LATER_PREPAID_MESSAGE, 409);
  }
}
