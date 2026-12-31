import { emptyLpoDocument, lpoSheetProblem } from '@/lib/stock/lpoDocument';
import { addItemsToSheet, draftLines, type LpoDraftItem } from '@/lib/stock/lpoDraftSheet';
import {
  groupBySupplier,
  groupSupplierOptions,
  orderLine,
  orderLineProblem,
  priceForOrder,
  suggestedQuantity,
  type LpoSupplierOption,
  type OrderMaterial,
} from '@/lib/stock/lpoOrderList';

function material(overrides: Partial<OrderMaterial> = {}): OrderMaterial {
  return { id: 'm1', name: 'Resin', unit: 'kg', currentStock: 40, reorderLevel: 100, unitCost: 2, ...overrides } as OrderMaterial;
}

const drum = {
  buyingUomId: 'drum',
  materialUoms: [
    { id: 'kg', unitName: 'kg', isBase: true, factorToBase: 1 },
    { id: 'drum', unitName: 'drum', isBase: false, factorToBase: 25 },
  ],
} as unknown as Partial<OrderMaterial>;

function option(supplierId: string, basePrice: number): LpoSupplierOption {
  return { supplierId, supplierName: supplierId.toUpperCase(), lastAt: '2026-12-01', lastQuantity: 1, lastUnit: null, lastPrice: basePrice, basePrice };
}

describe('items picked on the low stock list', () => {
  test('suggests what is short, in whole packs when it is bought in packs', () => {
    expect(suggestedQuantity(material())).toBe('60');
    expect(suggestedQuantity(material(drum))).toBe('3');
    expect(suggestedQuantity(material({ ...drum, currentStock: 50 }))).toBe('2');
    expect(suggestedQuantity(material({ currentStock: 100 }))).toBe('');
    expect(suggestedQuantity(material({ currentStock: -5 }))).toBe('105');
    // Short by less than the smallest quantity an LPO can hold.
    expect(suggestedQuantity(material({ currentStock: 99.9999 }))).toBe('');
  });

  test('defaults to the latest supplier and its price, and the price follows another supplier', () => {
    const options = [option('a', 3), option('b', 4)];
    expect(orderLine({ material: material(drum) }, options)).toMatchObject({ supplier: { id: 'a', name: 'A' }, unit: 'drum', uomId: 'drum', quantity: '3', price: '75' });
    expect(orderLine({ material: material(), supplier: { id: 'b', name: 'B' } }, options).price).toBe('4');
    expect(orderLine({ material: material(), supplier: { id: 'new', name: 'New' } }, options).price).toBe('2');
    expect(orderLine({ material: material(), quantity: '', price: '9' }, options)).toMatchObject({ quantity: '', price: '9' });
    expect(orderLine({ material: material() }, []).supplier).toBeNull();
  });

  test('changes a price paid in one unit to the unit it is ordered in', () => {
    expect(priceForOrder(material(drum), 3, null)).toBe('75');
    expect(priceForOrder(material(drum), 80, 'drum')).toBe('80');
    expect(priceForOrder(material(drum), 80, 'pallet')).toBeUndefined();
  });

  test('makes one group for each supplier and keeps items without one apart', () => {
    const lines = ['m1', 'm2', 'm3', 'm4'].map((id, index) =>
      orderLine({ material: material({ id }) }, index === 3 ? [] : [option(index === 1 ? 'b' : 'a', 1)]));
    const { groups, missing } = groupBySupplier(lines);
    expect(groups.map((group) => [group.supplier.id, group.lines.map((line) => line.material.id)])).toEqual([['a', ['m1', 'm3']], ['b', ['m2']]]);
    expect(missing.map((line) => line.material.id)).toEqual(['m4']);
  });

  test('lists the suppliers of a group once, the latest first', () => {
    const options = { m1: [option('a', 1), option('b', 1)], m2: [{ ...option('b', 2), lastAt: '2026-12-20' }], m3: [] };
    const lines = ['m1', 'm2', 'm3'].map((id) => orderLine({ material: material({ id }) }, []));
    expect(groupSupplierOptions(lines, options).map((row) => [row.supplierId, row.itemCount])).toEqual([['b', 2], ['a', 1]]);
  });

  test('joins two groups that get the same supplier, with that supplier\'s prices', () => {
    const options = [option('a', 3), option('b', 4)];
    const supplier = { id: 'b', name: 'B' };
    const lines = [
      orderLine({ material: material({ id: 'm1' }), supplier }, options),
      orderLine({ material: material({ id: 'm2' }), supplier }, options),
    ];
    expect(groupBySupplier(lines).groups).toHaveLength(1);
    expect(lines.map((line) => line.price)).toEqual(['4', '4']);
  });

  test('allows an empty quantity or price but not a wrong one', () => {
    expect(orderLineProblem({ quantity: '', price: '' })).toBeNull();
    expect(orderLineProblem({ quantity: '0', price: '' })).toBe('Quantity must be above 0');
    expect(orderLineProblem({ quantity: '1', price: '-1' })).toBe('Price cannot be negative');
  });
});

describe('items on the sheet of a draft', () => {
  const blank = () => emptyLpoDocument({ date: '2026-12-30', company: null as never });
  const item = (overrides: Partial<LpoDraftItem> = {}): LpoDraftItem => ({
    materialId: 'm1', name: 'Resin', quantityUomId: '', unit: 'kg', quantity: 60, unitPrice: 2, warehouseId: 'w1', ...overrides,
  });
  const add = (document: ReturnType<typeof blank>, items: LpoDraftItem[]) => {
    const result = addItemsToSheet(document, items);
    if ('problem' in result) throw new Error(result.problem);
    return result.document;
  };

  test('fills the rows and the warehouse the items share', () => {
    const sheet = add(blank(), [item(), item({ materialId: 'm2', name: 'Wax', quantity: null, unitPrice: null })]);
    expect(sheet.warehouseId).toBe('w1');
    expect(draftLines(sheet)).toMatchObject([
      { materialId: 'm1', quantity: 60, unitPrice: 2 },
      { materialId: 'm2', quantity: null, unitPrice: null },
    ]);
    expect(lpoSheetProblem(sheet)).not.toBeNull();
    expect(lpoSheetProblem(add(blank(), [item()]))).toBeNull();
  });

  test('leaves the warehouse open when the items differ', () => {
    expect(add(blank(), [item(), item({ materialId: 'm2', warehouseId: 'w2' })]).warehouseId).toBe('');
  });

  test('fills in a price that was left empty on the draft, and keeps one that is there', () => {
    const open = add(blank(), [item({ unitPrice: null })]);
    expect(draftLines(add(open, [item({ quantity: 5, unitPrice: 3 })]))).toMatchObject([{ quantity: 65, unitPrice: 3 }]);
    expect(draftLines(add(add(blank(), [item()]), [item({ quantity: 5, unitPrice: 3 })]))).toMatchObject([{ quantity: 65, unitPrice: 2 }]);
  });

  test('puts prices on a draft in another currency in that currency', () => {
    const usd = { ...blank(), currency: { code: 'USD', rate: '0.25', base: 'AED' } };
    const open = add(usd, [item({ unitPrice: 8 }), item({ materialId: 'm2', unitPrice: null })]);
    expect(draftLines(add(open, [item({ materialId: 'm2', quantity: 1, unitPrice: 4 })])).map((line) => line.unitPrice)).toEqual([2, 1]);
  });

  test('adds to the row of a material that is already on the draft', () => {
    const sheet = add(add(blank(), [item()]), [item({ quantity: 15 }), item({ materialId: 'm2' })]);
    expect(draftLines(sheet).map((line) => [line.materialId, line.quantity])).toEqual([['m1', 75], ['m2', 60]]);
    expect(addItemsToSheet(sheet, [item({ quantityUomId: 'drum', unit: 'drum' })])).toHaveProperty('problem');
  });
});
