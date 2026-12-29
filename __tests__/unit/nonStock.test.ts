import { isNonStock, movementCost, movementLinks } from '@/lib/materials/nonStock';
import { emptyProformaRow, pickedUnitPrice, rowMoney, withPickedMaterial, withProduct } from '@/lib/sales/proformaDocument';
import { materialBatchStock } from '@/lib/stock/materialBatchStock';
import { issueCostAfterCorrection } from '@/lib/stock/movedStockCost';

const screw = { id: 'm1', name: 'Screw', stockType: 'Non-Stock' };
const resin = { id: 'm2', name: 'Resin', stockType: 'Raw Material' };

describe('Non-Stock materials', () => {
  it('moves at a cost of zero, other types at their cost', () => {
    expect([isNonStock('Non-Stock'), isNonStock('non-stock '), isNonStock('Raw Material'), isNonStock(null)]).toEqual([true, true, false, false]);
    expect([movementCost('Non-Stock', 5), movementCost('Raw Material', 5)]).toEqual([0, 5]);
    const links = [{ batchId: 'b', quantity: 2, unitCost: 3, costAmount: 6 }];
    expect(movementLinks('Non-Stock', links)).toEqual([{ batchId: 'b', quantity: 2, unitCost: 0, costAmount: 0 }]);
    expect(movementLinks('Raw Material', links)).toBe(links);
  });

  it('shows stock on hand by quantity only', () => {
    const received = new Date('2026-12-01');
    const batch = {
      id: 'b1', batchNumber: 'B1', warehouseId: 'w1', warehouseName: 'Main', quantityAvailable: 10, unitCost: 2,
      receiptNumber: 'R1', supplierName: null, transfer: null, receivedDate: received, createdAt: received,
    };
    const stock = materialBatchStock({ currentStock: 12, unitCost: 2, batches: [batch], stockType: 'Non-Stock' });
    expect(stock).toMatchObject({ quantity: 12, value: 0 });
    expect(stock.rows).toMatchObject([{ quantity: 10, unitCost: 2, value: 0 }]);
  });

  it('stays at zero when a receipt price is corrected', () => {
    const base = { layerUnitCostBefore: 2, layerUnitCostAfter: 3 };
    expect(issueCostAfterCorrection({ ...base, stockType: 'Non-Stock', issueUnitCost: 0 })).toBe(0);
    expect(issueCostAfterCorrection({ ...base, stockType: 'Raw Material', issueUnitCost: 2 })).toBe(3);
    expect(issueCostAfterCorrection({ ...base, layerUnitCostBefore: 0, stockType: 'Raw Material', issueUnitCost: 0 })).toBe(3);
  });

  it('starts at 0.00 on a proforma and keeps a typed price', () => {
    expect(pickedUnitPrice('', undefined, 4, true)).toBe('0.00');
    expect(pickedUnitPrice('9', undefined, 4, true)).toBe('9');
    expect(pickedUnitPrice('0.00', '0.00', 4)).toBe('4.00');
  });

  it('counts a 0.00 line for a Non-Stock material only', () => {
    const row = { ...withPickedMaterial(emptyProformaRow(), screw), quantity: '50', unitPrice: '0.00' };
    expect(rowMoney(row, false)).toEqual({ quantity: 50, unitPriceFils: 0, percent: 100, totalFils: 0 });
    expect(rowMoney({ ...row, unitPrice: '' }, false)).toMatchObject({ totalFils: 0 });
    expect(rowMoney({ ...row, unitPrice: '0.5' }, false)).toMatchObject({ totalFils: 2500 });
    expect(rowMoney({ ...row, quantity: '' }, false)).toBeNull();
    expect(rowMoney({ ...withPickedMaterial(row, resin), quantity: '50', unitPrice: '0.00' }, false)).toBeNull();
    expect(rowMoney(withProduct(row, ''), false)).toBeNull();
  });
});
