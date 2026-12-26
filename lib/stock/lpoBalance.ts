export const LPO_QTY_TOLERANCE = 0.0005;

export type LpoBalanceOrderLine = {
  materialId: string;
  orderedQty: number;
};

export type LpoReceivedSlice = {
  materialId: string;
  quantity: number;
  receiptNumber: string;
  cancelled: boolean;
};

export type LpoLineBalance = {
  materialId: string;
  orderedQty: number;
  receivedQty: number;
  openQty: number;
  filled: boolean;
};

export function summarizeLpoLines(
  orders: LpoBalanceOrderLine[],
  received: LpoReceivedSlice[],
  excludeReceiptNumber?: string | null,
): { lines: LpoLineBalance[]; filled: boolean } {
  const receivedByMaterial = new Map<string, number>();
  const skipReceipt = excludeReceiptNumber?.trim() || '';
  for (const slice of received) {
    if (slice.cancelled) continue;
    if (skipReceipt && slice.receiptNumber === skipReceipt) continue;
    receivedByMaterial.set(slice.materialId, (receivedByMaterial.get(slice.materialId) ?? 0) + slice.quantity);
  }

  const lines = orders.map((order) => {
    const receivedQty = receivedByMaterial.get(order.materialId) ?? 0;
    const filled = receivedQty + LPO_QTY_TOLERANCE >= order.orderedQty;
    const openQty = filled ? 0 : Math.max(0, order.orderedQty - receivedQty);
    return {
      materialId: order.materialId,
      orderedQty: order.orderedQty,
      receivedQty,
      openQty,
      filled,
    };
  });

  return {
    lines,
    filled: lines.length > 0 && lines.every((line) => line.filled),
  };
}

export type LpoChangeLine = {
  materialId: string;
  quantity: number;
  quantityUomId: string | null;
};

/**
 * What stops an edit of an LPO that is part received, or null. A receipt finds its LPO line by material
 * and counts in the line's unit, so a received material keeps its line and unit, and its quantity
 * does not go below what was received or billed.
 */
export function lpoChangeProblem(
  current: Array<LpoChangeLine & { materialName: string }>,
  next: LpoChangeLine[],
  usedQty: (materialId: string) => number,
): string | null {
  for (const line of current) {
    const used = usedQty(line.materialId);
    if (used <= LPO_QTY_TOLERANCE) continue;
    const changed = next.find((row) => row.materialId === line.materialId);
    if (!changed) return `${line.materialName} is already on a goods receipt, so it cannot be removed`;
    if ((changed.quantityUomId ?? null) !== (line.quantityUomId ?? null)) {
      return `${line.materialName} is already on a goods receipt, so its unit cannot change`;
    }
    // A line received above its quantity may stay as it was.
    const lowest = Math.min(used, line.quantity);
    if (changed.quantity + LPO_QTY_TOLERANCE < lowest) {
      return `${line.materialName} cannot go below ${Number(lowest.toFixed(3))}, the quantity already received or billed`;
    }
  }
  return null;
}

export type LpoReceiptLineMark = {
  qty: boolean;
  short: boolean;
  unitCost: boolean;
  uom: boolean;
  extra: boolean;
};

export function initialBillQty(orderedQty: number, previouslyBilled: number): number {
  return Math.max(0, orderedQty - previouslyBilled);
}

/** Bill quantity follows received quantity. It includes only goods that are not already billed, and it falls when received quantity falls. */
export function raisedBillQty(input: {
  previouslyReceived: number;
  previouslyBilled: number;
  receivedQty: number;
}): number {
  return Math.max(0, input.previouslyReceived + input.receivedQty - input.previouslyBilled);
}

export type BillCostLayer = {
  qty: number;
  unitCost: number;
  batchId?: string;
};

export type LpoBillState = {
  prepaid: BillCostLayer[];
  unbilled: BillCostLayer[];
};

export function emptyBillState(): LpoBillState {
  return { prepaid: [], unbilled: [] };
}

export type ReceiptLineSettlement = {
  /** Value of the units received on this line. */
  stockValue: number;
  /** Invoice-price difference on units that were received earlier and are billed now. */
  revalue: number;
  billSubtotal: number;
  prepaidDebit: number;
  prepaidCredit: number;
  prepaidRelievedQty: number;
  unbilledDebit: number;
  unbilledCredit: number;
  /** Prior batches whose unbilled stock was invoiced at a different price, and the value to add. */
  revalueByBatch: Array<{ batchId: string; amount: number }>;
  next: LpoBillState;
};

function cloneState(state: LpoBillState): LpoBillState {
  return {
    prepaid: state.prepaid.map((layer) => ({ ...layer })),
    unbilled: state.unbilled.map((layer) => ({ ...layer })),
  };
}

function consumeLayers(layers: BillCostLayer[], qty: number): {
  qty: number;
  value: number;
  taken: Array<{ batchId?: string; qty: number; value: number }>;
} {
  let left = Math.max(0, qty);
  let value = 0;
  let takenQty = 0;
  const taken: Array<{ batchId?: string; qty: number; value: number }> = [];
  for (const layer of layers) {
    if (left <= LPO_QTY_TOLERANCE) break;
    const take = Math.min(layer.qty, left);
    if (take <= LPO_QTY_TOLERANCE) continue;
    const takeValue = take * layer.unitCost;
    layer.qty -= take;
    left -= take;
    takenQty += take;
    value += takeValue;
    taken.push({ batchId: layer.batchId, qty: take, value: takeValue });
  }
  return { qty: takenQty, value, taken };
}

function dropEmpty(layers: BillCostLayer[]): BillCostLayer[] {
  return layers.filter((layer) => layer.qty > LPO_QTY_TOLERANCE);
}

/** Split one receipt line into stock value, the supplier bill, and the prepaid or unbilled balance. */
export function settleReceiptLine(
  state: LpoBillState,
  input: { receivedQty: number; billQty: number; unitCost: number },
): ReceiptLineSettlement {
  const next = cloneState(state);
  const received = Math.max(0, input.receivedQty);
  const bill = Math.max(0, input.billQty);
  const cost = Number.isFinite(input.unitCost) ? input.unitCost : 0;

  let billLeft = bill;
  const grni = consumeLayers(next.unbilled, billLeft);
  billLeft -= grni.qty;

  let receivedLeft = received;
  const relieved = consumeLayers(next.prepaid, receivedLeft);
  receivedLeft -= relieved.qty;

  const covered = Math.min(receivedLeft, billLeft);
  receivedLeft -= covered;
  billLeft -= covered;

  if (billLeft > LPO_QTY_TOLERANCE) {
    next.prepaid.push({ qty: billLeft, unitCost: cost });
  }
  if (receivedLeft > LPO_QTY_TOLERANCE) {
    next.unbilled.push({ qty: receivedLeft, unitCost: cost });
  }

  const stockValue = relieved.value + covered * cost + receivedLeft * cost;
  const revalue = grni.qty * cost - grni.value;
  const revalueByBatch: Array<{ batchId: string; amount: number }> = [];
  if (Math.abs(revalue) > 0.0000001 && grni.value > 0) {
    for (const slice of grni.taken) {
      if (!slice.batchId) continue;
      revalueByBatch.push({
        batchId: slice.batchId,
        amount: slice.qty * cost - slice.value,
      });
    }
  }

  return {
    stockValue,
    revalue,
    billSubtotal: bill * cost,
    prepaidDebit: billLeft * cost,
    prepaidCredit: relieved.value,
    prepaidRelievedQty: relieved.qty,
    unbilledDebit: grni.value,
    unbilledCredit: receivedLeft * cost,
    revalueByBatch,
    next: {
      prepaid: dropEmpty(next.prepaid),
      unbilled: dropEmpty(next.unbilled),
    },
  };
}

export function laterReceiptUsedPrepaid(input: {
  receiptNumber: string;
  events: Array<{
    receiptNumber: string;
    materialId: string;
    receivedQty: number;
    billQty: number;
    unitCost: number;
    at: number;
    cancelled?: boolean;
  }>;
}): boolean {
  const active = input.events.filter((event) => !event.cancelled);
  const byMaterial = new Map<string, typeof active>();
  for (const event of active) {
    const list = byMaterial.get(event.materialId) ?? [];
    list.push(event);
    byMaterial.set(event.materialId, list);
  }

  for (const events of byMaterial.values()) {
    const receiptOrder: string[] = [];
    const sorted = [...events].sort((a, b) => a.at - b.at || a.receiptNumber.localeCompare(b.receiptNumber));
    for (const event of sorted) {
      if (!receiptOrder.includes(event.receiptNumber)) receiptOrder.push(event.receiptNumber);
    }
    const targetIndex = receiptOrder.indexOf(input.receiptNumber);
    if (targetIndex < 0) continue;
    let state = emptyBillState();
    for (const event of sorted) {
      const result = settleReceiptLine(state, event);
      const eventIndex = receiptOrder.indexOf(event.receiptNumber);
      if (eventIndex > targetIndex && result.prepaidRelievedQty > LPO_QTY_TOLERANCE) return true;
      state = result.next;
    }
  }
  return false;
}

export function markReceiptLineAgainstLpo(input: {
  materialId: string;
  quantity: number;
  unitCost: number;
  quantityUomId: string;
  orderLine?: {
    openQty: number;
    unitCost: number;
    quantityUomId: string | null;
  } | null;
}): LpoReceiptLineMark {
  if (!input.orderLine) {
    return { qty: false, short: false, unitCost: false, uom: false, extra: true };
  }
  const qtyDiffers = Math.abs(input.quantity - input.orderLine.openQty) > LPO_QTY_TOLERANCE;
  return {
    extra: false,
    qty: qtyDiffers,
    short: input.orderLine.openQty - input.quantity > LPO_QTY_TOLERANCE,
    unitCost: Math.abs(input.unitCost - input.orderLine.unitCost) > LPO_QTY_TOLERANCE,
    uom: (input.quantityUomId || '') !== (input.orderLine.quantityUomId || ''),
  };
}
