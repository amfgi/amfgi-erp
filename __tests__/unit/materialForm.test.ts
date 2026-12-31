import { materialCreatePayload, materialFormChanges, materialFormError, materialFormPayload, materialFormState } from '@/lib/materials/materialForm';
import { newMaterialUoms, packingUnitsProblem, priceAfterUnitChange, salePriceIn } from '@/lib/materials/materialUnits';
import { averageStockCost, materialStockState, missingMaterialFields } from '@/lib/materials/materialProfile';
import { addRunningStock, buildMaterialTransactionReportRows, isOpeningStockBatch, buildPurchaseValueLookup } from '@/lib/materials/materialTransactionReport';
import type { Material } from '@/store/hooks';

const material: Material = {
  id: 'm1', companyId: 'c1', name: 'Acetone', description: 'Solvent', unit: 'kg', category: 'Solvent', warehouse: 'Chemical Store',
  stockType: 'Consumable', allowNegativeConsumption: false, externalItemName: 'SOL-1', ids: 'a, b', currentStock: 121, reorderLevel: 20,
  unitCost: 4, salePrice: 7, isActive: true, stockValue: 584.8, incomeAccountId: 'i1',
};

describe('material form', () => {
  it('sends null for a cleared field, so it is really cleared', () => {
    const form = { ...materialFormState(material), description: ' ', category: '', warehouse: '', externalItemName: '', salePrice: '' };
    expect(materialFormPayload(form, 0)).toMatchObject({ description: null, category: null, warehouse: null, externalItemName: null, salePrice: null, unitCost: 4 });
  });

  it('saves, clears, logs and checks the minimum sale price', () => {
    const before = materialFormState({ ...material, minSalePrice: 5 });
    expect(materialFormPayload(before, 0)).toMatchObject({ salePrice: 7, minSalePrice: 5 });
    expect(materialFormPayload({ ...before, minSalePrice: '' }, 0)).toMatchObject({ minSalePrice: null });
    expect(materialFormChanges(before, { ...before, minSalePrice: '6' }, String)).toEqual({ minSalePrice: { from: 5, to: 6 } });
    expect(materialFormError({ ...before, minSalePrice: '7' }, before)).toBeNull();
    expect(materialFormError({ ...before, minSalePrice: '7.5' }, before)).toBe('Minimum sale price cannot be more than the sale price');
  });

  it('leaves empty fields out when creating', () => {
    const payload = materialCreatePayload({ ...materialFormState(), name: 'New', unit: 'kg', stockType: 'Other', unitCost: '2', openingStock: '5' }, 0);
    expect(payload).toMatchObject({ name: 'New', unitCost: 2, currentStock: 5 });
    expect(Object.values(payload)).not.toContain(null);
  });

  it('logs only what changed', () => {
    const before = materialFormState(material);
    const after = { ...before, category: '', reorderLevel: '20.0', incomeAccountId: 'i2' };
    expect(materialFormChanges(before, after, (id) => id.toUpperCase())).toEqual({
      category: { from: 'Solvent', to: null },
      incomeAccount: { from: 'I1', to: 'I2' },
    });
    expect(materialFormChanges(before, before, String)).toEqual({});
  });

  it('checks the form', () => {
    const form = materialFormState(material);
    expect(materialFormError(form, form)).toBeNull();
    expect(materialFormError({ ...form, unitCost: '' }, form)).toBe('Unit cost is required');
    expect(materialFormError({ ...form, reorderLevel: '-1' }, form)).toBe('Reorder level cannot be negative');
    expect(materialFormError({ ...form, stockType: 'Stock Assembly', unitCost: '' }, form)).toBeNull();
    const noWarehouse = { ...form, warehouse: '' };
    expect(materialFormError(noWarehouse, null)).toBe('Default warehouse is required');
    expect(materialFormError(noWarehouse, form)).toBe('Default warehouse is required');
    expect(materialFormError(noWarehouse, noWarehouse)).toBeNull();
  });
});

describe('material profile', () => {
  it('reads the stock state and the average cost', () => {
    expect(materialStockState({ currentStock: 20, reorderLevel: 20 })).toBe('low');
    expect(materialStockState({ currentStock: 0, reorderLevel: null })).toBe('empty');
    expect(averageStockCost(material)).toBeCloseTo(4.833, 3);
    expect(averageStockCost({ currentStock: 0, stockValue: 0 })).toBeNull();
  });

  it('names what is not set', () => {
    expect(missingMaterialFields(material)).toEqual(['packing units', 'weight', 'dimension']);
  });
});

describe('material movement', () => {
  const stockIn = (id: string, quantity: number, notes: string | null, batchId: string | null) => ({
    id, type: 'STOCK_IN' as const, quantity, totalCost: 0, averageCost: 0, date: new Date('2026-12-14'), notes, isDeliveryNote: false,
    deliveryNoteId: null, parentTransactionId: null, referenceType: null, sourceModule: 'stock', counterpartCompany: null, jobId: null, job: null,
    warehouse: null, deliveryNote: null, material: { unit: 'kg', unitCost: 9 },
    batchesUsed: batchId ? [{ batch: { id: batchId, receiptNumber: null, supplier: 'Opening Balance', supplierRef: null } }] : [],
    parent: null,
  });

  it('values a purchase at its receipt cost, not at the unit cost of today', () => {
    const purchaseValueByReceipt = buildPurchaseValueLookup([{ receiptNumber: 'R1', quantityReceived: 10, totalCost: 40 }]);
    const rows = buildMaterialTransactionReportRows([stockIn('t1', 10, '[RECEIPT:R1]', null)], { purchaseValueByReceipt });
    expect(rows).toHaveLength(1);
    expect(rows[0].value).toBe(40);
  });

  it('does not list opening stock a second time as a purchase', () => {
    expect(buildMaterialTransactionReportRows([stockIn('t1', 10, null, 'b1')], { openingBatchIds: new Set(['b1']) })).toEqual([]);
  });

  it('says which way the stock went', () => {
    const entry = (type: 'STOCK_OUT' | 'TRANSFER_IN' | 'TRANSFER_OUT' | 'ADJUSTMENT' | 'REVERSAL', quantity: number, notes: string | null = null) =>
      buildMaterialTransactionReportRows([{ ...stockIn('t1', quantity, notes, null), type }])[0];
    expect(buildMaterialTransactionReportRows([stockIn('t1', 5, '[RECEIPT:R1]', null)])[0].direction).toBe('in');
    expect(entry('STOCK_OUT', 5).direction).toBe('out');
    expect(entry('TRANSFER_IN', 5).direction).toBe('in');
    expect(entry('TRANSFER_OUT', 5).direction).toBe('out');
    expect(entry('ADJUSTMENT', 5).direction).toBe('in');
    expect(entry('ADJUSTMENT', -5).direction).toBe('out');
    expect(entry('REVERSAL', 6, 'Receipt cancellation for GR-7 - batch B1')).toMatchObject({ direction: 'out', detail: 'Receipt GR-7 cancelled' });
    expect(entry('REVERSAL', 6, 'Receipt adjustment for GR-7 - batch B1. Reason: x')).toMatchObject({ direction: 'out', detail: 'Receipt GR-7 adjusted' });
    expect(buildMaterialTransactionReportRows([{ ...stockIn('t1', -4, null, null), type: 'ADJUSTMENT', totalCost: -14 }])[0].value).toBe(14);
    expect(entry('REVERSAL', 6, 'Reversal of STOCK_OUT - x').direction).toBeNull();
  });

  it('keeps the stock the same when goods move between own warehouses', () => {
    const move = { quantity: 4, counterpartCompany: 'Store B', warehouse: { name: 'Store A' }, referenceType: 'warehouse_transfer' };
    const at = (day: string) => new Date(`2026-12-${day}`);
    const rows = buildMaterialTransactionReportRows([
      { ...stockIn('a', 10, '[RECEIPT:R1]', null), date: at('10') },
      { ...stockIn('b', 4, null, null), ...move, type: 'TRANSFER_OUT', date: at('11') },
      { ...stockIn('c', 4, null, null), ...move, type: 'TRANSFER_IN', date: at('11') },
      { ...stockIn('d', 3, null, null), type: 'STOCK_OUT', date: at('12') },
      { ...stockIn('e', 2, null, null), type: 'TRANSFER_OUT', counterpartCompany: 'other-company', date: at('13') },
    ]);
    const { stockAfter, difference } = addRunningStock(rows, 5);
    expect(rows.filter((row) => row.direction === 'moved').map((row) => row.detail)).toEqual(['Store A → Store B']);
    expect(Object.fromEntries(stockAfter)).toEqual({ e: 5, 'stock-out:d': 7, b: 10, 'receipt:R1': 10 });
    expect(difference).toBe(0);
  });

  it('works out the stock of one day in the order the entries were made', () => {
    const made = (time: string) => new Date(`2026-12-14T${time}:00Z`);
    const rows = buildMaterialTransactionReportRows([
      { ...stockIn('a', 6, '[RECEIPT:R1]', null), createdAt: made('07:34') },
      { ...stockIn('b', 6, 'Receipt cancellation for R1 - batch B1', null), type: 'REVERSAL', createdAt: made('07:36') },
      { ...stockIn('c', 5, '[RECEIPT:R2]', null), createdAt: made('07:43') },
      { ...stockIn('d', 2, null, null), type: 'STOCK_OUT', createdAt: made('08:10') },
      { ...stockIn('e', 1, null, null), type: 'TRANSFER_OUT', referenceType: 'warehouse_transfer', createdAt: made('09:00') },
    ]);
    const { stockAfter, difference } = addRunningStock(rows, 3);
    expect([...stockAfter]).toEqual([['e', 3], ['stock-out:d', 3], ['receipt:R2', 5], ['b', 0], ['receipt:R1', 6]]);
    expect(difference).toBe(0);
  });

  it('agrees with the stock on hand and says what the entries do not explain', () => {
    const rows = buildMaterialTransactionReportRows([
      { ...stockIn('a', 10, '[RECEIPT:R1]', null) },
      { ...stockIn('b', 10, null, null), type: 'STOCK_OUT' },
    ]);
    const { stockAfter, difference } = addRunningStock(rows, 6);
    expect(stockAfter.get('stock-out:b')).toBe(6);
    expect(stockAfter.get('receipt:R1')).toBe(16);
    expect(difference).toBe(6);
  });

  it('lists a return of a later day by itself and takes one of the same day off its dispatch', () => {
    const parent = { id: 'b', date: new Date('2026-12-12'), jobId: null, isDeliveryNote: false, deliveryNoteId: null, job: null };
    const back = (id: string, day: string, quantity: number) => ({
      ...stockIn(id, quantity, null, null), type: 'RETURN' as const, parentTransactionId: 'b', parent, date: new Date(day),
    });
    const rows = buildMaterialTransactionReportRows([
      { ...stockIn('a', 20, '[RECEIPT:R1]', null), date: new Date('2026-12-10') },
      { ...stockIn('b', 10, null, null), type: 'STOCK_OUT', date: new Date('2026-12-12') },
      back('c', '2026-12-12', 1),
      back('d', '2026-12-14', 4),
    ]);
    const { stockAfter, difference } = addRunningStock(rows, 15);
    expect(Object.fromEntries(stockAfter)).toEqual({ d: 15, 'stock-out:b': 11, 'receipt:R1': 20 });
    expect(rows.find((row) => row.id === 'd')).toMatchObject({ kindLabel: 'Return', direction: 'in' });
    expect(difference).toBe(0);
  });

  it('puts an entry made just after midnight in Dubai on its own day', () => {
    const rows = buildMaterialTransactionReportRows([
      { ...stockIn('a', 10, '[RECEIPT:R1]', null), date: new Date('2026-12-26') },
      { ...stockIn('b', 10, 'Receipt cancellation for R1 - batch B1', null), type: 'REVERSAL', date: new Date('2026-12-25T21:00:00Z') },
    ]);
    const { stockAfter } = addRunningStock(rows, 0);
    expect(rows.map((row) => row.date)).toEqual(['26-12-2026', '26-12-2026']);
    expect(Object.fromEntries(stockAfter)).toEqual({ b: 0, 'receipt:R1': 10 });
  });

  it('does not take an adjustment for opening stock because of the reason typed on it', () => {
    const batch = { batchNumber: 'ADJ-1', supplier: 'Manual Adjustment', receiptNumber: null, notes: 'Opening balance correction' };
    expect(isOpeningStockBatch(batch)).toBe(false);
    expect(isOpeningStockBatch({ ...batch, batchNumber: 'B-1' })).toBe(true);
  });
});

describe('buying and selling unit', () => {
  const uom = (id: string, unitName: string, factorToBase: number) => ({
    id, unitId: `u-${id}`, unitName, isBase: factorToBase === 1, parentUomId: null, factorToParent: factorToBase, factorToBase,
  });
  const resin: Material = { ...material, materialUoms: [uom('kg', 'kg', 1), uom('drum', 'Drum', 190)] };

  it('works the sale price out for another unit, and leaves a typed price alone', () => {
    expect(priceAfterUnitChange(resin, '7.00', 'Drum')).toBe('1330.00');
    expect(priceAfterUnitChange(resin, '1330.00', 'kg')).toBe('7.00');
    expect(priceAfterUnitChange(resin, '6.50', 'Drum')).toBe('6.50');
    expect(priceAfterUnitChange(resin, '7.00', 'pcs')).toBe('7.00');
    expect(priceAfterUnitChange({ ...resin, salePrice: null }, '7.00', 'Drum')).toBe('7.00');
    expect(salePriceIn({ ...resin, salePrice: 1330, sellingUomId: 'drum' }, 'kg')).toBe('7.00');
    // A price under 0.01 is left empty to type in, and comes back with the old unit.
    const cheap = { ...resin, salePrice: 0.5, sellingUomId: 'drum' };
    expect(priceAfterUnitChange(cheap, '0.50', 'kg')).toBe('');
    expect(priceAfterUnitChange(cheap, '', 'Drum')).toBe('0.50');
    expect(priceAfterUnitChange(resin, '', 'Drum')).toBe('');
  });

  it('sends the chosen units, and null for the base unit', () => {
    const form = materialFormState({ ...resin, buyingUomId: 'drum' });
    expect(materialFormPayload(form, 0)).toMatchObject({ buyingUnitId: 'u-drum', sellingUnitId: null });
    const names = (id: string) => (id ? 'Drum' : 'kg');
    expect(materialFormChanges(form, { ...form, sellingUnitId: 'u-drum' }, String, names)).toEqual({ sellingUnit: { from: 'kg', to: 'Drum' } });
  });

  it('checks and works out the packing units of a new material', () => {
    const units = [{ id: 'k', name: 'kg' }, { id: 'd', name: 'Drum' }, { id: 'p', name: 'Pallet' }];
    const rows = [{ unitId: 'd', factorToParent: 190 }, { unitId: 'p', parentUnitId: 'd', factorToParent: 4 }];
    expect(newMaterialUoms(units, 'kg', rows).map((row) => row.factorToBase)).toEqual([1, 190, 760]);
    expect(packingUnitsProblem('k', rows)).toBeNull();
    expect(packingUnitsProblem('d', rows)).toMatch('base unit');
    expect(packingUnitsProblem('k', [...rows].reverse())).toMatch('does not have');
  });
});
