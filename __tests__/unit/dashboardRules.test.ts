import {
  balanceHint,
  chequesDueText,
  dashboardAccess,
  pendingLeaveText,
  pickDashboardFigures,
} from '@/lib/dashboard/dashboardRules';
import { P } from '@/lib/permissions';
import { canViewMaterialCost } from '@/lib/permissions/materialCost';
import { warehouseStockValues } from '@/lib/stock/warehouseValue';

const access = (...permissions: string[]) =>
  dashboardAccess((permission) => permissions.includes(permission), false, canViewMaterialCost(permissions, false));

describe('dashboard access', () => {
  it('asks only for what the API allows', () => {
    expect(access(P.TXN_STOCK_OUT)).toMatchObject({ stock: true, integrity: true, batches: false, materials: false, corrections: false });
    expect(access(P.TXN_STOCK_IN)).toMatchObject({ batches: true, materials: false, corrections: false });
    expect(access(P.HR_COMPENSATION_VIEW)).toMatchObject({ payPackages: false, any: false });
    expect(access(P.JOB_VIEW)).toMatchObject({ jobs: true, stock: false, any: true });
    expect(access(P.SUPPLIER_VIEW).any).toBe(false);
  });

  it('keeps the stock value from someone with only Materials View', () => {
    expect(access(P.MATERIAL_VIEW)).toMatchObject({ stock: false, valuation: true, materials: true, integrity: true });
    expect(access(P.MATERIAL_VIEW, P.TXN_STOCK_OUT)).toMatchObject({ stock: true });
  });
});

describe('dashboard figures', () => {
  const list = (...keys: string[]) => keys.map((key) => ({ key }));

  it('shows four large figures and leaves the rest in their rows', () => {
    const result = pickDashboardFigures(list('a', 'b', 'c', 'd'), list('e'), list('f'));
    expect(result).toEqual({ main: list('a', 'b', 'c', 'd'), stock: list('e'), people: list('f') });
  });

  it('moves small figures up when the user may see fewer main ones, and shows none twice', () => {
    const result = pickDashboardFigures([{ key: 'a' }, false], list('b', 'c'), list('d', 'e'));
    expect(result).toEqual({ main: list('a', 'b', 'c', 'd'), stock: [], people: list('e') });
  });
});

describe('dashboard texts', () => {
  it('explains a balance that is more than the unpaid bills', () => {
    expect(balanceHint({ total: 0, open: 0, openCount: 0 }, 'bill')).toBe('No unpaid bill');
    expect(balanceHint({ total: 10.3, open: 10.3, openCount: 2 }, 'invoice')).toBe('2 unpaid invoices');
    expect(balanceHint({ total: 419.5, open: 220.5, openCount: 2 }, 'invoice')).toBe('2 invoices 220.50, other entries 199.00');
    expect(balanceHint({ total: 118.1, open: 119.1, openCount: 3 }, 'bill')).toBe('3 bills 119.10, other entries -1.00');
    expect(balanceHint({ total: 5, open: 0, openCount: 0 }, 'bill')).toBe('No unpaid bill, other entries 5.00');
  });

  it('names a single cheque and adds up several by direction', () => {
    const cheque = { key: '1', type: 'RECEIVABLE' as const, partyName: 'Asif', date: '2026-12-18', amount: 0.1 };
    const money = (amount: number) => `AED ${amount.toFixed(2)}`;
    expect(chequesDueText([cheque], money)).toMatchObject({ title: '1 cheque to clear, AED 0.10' });
    const several = chequesDueText(
      [cheque, { ...cheque, key: '2', amount: 0.2 }, { ...cheque, key: '3', type: 'PAYABLE', amount: 5 }],
      money,
    );
    expect(several.title).toBe('3 cheques to clear');
    expect(several.detail).toContain('AED 0.30 received, AED 5.00 given');
  });

  it('lists the first leave requests and counts the others', () => {
    const rows = [
      { employeeName: 'Saeed', startDate: '2026-12-25', endDate: '2026-12-25' },
      { employeeName: 'Farhan', startDate: '2026-12-30', endDate: '2027-01-02' },
    ];
    expect(pendingLeaveText(rows, 4)).toBe('Saeed, 25 Dec. Farhan, 30 Dec to 2 Jan. And 2 more.');
  });
});

describe('stock value by warehouse', () => {
  const main = { id: 'w1', name: 'Main' };
  const side = { id: 'w2', name: 'Side' };

  it('uses batch cost, so the warehouses add up to the total', () => {
    const rows = warehouseStockValues({
      materials: [{ id: 'm1', unitCost: 99 }, { id: 'm2', unitCost: 3 }],
      batches: [
        { materialId: 'm1', warehouse: main, quantityAvailable: 10, unitCost: 2 },
        { materialId: 'm1', warehouse: side, quantityAvailable: 5, unitCost: 4 },
        { materialId: 'm1', warehouse: null, quantityAvailable: 1, unitCost: 7 },
        { materialId: 'inactive', warehouse: main, quantityAvailable: 10, unitCost: 100 },
      ],
      stocks: [
        { materialId: 'm1', warehouse: main, currentStock: 10 },
        { materialId: 'm2', warehouse: main, currentStock: 4 },
        { materialId: 'inactive', warehouse: main, currentStock: 10 },
      ],
    });
    expect(rows).toEqual([
      { warehouseId: 'w1', warehouseName: 'Main', materialCount: 2, stockValue: 32 },
      { warehouseId: 'w2', warehouseName: 'Side', materialCount: 1, stockValue: 20 },
      { warehouseId: 'none', warehouseName: 'No warehouse', materialCount: 1, stockValue: 7 },
    ]);
  });
});
