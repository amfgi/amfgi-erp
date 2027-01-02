import { inventoryPriceFromReceiptLine } from '@/lib/stock/receiptInventoryPrice';

describe('inventoryPriceFromReceiptLine', () => {
  it('keeps a base-unit receipt as one price', () => {
    expect(
      inventoryPriceFromReceiptLine({
        unitCost: 11.6,
        factorToBase: 1,
        purchaseUnitName: 'Kg',
      })
    ).toEqual({
      currentPrice: 11.6,
      enteredPrice: null,
      enteredUnit: null,
    });
  });

  it('stores the typed pack price beside the per-base cost', () => {
    const price = inventoryPriceFromReceiptLine({
      unitCost: 6,
      factorToBase: 190,
      purchaseUnitName: 'drum',
    });
    expect(price?.currentPrice).toBeCloseTo(6 / 190, 8);
    expect(price?.enteredPrice).toBe(6);
    expect(price?.enteredUnit).toBe('drum');
  });

  it('does not treat a blank or zero cost as a price change', () => {
    expect(inventoryPriceFromReceiptLine({ unitCost: undefined, factorToBase: 1 })).toBeNull();
    expect(inventoryPriceFromReceiptLine({ unitCost: 0, factorToBase: 1 })).toBeNull();
  });

  it('stores 10 when the typed price and the quantity are both 10', () => {
    expect(
      inventoryPriceFromReceiptLine({
        unitCost: 10,
        factorToBase: 1,
      })?.currentPrice
    ).toBe(10);
  });
});
