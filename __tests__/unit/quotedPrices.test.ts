import { linkQuotedPrices } from '@/lib/materials/loadMinimumPrices';
import { emptyPriceRow, emptyQuotationDocument, quotedPrices, type QuotationBlock } from '@/lib/sales/quotationDocument';

function sheet(columns: Array<{ id: string; name: string }>, rows: Array<Partial<ReturnType<typeof emptyPriceRow>>>) {
  const block: QuotationBlock = { id: 'o', type: 'option', name: 'Option', titleCustomized: false, columns, rows: rows.map((row) => ({ ...emptyPriceRow(columns), ...row })) };
  return { ...emptyQuotationDocument(), blocks: [block] };
}

describe('quoted prices', () => {
  it('reads priced rows, with the unit only from a Unit column', () => {
    const rows = [{ item: '<b>Resin</b>', unitPrice: '5', extras: { a: 'Drum' } }, { item: 'Later', unitPrice: '' }, { item: '', description: 'Gel', unitPrice: '3' }];
    expect(quotedPrices(sheet([{ id: 'a', name: 'UNIT' }], rows))).toEqual([
      { item: 'Resin', unit: 'Drum', unitPrice: 5 },
      { item: 'Gel', unit: null, unitPrice: 3 },
    ]);
    expect(quotedPrices(sheet([{ id: 'a', name: 'Size' }], rows))[0].unit).toBeNull();
  });

  it('links an item to its one material, in its selling unit unless one is given', async () => {
    const material = (id: string, name: string, selling: string | null) => ({
      id, name, ids: null, externalItemName: null, description: null, unit: 'kg', sellingUom: selling ? { unit: { name: selling } } : null,
    });
    const db = { material: { findFirst: async () => ({ id: 'm1' }), findMany: async () => [material('m1', 'Resin', 'Drum'), material('m2', 'Gel', null)] } } as never;
    const quoted = [
      { item: 'resin', unit: null, unitPrice: 5 },
      { item: 'Resin', unit: 'kg', unitPrice: 5 },
      { item: 'Supply of tank', unit: null, unitPrice: 5 },
    ];
    expect(await linkQuotedPrices(db, 'c1', quoted)).toEqual([
      { materialId: 'm1', unit: 'Drum', unitPrice: 5 },
      { materialId: 'm1', unit: 'kg', unitPrice: 5 },
    ]);
  });
});
