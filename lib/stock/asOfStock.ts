import { receiptNumberFromPriceLogNote } from '@/lib/utils/priceLogNotes';

export type AsOfMovementType =
  | 'STOCK_IN'
  | 'STOCK_OUT'
  | 'RETURN'
  | 'TRANSFER_IN'
  | 'TRANSFER_OUT'
  | 'REVERSAL'
  | 'ADJUSTMENT';

export type AsOfMovement = {
  materialId: string;
  warehouseId: string | null;
  type: AsOfMovementType;
  quantity: number;
  date: Date;
  notes: string | null;
};

export type AsOfReceiptAnchor = {
  receiptNumber: string;
  materialId: string;
  warehouseId: string;
  receivedDate: Date;
};

export type AsOfOpeningBatch = {
  materialId: string;
  warehouseId: string | null;
  quantityReceived: number;
  receivedDate: Date;
  notes: string | null;
};

export type AsOfLiveQty = {
  materialId: string;
  warehouseId: string;
  quantity: number;
};

const RECEIPT_REVERSAL_NOTE = /^(?:Receipt cancellation|Receipt adjustment) for (.+?) - batch /;

export function dubaiToday(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dubai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export function endOfDubaiDay(isoDate: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
    return null;
  }
  return new Date(Date.UTC(year, month - 1, day, 19, 59, 59, 999));
}

export function lastCalendarDay(yearMonth: string): string | null {
  const match = /^(\d{4})-(\d{2})$/.exec(yearMonth);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) return null;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${match[1]}-${match[2]}-${String(last).padStart(2, '0')}`;
}

export function pastStockOnDate(input: {
  mode: 'date' | 'month' | 'range';
  date: string;
  month: string;
  from: string;
  to: string;
  today: string;
}): string | null {
  let day: string | null = null;
  if (input.mode === 'date') {
    day = endOfDubaiDay(input.date) ? input.date : null;
  } else if (input.mode === 'month') {
    day = lastCalendarDay(input.month);
  } else {
    if (!endOfDubaiDay(input.to)) return null;
    if (input.from && endOfDubaiDay(input.from) && input.from > input.to) return null;
    day = input.to;
  }
  if (!day || !endOfDubaiDay(day)) return null;
  if (day >= input.today) return null;
  return day;
}

function roundQty(value: number) {
  const rounded = Number(value.toFixed(3));
  return rounded === 0 ? 0 : rounded;
}

function stockKey(materialId: string, warehouseId: string) {
  return `${materialId}\0${warehouseId}`;
}

function signedEffect(movement: AsOfMovement): number | null {
  const notes = movement.notes ?? '';
  if (movement.type === 'REVERSAL' && notes.startsWith('Reversal of')) return null;
  if (movement.type === 'STOCK_IN' || movement.type === 'RETURN' || movement.type === 'TRANSFER_IN') {
    return movement.quantity;
  }
  if (movement.type === 'STOCK_OUT' || movement.type === 'TRANSFER_OUT') return -movement.quantity;
  if (movement.type === 'ADJUSTMENT') return movement.quantity;
  if (movement.type === 'REVERSAL') return -movement.quantity;
  return null;
}

function receiptNumberFromReversal(notes: string | null): string | null {
  const match = RECEIPT_REVERSAL_NOTE.exec(notes ?? '');
  const receiptNumber = match?.[1]?.trim();
  return receiptNumber || null;
}

function countsAsOpening(notes: string | null) {
  const text = (notes ?? '').trim();
  if (text.startsWith('Auto-created opening balance')) return false;
  return text === 'Created on material setup' || text === 'Created from bulk import';
}

function earliestAnchors(anchors: AsOfReceiptAnchor[]) {
  const byKey = new Map<string, AsOfReceiptAnchor>();
  for (const anchor of anchors) {
    const key = stockKey(anchor.materialId, anchor.warehouseId) + `\0${anchor.receiptNumber}`;
    const existing = byKey.get(key);
    if (!existing || anchor.receivedDate.getTime() < existing.receivedDate.getTime()) {
      byKey.set(key, anchor);
    }
  }
  return byKey;
}

export function asOfWarehouseStock(input: {
  live: AsOfLiveQty[];
  movements: AsOfMovement[];
  receiptAnchors: AsOfReceiptAnchor[];
  openingBatches: AsOfOpeningBatch[];
  fallbackWarehouseId: string | null;
  cutoff: Date;
}): Array<{ materialId: string; warehouseId: string; quantity: number }> {
  const totals = new Map<string, number>();
  const add = (materialId: string, warehouseId: string, delta: number) => {
    const key = stockKey(materialId, warehouseId);
    totals.set(key, (totals.get(key) ?? 0) + delta);
  };

  for (const row of input.live) {
    if (!row.warehouseId) continue;
    add(row.materialId, row.warehouseId, row.quantity);
  }

  const anchors = earliestAnchors(input.receiptAnchors);
  const cutoffMs = input.cutoff.getTime();

  for (const movement of input.movements) {
    const effect = signedEffect(movement);
    if (effect == null) continue;
    let warehouseId = movement.warehouseId || input.fallbackWarehouseId;
    let effectiveDate = movement.date;
    if (movement.type === 'REVERSAL') {
      const receiptNumber = receiptNumberFromReversal(movement.notes);
      if (receiptNumber && warehouseId) {
        const anchor = anchors.get(stockKey(movement.materialId, warehouseId) + `\0${receiptNumber}`);
        if (anchor) {
          warehouseId = anchor.warehouseId;
          effectiveDate = anchor.receivedDate;
        }
      }
    }
    if (!warehouseId) continue;
    if (effectiveDate.getTime() > cutoffMs) add(movement.materialId, warehouseId, -effect);
  }

  for (const batch of input.openingBatches) {
    if (!countsAsOpening(batch.notes)) continue;
    const warehouseId = batch.warehouseId || input.fallbackWarehouseId;
    if (!warehouseId) continue;
    if (batch.receivedDate.getTime() > cutoffMs) {
      add(batch.materialId, warehouseId, -batch.quantityReceived);
    }
  }

  const rows: Array<{ materialId: string; warehouseId: string; quantity: number }> = [];
  for (const [key, quantity] of totals) {
    const rounded = roundQty(quantity);
    if (rounded === 0) continue;
    const [materialId, warehouseId] = key.split('\0');
    rows.push({ materialId, warehouseId, quantity: rounded });
  }
  return rows;
}

export function selectHistoricalPrice(input: {
  lastPurchase: number | null;
  logs: Array<{ currentPrice: number; notes: string | null }>;
  cancelledReceipts: ReadonlySet<string>;
  currentUnitCost: number;
}): { unitCost: number; lastPurchasePrice: number | null } {
  if (input.lastPurchase != null) {
    return { unitCost: input.lastPurchase, lastPurchasePrice: input.lastPurchase };
  }
  for (const log of input.logs) {
    const receiptNumber = receiptNumberFromPriceLogNote(log.notes);
    if (receiptNumber && input.cancelledReceipts.has(receiptNumber)) continue;
    return { unitCost: log.currentPrice, lastPurchasePrice: null };
  }
  return { unitCost: input.currentUnitCost, lastPurchasePrice: null };
}
