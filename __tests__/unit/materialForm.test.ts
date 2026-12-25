import { materialCreatePayload, materialFormChanges, materialFormError, materialFormPayload, materialFormState } from '@/lib/materials/materialForm';
import { averageStockCost, materialStockState, missingMaterialFields } from '@/lib/materials/materialProfile';
import { buildMaterialTransactionReportRows, buildPurchaseValueLookup } from '@/lib/materials/materialTransactionReport';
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
    expect(entry('REVERSAL', 6, 'Receipt cancellation for GR-7 - batch B1')).toMatchObject({ direction: 'out', receiptNote: 'Receipt GR-7 cancelled' });
    expect(entry('REVERSAL', 6, 'Receipt adjustment for GR-7 - batch B1. Reason: x')).toMatchObject({ direction: 'out', receiptNote: 'Receipt GR-7 adjusted' });
    expect(buildMaterialTransactionReportRows([{ ...stockIn('t1', -4, null, null), type: 'ADJUSTMENT', totalCost: -14 }])[0].value).toBe(14);
    expect(entry('REVERSAL', 6, 'Reversal of STOCK_OUT - x').direction).toBeNull();
  });
});
