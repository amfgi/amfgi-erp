import { isBelowMinimum, minimumAboveSalePrice, minimumPriceIn, minimumPriceProblem, newlyPricedLines, type MinimumPriceMaterial } from '@/lib/materials/minimumPrice';
import { priceInDocument } from '@/lib/money/documentCurrency';

const uom = (id: string, unitName: string, factorToBase: number) => ({
  id, unitId: `u-${id}`, unitName, isBase: factorToBase === 1, parentUomId: null, factorToParent: factorToBase, factorToBase,
});
const resin: MinimumPriceMaterial = {
  name: 'Resin', unit: 'kg', stockType: 'Raw Material', salePrice: 1330, minSalePrice: 1140,
  materialUoms: [uom('kg', 'kg', 1), uom('drum', 'Drum', 190)], buyingUomId: null, sellingUomId: 'drum',
};
const usd = { currency: { code: 'USD', rate: '0.2723', base: 'AED' } };

describe('minimum sale price', () => {
  it('follows the unit of the line, and a line without one is in the base unit', () => {
    expect(minimumPriceIn(resin, 'drum', {})).toBe('1140.00');
    expect(minimumPriceIn(resin, 'kg', {})).toBe('6.00');
    expect(minimumPriceIn(resin, null, {})).toBe('6.00');
    expect(minimumPriceIn(resin, 'sqm', {})).toBeNull();
  });

  it('has no limit when it is empty, zero, or the material is Non-Stock', () => {
    expect(minimumPriceIn({ ...resin, minSalePrice: null }, 'kg', {})).toBeNull();
    expect(minimumPriceIn({ ...resin, minSalePrice: 0 }, 'kg', {})).toBeNull();
    expect(minimumPriceIn({ ...resin, stockType: 'Non-Stock' }, 'kg', {})).toBeNull();
  });

  it('is in the currency of the sheet, and never refuses a sale price filled in at the minimum', () => {
    expect(minimumPriceIn(resin, 'Drum', usd)).toBe('310.42');
    for (const price of [0.05, 7.77, 33.33, 1330.01]) {
      const minimum = minimumPriceIn({ ...resin, minSalePrice: price }, 'Drum', usd);
      expect(isBelowMinimum(Number(priceInDocument(price, usd)), minimum, usd)).toBe(false);
    }
  });

  it('refuses a lower price only', () => {
    const materials = new Map([['m1', resin]]);
    const line = { materialId: 'm1', unit: 'Drum' };
    expect(minimumPriceProblem([{ ...line, unitPrice: 1140 }], materials, {})).toBeNull();
    expect(minimumPriceProblem([{ ...line, unitPrice: 1139.99 }], materials, {})).toBe(
      'Resin: the unit price cannot be below the minimum sale price, AED 1140.00 per Drum.',
    );
    expect(minimumPriceProblem([{ materialId: null, unit: 'Drum', unitPrice: 1 }], materials, {})).toBeNull();
  });

  it('checks only new and cheaper lines when a posted invoice is corrected', () => {
    const posted = [{ materialId: 'm1', unit: 'Drum', unitPrice: 1000 }];
    const same = { materialId: 'm1', unit: 'drum', unitPrice: 1000 };
    const cheaper = { ...same, unitPrice: 999 };
    const other = { materialId: 'm2', unit: 'drum', unitPrice: 1000 };
    expect(newlyPricedLines([same, cheaper, other], posted)).toEqual([cheaper, other]);
  });

  it('cannot be above the sale price', () => {
    const at = (salePrice: number | null, minSalePrice: number | null, stockType = 'Raw Material') => minimumAboveSalePrice({ stockType, salePrice, minSalePrice });
    expect(at(10, 11)).toBe('Minimum sale price cannot be more than the sale price');
    expect(at(10, 10)).toBeNull();
    expect(at(null, 11)).toBeNull();
    expect(at(10, 11, 'Non-Stock')).toBeNull();
  });
});
