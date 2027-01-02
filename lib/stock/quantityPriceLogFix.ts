import { decimalEqualsNullable } from '@/lib/utils/decimal';
import { receiptNumberFromPriceLogNote } from '@/lib/utils/priceLogNotes';

export type QuantityPriceBatch = {
  companyId: string;
  materialId: string;
  receiptNumber: string;
  quantityReceived: number;
  unitCost: number;
  displayQuantity: number | null;
  notes: string | null;
};

export type QuantityPriceLog = {
  id: string;
  companyId: string;
  materialId: string;
  previousPrice: number;
  currentPrice: number;
  notes: string | null;
  timestamp: Date;
};

export type PriceAmountChange = {
  logId: string;
  companyId: string;
  materialId: string;
  receiptNumber: string | null;
  field: 'currentPrice' | 'previousPrice';
  from: number;
  to: number;
};

export type PriceAmountSkip = {
  logId: string;
  companyId: string;
  materialId: string;
  receiptNumber: string;
  reason: 'no-batch' | 'later-edit' | 'unit-cost-disagreement' | 'quantity-mismatch';
};

export function sameStoredAmount(left: number, right: number) {
  return decimalEqualsNullable(left, right);
}

export function groupPriceColumnUpdates(changes: PriceAmountChange[]) {
  const byLog = new Map<string, { currentPrice?: number; previousPrice?: number }>();
  for (const change of changes) {
    const update = byLog.get(change.logId) ?? {};
    update[change.field] = change.to;
    byLog.set(change.logId, update);
  }
  return byLog;
}

function lineQuantity(batch: QuantityPriceBatch) {
  return batch.displayQuantity != null ? batch.displayQuantity : batch.quantityReceived;
}

function batchWasRewritten(notes: string | null) {
  const text = notes ?? '';
  return (
    text.includes('[RECEIPT_ADJUSTED_AT:') ||
    text.includes('[RECEIPT_CORRECTED_AT:') ||
    text.includes('[GRN-CORRECTION:')
  );
}

function compareLogs(left: QuantityPriceLog, right: QuantityPriceLog) {
  const timeDelta = left.timestamp.getTime() - right.timestamp.getTime();
  if (timeDelta !== 0) return timeDelta;
  return left.id.localeCompare(right.id);
}

export function planQuantityPriceFixes(
  logs: QuantityPriceLog[],
  batches: QuantityPriceBatch[]
): { changes: PriceAmountChange[]; skips: PriceAmountSkip[] } {
  const batchesByReceipt = new Map<string, QuantityPriceBatch[]>();
  for (const batch of batches) {
    const key = `${batch.companyId}\0${batch.materialId}\0${batch.receiptNumber}`;
    const bucket = batchesByReceipt.get(key) ?? [];
    bucket.push(batch);
    batchesByReceipt.set(key, bucket);
  }

  const logsByMaterial = new Map<string, QuantityPriceLog[]>();
  for (const log of logs) {
    const key = `${log.companyId}\0${log.materialId}`;
    const bucket = logsByMaterial.get(key) ?? [];
    bucket.push(log);
    logsByMaterial.set(key, bucket);
  }

  const changes: PriceAmountChange[] = [];
  const skips: PriceAmountSkip[] = [];
  const currentFixByLogId = new Map<string, { from: number; to: number }>();

  for (const materialLogs of logsByMaterial.values()) {
    materialLogs.sort(compareLogs);
    for (const log of materialLogs) {
      const receiptNumber = receiptNumberFromPriceLogNote(log.notes);
      if (!receiptNumber) continue;
      const receiptBatches =
        batchesByReceipt.get(`${log.companyId}\0${log.materialId}\0${receiptNumber}`) ?? [];
      if (receiptBatches.length === 0) {
        skips.push({
          logId: log.id,
          companyId: log.companyId,
          materialId: log.materialId,
          receiptNumber,
          reason: 'no-batch',
        });
        continue;
      }
      if (receiptBatches.some((batch) => batchWasRewritten(batch.notes))) {
        skips.push({
          logId: log.id,
          companyId: log.companyId,
          materialId: log.materialId,
          receiptNumber,
          reason: 'later-edit',
        });
        continue;
      }
      const unitCost = receiptBatches[0].unitCost;
      if (receiptBatches.some((batch) => !sameStoredAmount(batch.unitCost, unitCost))) {
        skips.push({
          logId: log.id,
          companyId: log.companyId,
          materialId: log.materialId,
          receiptNumber,
          reason: 'unit-cost-disagreement',
        });
        continue;
      }
      if (sameStoredAmount(log.currentPrice, unitCost)) continue;
      const quantityMatches = receiptBatches.some((batch) =>
        sameStoredAmount(log.currentPrice, lineQuantity(batch))
      );
      if (!quantityMatches) {
        skips.push({
          logId: log.id,
          companyId: log.companyId,
          materialId: log.materialId,
          receiptNumber,
          reason: 'quantity-mismatch',
        });
        continue;
      }
      changes.push({
        logId: log.id,
        companyId: log.companyId,
        materialId: log.materialId,
        receiptNumber,
        field: 'currentPrice',
        from: log.currentPrice,
        to: unitCost,
      });
      currentFixByLogId.set(log.id, { from: log.currentPrice, to: unitCost });
    }

    for (let index = 0; index < materialLogs.length - 1; index += 1) {
      const fix = currentFixByLogId.get(materialLogs[index].id);
      if (!fix) continue;
      const next = materialLogs[index + 1];
      if (!sameStoredAmount(next.previousPrice, fix.from)) continue;
      if (sameStoredAmount(next.previousPrice, fix.to)) continue;
      changes.push({
        logId: next.id,
        companyId: next.companyId,
        materialId: next.materialId,
        receiptNumber: receiptNumberFromPriceLogNote(next.notes),
        field: 'previousPrice',
        from: next.previousPrice,
        to: fix.to,
      });
    }
  }

  return { changes, skips };
}
