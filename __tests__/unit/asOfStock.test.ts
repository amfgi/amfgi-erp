import {
  asOfWarehouseStock,
  endOfDubaiDay,
  lastCalendarDay,
  pastStockOnDate,
  selectHistoricalPrice,
  type AsOfMovement,
} from '@/lib/stock/asOfStock';

function qty(
  rows: Array<{ materialId: string; warehouseId: string; quantity: number }>,
  materialId: string,
  warehouseId: string,
) {
  return rows.find((row) => row.materialId === materialId && row.warehouseId === warehouseId)?.quantity ?? 0;
}

function movement(partial: AsOfMovement): AsOfMovement {
  return partial;
}

describe('past stock dates', () => {
  it('uses the real last calendar day', () => {
    expect(lastCalendarDay('2024-02')).toBe('2024-02-29');
    expect(lastCalendarDay('2023-02')).toBe('2023-02-28');
    expect(endOfDubaiDay('2026-08-15')?.toISOString()).toBe('2026-08-15T19:59:59.999Z');
    expect(endOfDubaiDay('2026-02-31')).toBeNull();
  });

  it('keeps today and a future day on the live sheet', () => {
    expect(
      pastStockOnDate({ mode: 'date', date: '', month: '', from: '', to: '', today: '2026-08-15' }),
    ).toBeNull();
    expect(
      pastStockOnDate({ mode: 'date', date: '2026-08-15', month: '', from: '', to: '', today: '2026-08-15' }),
    ).toBeNull();
    expect(
      pastStockOnDate({ mode: 'date', date: '2026-08-16', month: '', from: '', to: '', today: '2026-08-15' }),
    ).toBeNull();
    expect(
      pastStockOnDate({ mode: 'date', date: '2026-08-01', month: '', from: '', to: '', today: '2026-08-15' }),
    ).toBe('2026-08-01');
  });

  it('uses the month end and rejects a range that ends before it starts', () => {
    expect(
      pastStockOnDate({ mode: 'month', date: '', month: '2026-07', from: '', to: '', today: '2026-08-15' }),
    ).toBe('2026-07-31');
    expect(
      pastStockOnDate({ mode: 'range', date: '', month: '', from: '2026-08-10', to: '2026-08-01', today: '2026-08-15' }),
    ).toBeNull();
    expect(
      pastStockOnDate({ mode: 'range', date: '', month: '', from: '2026-08-01', to: '2026-08-10', today: '2026-08-15' }),
    ).toBe('2026-08-10');
  });
});

describe('asOfWarehouseStock', () => {
  const aug1 = endOfDubaiDay('2026-08-01')!;
  const onAug1 = new Date('2026-08-01T08:00:00.000Z');
  const aug15 = new Date('2026-08-15T08:00:00.000Z');
  const aug20 = new Date('2026-08-20T08:00:00.000Z');

  it('adds a later dispatch back onto the earlier day', () => {
    const rows = asOfWarehouseStock({
      live: [{ materialId: 'resin', warehouseId: 'store', quantity: 10 }],
      movements: [
        movement({
          materialId: 'resin',
          warehouseId: 'store',
          type: 'STOCK_OUT',
          quantity: 4,
          date: aug15,
          notes: null,
        }),
      ],
      receiptAnchors: [],
      openingBatches: [],
      fallbackWarehouseId: null,
      cutoff: aug1,
    });
    expect(qty(rows, 'resin', 'store')).toBe(14);
  });

  it('keeps an uncorrected receipt on its day', () => {
    const rows = asOfWarehouseStock({
      live: [{ materialId: 'resin', warehouseId: 'store', quantity: 100 }],
      movements: [
        movement({
          materialId: 'resin',
          warehouseId: 'store',
          type: 'STOCK_IN',
          quantity: 100,
          date: onAug1,
          notes: '[RECEIPT:GRN-1]',
        }),
      ],
      receiptAnchors: [],
      openingBatches: [],
      fallbackWarehouseId: null,
      cutoff: aug1,
    });
    expect(qty(rows, 'resin', 'store')).toBe(100);
  });

  it('removes a fully cancelled receipt from the receipt day and later days', () => {
    const input = {
      live: [{ materialId: 'resin', warehouseId: 'store', quantity: 0 }],
      movements: [
        movement({
          materialId: 'resin',
          warehouseId: 'store',
          type: 'STOCK_IN' as const,
          quantity: 100,
          date: onAug1,
          notes: '[RECEIPT:GRN-1]',
        }),
        movement({
          materialId: 'resin',
          warehouseId: 'store',
          type: 'REVERSAL' as const,
          quantity: 100,
          date: aug20,
          notes: 'Receipt cancellation for GRN-1 - batch B1',
        }),
      ],
      receiptAnchors: [
        { receiptNumber: 'GRN-1', materialId: 'resin', warehouseId: 'store', receivedDate: onAug1 },
      ],
      openingBatches: [],
      fallbackWarehouseId: null,
    };
    expect(qty(asOfWarehouseStock({ ...input, cutoff: aug1 }), 'resin', 'store')).toBe(0);
    expect(qty(asOfWarehouseStock({ ...input, cutoff: endOfDubaiDay('2026-08-25')! }), 'resin', 'store')).toBe(0);
    expect(qty(asOfWarehouseStock({ ...input, cutoff: endOfDubaiDay('2026-07-01')! }), 'resin', 'store')).toBe(0);
  });

  it('reduces an adjusted receipt from its own day and keeps the dispatch on the dispatch day', () => {
    const input = {
      live: [{ materialId: 'resin', warehouseId: 'store', quantity: 0 }],
      movements: [
        movement({
          materialId: 'resin',
          warehouseId: 'store',
          type: 'STOCK_IN' as const,
          quantity: 100,
          date: onAug1,
          notes: '[RECEIPT:GRN-1]',
        }),
        movement({
          materialId: 'resin',
          warehouseId: 'store',
          type: 'STOCK_OUT' as const,
          quantity: 40,
          date: new Date('2026-08-10T08:00:00.000Z'),
          notes: null,
        }),
        movement({
          materialId: 'resin',
          warehouseId: 'store',
          type: 'REVERSAL' as const,
          quantity: 60,
          date: aug20,
          notes: 'Receipt adjustment for GRN-1 - batch B1. Reason: extra qty',
        }),
      ],
      receiptAnchors: [
        { receiptNumber: 'GRN-1', materialId: 'resin', warehouseId: 'store', receivedDate: onAug1 },
      ],
      openingBatches: [],
      fallbackWarehouseId: null,
    };
    expect(qty(asOfWarehouseStock({ ...input, cutoff: endOfDubaiDay('2026-08-05')! }), 'resin', 'store')).toBe(40);
    expect(qty(asOfWarehouseStock({ ...input, cutoff: aug15 }), 'resin', 'store')).toBe(0);
  });

  it('ignores a deleted-dispatch audit reversal', () => {
    const rows = asOfWarehouseStock({
      live: [{ materialId: 'resin', warehouseId: 'store', quantity: 10 }],
      movements: [
        movement({
          materialId: 'resin',
          warehouseId: 'store',
          type: 'REVERSAL',
          quantity: 4,
          date: aug15,
          notes: 'Reversal of STOCK_OUT - wrong dispatch',
        }),
      ],
      receiptAnchors: [],
      openingBatches: [],
      fallbackWarehouseId: null,
      cutoff: aug1,
    });
    expect(qty(rows, 'resin', 'store')).toBe(10);
  });

  it('leaves a production reversal on the day production was reversed', () => {
    const rows = asOfWarehouseStock({
      live: [{ materialId: 'panel', warehouseId: 'store', quantity: 0 }],
      movements: [
        movement({
          materialId: 'panel',
          warehouseId: 'store',
          type: 'STOCK_IN',
          quantity: 10,
          date: onAug1,
          notes: 'Production',
        }),
        movement({
          materialId: 'panel',
          warehouseId: 'store',
          type: 'REVERSAL',
          quantity: 10,
          date: aug15,
          notes: 'Production stock reversal [PROGRESS_ENTRY:1]',
        }),
      ],
      receiptAnchors: [],
      openingBatches: [],
      fallbackWarehouseId: null,
      cutoff: endOfDubaiDay('2026-08-05')!,
    });
    expect(qty(rows, 'panel', 'store')).toBe(10);
  });

  it('removes a later material-setup batch and does not count a 2020 auto batch', () => {
    const removed = asOfWarehouseStock({
      live: [{ materialId: 'resin', warehouseId: 'store', quantity: 5 }],
      movements: [],
      receiptAnchors: [],
      openingBatches: [
        {
          materialId: 'resin',
          warehouseId: 'store',
          quantityReceived: 5,
          receivedDate: aug20,
          notes: 'Created on material setup',
        },
      ],
      fallbackWarehouseId: null,
      cutoff: aug1,
    });
    expect(qty(removed, 'resin', 'store')).toBe(0);

    const kept = asOfWarehouseStock({
      live: [{ materialId: 'legacy', warehouseId: 'store', quantity: 10 }],
      movements: [],
      receiptAnchors: [],
      openingBatches: [
        {
          materialId: 'legacy',
          warehouseId: 'store',
          quantityReceived: 10,
          receivedDate: new Date('2020-01-01T00:00:00.000Z'),
          notes: 'Auto-created opening balance for pre-FIFO warehouse stock',
        },
      ],
      fallbackWarehouseId: null,
      cutoff: endOfDubaiDay('2019-06-01')!,
    });
    expect(qty(kept, 'legacy', 'store')).toBe(10);
  });

  it('pairs a cancellation to its own warehouse', () => {
    const rows = asOfWarehouseStock({
      live: [
        { materialId: 'resin', warehouseId: 'a', quantity: 0 },
        { materialId: 'resin', warehouseId: 'b', quantity: 50 },
      ],
      movements: [
        movement({
          materialId: 'resin',
          warehouseId: 'a',
          type: 'STOCK_IN',
          quantity: 100,
          date: onAug1,
          notes: '[RECEIPT:GRN-1]',
        }),
        movement({
          materialId: 'resin',
          warehouseId: 'b',
          type: 'STOCK_IN',
          quantity: 50,
          date: onAug1,
          notes: '[RECEIPT:GRN-1]',
        }),
        movement({
          materialId: 'resin',
          warehouseId: 'a',
          type: 'REVERSAL',
          quantity: 100,
          date: aug20,
          notes: 'Receipt cancellation for GRN-1 - batch A',
        }),
      ],
      receiptAnchors: [
        { receiptNumber: 'GRN-1', materialId: 'resin', warehouseId: 'a', receivedDate: onAug1 },
        { receiptNumber: 'GRN-1', materialId: 'resin', warehouseId: 'b', receivedDate: onAug1 },
      ],
      openingBatches: [],
      fallbackWarehouseId: null,
      cutoff: aug1,
    });
    expect(qty(rows, 'resin', 'a')).toBe(0);
    expect(qty(rows, 'resin', 'b')).toBe(50);
  });

  it('uses a signed adjustment', () => {
    const rows = asOfWarehouseStock({
      live: [{ materialId: 'resin', warehouseId: 'store', quantity: 8 }],
      movements: [
        movement({
          materialId: 'resin',
          warehouseId: 'store',
          type: 'ADJUSTMENT',
          quantity: -3,
          date: aug15,
          notes: null,
        }),
      ],
      receiptAnchors: [],
      openingBatches: [],
      fallbackWarehouseId: null,
      cutoff: aug1,
    });
    expect(qty(rows, 'resin', 'store')).toBe(11);
  });
});

describe('selectHistoricalPrice', () => {
  it('skips a fully cancelled receipt price and its price log', () => {
    const cancelled = new Set(['GRN-9']);
    expect(
      selectHistoricalPrice({
        lastPurchase: null,
        logs: [
          { currentPrice: 9, notes: 'Updated via goods receipt: GRN-9' },
          { currentPrice: 5, notes: 'Updated via goods receipt: GRN-1' },
        ],
        cancelledReceipts: cancelled,
        currentUnitCost: 1,
      }),
    ).toEqual({ unitCost: 5, lastPurchasePrice: null });
  });

  it('uses the remaining receipt cost when one exists', () => {
    expect(
      selectHistoricalPrice({
        lastPurchase: 11.6,
        logs: [{ currentPrice: 9, notes: 'Updated via goods receipt: GRN-9' }],
        cancelledReceipts: new Set(['GRN-9']),
        currentUnitCost: 1,
      }),
    ).toEqual({ unitCost: 11.6, lastPurchasePrice: 11.6 });
  });
});
