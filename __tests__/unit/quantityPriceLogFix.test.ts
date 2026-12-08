import { planQuantityPriceFixes, type QuantityPriceBatch, type QuantityPriceLog } from '@/lib/stock/quantityPriceLogFix';

function log(overrides: Partial<QuantityPriceLog> & Pick<QuantityPriceLog, 'id' | 'currentPrice' | 'previousPrice'>): QuantityPriceLog {
  return {
    companyId: 'co',
    materialId: 'mat',
    notes: 'Updated via goods receipt: GRN-1',
    timestamp: new Date('2026-08-15T12:00:00.000Z'),
    ...overrides,
  };
}

function batch(overrides: Partial<QuantityPriceBatch> = {}): QuantityPriceBatch {
  return {
    companyId: 'co',
    materialId: 'mat',
    receiptNumber: 'GRN-1',
    quantityReceived: 2925,
    unitCost: 11.6,
    displayQuantity: null,
    notes: null,
    ...overrides,
  };
}

describe('planQuantityPriceFixes', () => {
  it('replaces a quantity stored as the price and the next copied previous price', () => {
    const { changes, skips } = planQuantityPriceFixes(
      [
        log({
          id: 'bad',
          previousPrice: 9.5,
          currentPrice: 2925,
          timestamp: new Date('2026-08-15T12:00:00.000Z'),
        }),
        log({
          id: 'next',
          previousPrice: 2925,
          currentPrice: 11.6,
          notes: 'Updated via goods receipt: GRN-2',
          timestamp: new Date('2026-08-18T12:00:00.000Z'),
        }),
        log({
          id: 'later',
          previousPrice: 2925,
          currentPrice: 12,
          notes: 'Manual price update',
          timestamp: new Date('2026-08-19T12:00:00.000Z'),
        }),
      ],
      [batch(), batch({ receiptNumber: 'GRN-2', quantityReceived: 4, unitCost: 11.6 })]
    );

    expect(skips).toEqual([]);
    expect(changes).toEqual([
      {
        logId: 'bad',
        companyId: 'co',
        materialId: 'mat',
        receiptNumber: 'GRN-1',
        field: 'currentPrice',
        from: 2925,
        to: 11.6,
      },
      {
        logId: 'next',
        companyId: 'co',
        materialId: 'mat',
        receiptNumber: 'GRN-2',
        field: 'previousPrice',
        from: 2925,
        to: 11.6,
      },
    ]);
  });

  it('leaves a receipt whose price and quantity are both 10', () => {
    const { changes, skips } = planQuantityPriceFixes(
      [log({ id: 'ok', previousPrice: 5, currentPrice: 10 })],
      [batch({ quantityReceived: 10, unitCost: 10 })]
    );

    expect(changes).toEqual([]);
    expect(skips).toEqual([]);
  });

  it('skips a receipt whose batches disagree or were edited later', () => {
    const { changes, skips } = planQuantityPriceFixes(
      [
        log({ id: 'split', previousPrice: 1, currentPrice: 2925, notes: 'Updated via goods receipt: GRN-SPLIT' }),
        log({
          id: 'edited',
          previousPrice: 1,
          currentPrice: 2925,
          notes: 'Updated via goods receipt: GRN-EDIT',
          timestamp: new Date('2026-08-16T12:00:00.000Z'),
        }),
      ],
      [
        batch({ receiptNumber: 'GRN-SPLIT', unitCost: 11.6 }),
        batch({ receiptNumber: 'GRN-SPLIT', unitCost: 12, quantityReceived: 8 }),
        batch({
          receiptNumber: 'GRN-EDIT',
          notes: '[RECEIPT_ADJUSTED_AT:2026-09-01T00:00:00.000Z]',
        }),
      ]
    );

    expect(changes).toEqual([]);
    expect(skips.map((skip) => [skip.logId, skip.reason])).toEqual([
      ['split', 'unit-cost-disagreement'],
      ['edited', 'later-edit'],
    ]);
  });

  it('does not rewrite a price that is only close to the quantity', () => {
    const { changes, skips } = planQuantityPriceFixes(
      [log({ id: 'close', previousPrice: 9.5, currentPrice: 2925.0001 })],
      [batch()]
    );

    expect(changes).toEqual([]);
    expect(skips.map((skip) => skip.reason)).toEqual(['quantity-mismatch']);
  });

  it('skips a line-corrected batch instead of copying its later cost', () => {
    const { changes, skips } = planQuantityPriceFixes(
      [log({ id: 'corrected', previousPrice: 9.5, currentPrice: 2925, notes: 'Updated via goods receipt: GRN-FIX' })],
      [batch({ receiptNumber: 'GRN-FIX', unitCost: 20, notes: '[GRN-CORRECTION:GRN-FIX]' })]
    );

    expect(changes).toEqual([]);
    expect(skips.map((skip) => skip.reason)).toEqual(['later-edit']);
  });

  it('uses the typed quantity when the receipt stored one', () => {
    const { changes } = planQuantityPriceFixes(
      [log({ id: 'drum', previousPrice: 5, currentPrice: 2 })],
      [batch({ quantityReceived: 380, displayQuantity: 2, unitCost: 0.0316 })]
    );

    expect(changes).toEqual([
      expect.objectContaining({ logId: 'drum', field: 'currentPrice', from: 2, to: 0.0316 }),
    ]);
  });
});
