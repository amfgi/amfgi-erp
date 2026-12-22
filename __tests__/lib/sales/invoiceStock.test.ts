jest.mock('@/lib/db/prisma', () => ({ prisma: {} }));

import { invoiceJournalLines } from '@/lib/sales/invoicePosting';
import { quantityInStockUnit } from '@/lib/sales/invoiceStock';
import { lineTakesStock, salesByAccount, stillNamesMaterial } from '@/lib/sales/invoiceStockRules';
import { emptyProformaDocument, emptyProformaRow, linesFromDocument, readProformaDocument, rowMaterialId, type ProformaRow } from '@/lib/sales/proformaDocument';

function sheet(row: Partial<ProformaRow>) {
  return {
    ...emptyProformaDocument({ date: '2026-12-22' }),
    rows: [{ ...emptyProformaRow(), quantity: '2', unitPrice: '10', materialId: 'm1', materialName: 'GRP Resin', description: 'GRP Resin<br>20 kg drum', ...row }],
  };
}

describe('which invoice lines take stock', () => {
  const line = { materialId: 'm1', takeStock: null, hasJob: false, percent: 100 };
  it('takes stock without a job, and not with one or on a part-billed line', () => {
    expect(lineTakesStock(line)).toBe(true);
    expect(lineTakesStock({ ...line, hasJob: true })).toBe(false);
    expect(lineTakesStock({ ...line, percent: 50 })).toBe(false);
  });
  it('follows the tick over the rule, and never takes free text', () => {
    expect(lineTakesStock({ ...line, hasJob: true, takeStock: true })).toBe(true);
    expect(lineTakesStock({ ...line, takeStock: false })).toBe(false);
    expect(lineTakesStock({ ...line, materialId: null, takeStock: true })).toBe(false);
  });
});

describe('the material link on a sheet row', () => {
  it('holds while the first line starts with the material name', () => {
    expect(stillNamesMaterial('grp  resin white', 'GRP Resin')).toBe(true);
    expect(stillNamesMaterial('Gelcoat', 'GRP Resin')).toBe(false);
    expect(stillNamesMaterial('Gelcoat', '')).toBe(false);
    expect(rowMaterialId(sheet({ description: 'Gelcoat' }).rows[0])).toBeNull();
  });
  it('survives saving and reaches the invoice line with the tick', () => {
    const saved = readProformaDocument(JSON.parse(JSON.stringify(sheet({ stock: 'keep' }))))!;
    expect(linesFromDocument(saved)[0]).toMatchObject({ item: 'GRP Resin', materialId: 'm1', takeStock: false });
    expect(linesFromDocument(sheet({}))[0].takeStock).toBeNull();
    expect(linesFromDocument(sheet({ description: 'Labour' }))[0].materialId).toBeNull();
  });
});

describe('sales by income account', () => {
  it('adds lines per account and posts one credit for each', () => {
    const sales = salesByAccount([
      { lineTotalFils: 1000, incomeAccountId: null },
      { lineTotalFils: 500, incomeAccountId: 'resin-sales' },
      { lineTotalFils: 250, incomeAccountId: 'sales' },
    ], 'sales');
    expect(sales).toEqual([{ accountId: 'sales', fils: 1250 }, { accountId: 'resin-sales', fils: 500 }]);
    const base = { subtotalFils: 1750, vatFils: 0, receivableAccountId: 'ar', salesAccountId: 'sales', vatAccountId: null, memo: 'm', partyName: null };
    expect(invoiceJournalLines({ ...base, sales }).slice(1).map((row) => [row.accountId, row.credit])).toEqual([['sales', '12.50'], ['resin-sales', '5.00']]);
    expect(() => invoiceJournalLines({ ...base, subtotalFils: 1800, sales })).toThrow('do not add up');
  });
});

describe('quantity in the stock unit', () => {
  const material = {
    name: 'GRP Resin',
    unit: 'KG',
    materialUoms: [
      { id: 'kg', parentUomId: null, factorToParent: 1, unit: { name: 'KG' } },
      { id: 'drum', parentUomId: 'kg', factorToParent: 220, unit: { name: 'DRUM' } },
    ],
  };
  it('converts the unit on the line and refuses one the material does not have', () => {
    expect(quantityInStockUnit(material, 2, 'drum')).toBe(440);
    expect(quantityInStockUnit(material, 2, 'kg')).toBe(2);
    expect(quantityInStockUnit(material, 2, null)).toBe(2);
    expect(quantityInStockUnit({ ...material, materialUoms: [] }, 2, 'KG')).toBe(2);
    expect(() => quantityInStockUnit(material, 2, 'SQM')).toThrow('is stocked in KG');
  });
});
