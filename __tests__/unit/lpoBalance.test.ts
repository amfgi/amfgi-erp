import {
  emptyBillState,
  initialBillQty,
  laterReceiptUsedPrepaid,
  markReceiptLineAgainstLpo,
  raisedBillQty,
  settleReceiptLine,
  summarizeLpoLines,
} from '@/lib/stock/lpoBalance';

describe('local purchase order balance', () => {
  const order = [{ materialId: 'mat', orderedQty: 10 }];

  it('leaves the remainder after a short receipt', () => {
    const summary = summarizeLpoLines(order, [
      { materialId: 'mat', quantity: 6, receiptNumber: 'R1', cancelled: false },
    ]);
    expect(summary.filled).toBe(false);
    expect(summary.lines[0]).toMatchObject({ receivedQty: 6, openQty: 4, filled: false });
  });

  it('prefills only the remainder and treats an over-receipt as filled', () => {
    const afterShort = summarizeLpoLines(order, [
      { materialId: 'mat', quantity: 6, receiptNumber: 'R1', cancelled: false },
    ]);
    expect(afterShort.lines[0].openQty).toBe(4);

    const over = summarizeLpoLines(order, [
      { materialId: 'mat', quantity: 6, receiptNumber: 'R1', cancelled: false },
      { materialId: 'mat', quantity: 5, receiptNumber: 'R2', cancelled: false },
    ]);
    expect(over.filled).toBe(true);
    expect(over.lines[0].receivedQty).toBe(11);
    expect(over.lines[0].openQty).toBe(0);
  });

  it('ignores a cancelled receipt and the receipt being edited', () => {
    const summary = summarizeLpoLines(order, [
      { materialId: 'mat', quantity: 6, receiptNumber: 'R1', cancelled: true },
      { materialId: 'mat', quantity: 4, receiptNumber: 'R2', cancelled: false },
    ], 'R2');
    expect(summary.lines[0].receivedQty).toBe(0);
    expect(summary.lines[0].openQty).toBe(10);
    expect(summary.filled).toBe(false);
  });

  it('marks a short quantity, a different cost or unit, and an extra material', () => {
    const orderLine = { openQty: 4, unitCost: 12, quantityUomId: 'uom-1' };
    expect(markReceiptLineAgainstLpo({
      materialId: 'mat',
      quantity: 4,
      unitCost: 12,
      quantityUomId: 'uom-1',
      orderLine,
    })).toEqual({ qty: false, short: false, unitCost: false, uom: false, extra: false });

    expect(markReceiptLineAgainstLpo({
      materialId: 'mat',
      quantity: 3,
      unitCost: 10,
      quantityUomId: 'uom-2',
      orderLine,
    })).toEqual({ qty: true, short: true, unitCost: true, uom: true, extra: false });

    expect(markReceiptLineAgainstLpo({
      materialId: 'mat',
      quantity: 6,
      unitCost: 12,
      quantityUomId: 'uom-1',
      orderLine,
    }).short).toBe(false);

    expect(markReceiptLineAgainstLpo({
      materialId: 'other',
      quantity: 1,
      unitCost: 1,
      quantityUomId: '',
      orderLine: null,
    }).extra).toBe(true);
  });
});

describe('bill quantity against an LPO', () => {
  it('follows received quantity up and down', () => {
    expect(initialBillQty(10, 0)).toBe(10);
    expect(raisedBillQty({
      previouslyReceived: 0,
      previouslyBilled: 0,
      receivedQty: 5,
    })).toBe(5);
    expect(raisedBillQty({
      previouslyReceived: 0,
      previouslyBilled: 0,
      receivedQty: 12,
    })).toBe(12);
  });

  it('does not bill the same quantity again, and bills only the extra', () => {
    expect(initialBillQty(10, 10)).toBe(0);
    expect(raisedBillQty({
      previouslyReceived: 5,
      previouslyBilled: 10,
      receivedQty: 5,
    })).toBe(0);
    expect(raisedBillQty({
      previouslyReceived: 5,
      previouslyBilled: 10,
      receivedQty: 7,
    })).toBe(2);
    expect(raisedBillQty({
      previouslyReceived: 5,
      previouslyBilled: 10,
      receivedQty: 3,
    })).toBe(0);
  });

  it('bills ten, receives five, then receives seven with a new price on the extra two', () => {
    const first = settleReceiptLine(emptyBillState(), { receivedQty: 5, billQty: 10, unitCost: 100 });
    expect(first.stockValue).toBe(500);
    expect(first.billSubtotal).toBe(1000);
    expect(first.prepaidDebit).toBe(500);
    expect(first.prepaidCredit).toBe(0);
    expect(first.next.prepaid).toEqual([{ qty: 5, unitCost: 100 }]);

    const samePrice = settleReceiptLine(first.next, { receivedQty: 7, billQty: 2, unitCost: 100 });
    expect(samePrice.stockValue).toBe(700);
    expect(samePrice.billSubtotal).toBe(200);
    expect(samePrice.prepaidCredit).toBe(500);
    expect(samePrice.prepaidDebit).toBe(0);
    expect(samePrice.next.prepaid).toEqual([]);

    const newPrice = settleReceiptLine(first.next, { receivedQty: 7, billQty: 2, unitCost: 120 });
    expect(newPrice.stockValue).toBe(740);
    expect(newPrice.billSubtotal).toBe(240);
    expect(newPrice.prepaidCredit).toBe(500);
    expect(newPrice.revalue).toBe(0);
  });

  it('clears a prepaid balance without a second bill, and leaves the rest open', () => {
    const first = settleReceiptLine(emptyBillState(), { receivedQty: 5, billQty: 10, unitCost: 100 });
    const rest = settleReceiptLine(first.next, { receivedQty: 5, billQty: 0, unitCost: 100 });
    expect(rest.billSubtotal).toBe(0);
    expect(rest.stockValue).toBe(500);
    expect(rest.prepaidCredit).toBe(500);
    expect(rest.next.prepaid).toEqual([]);

    const partial = settleReceiptLine(first.next, { receivedQty: 3, billQty: 0, unitCost: 100 });
    expect(partial.billSubtotal).toBe(0);
    expect(partial.stockValue).toBe(300);
    expect(partial.prepaidCredit).toBe(300);
    expect(partial.next.prepaid).toEqual([{ qty: 2, unitCost: 100 }]);
  });

  it('blocks the earlier receipt after a later one has used the prepaid quantity', () => {
    const events = [
      { receiptNumber: 'R1', materialId: 'mat', receivedQty: 5, billQty: 10, unitCost: 100, at: 1 },
      { receiptNumber: 'R2', materialId: 'mat', receivedQty: 5, billQty: 0, unitCost: 100, at: 2 },
    ];
    expect(laterReceiptUsedPrepaid({ receiptNumber: 'R1', events })).toBe(true);
    expect(laterReceiptUsedPrepaid({ receiptNumber: 'R2', events })).toBe(false);
  });
});
