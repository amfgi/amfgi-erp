jest.mock('@/lib/db/prisma', () => ({ prisma: {} }));

import { materialInventoryAccountProblem, type MaterialLedgerAccountSnapshot } from '@/lib/accounting/rules';
import { materialStockValue, splitFils, stockFils, stockVoidKey } from '@/lib/accounting/stockLedger';
import { correctedBillAmounts, supplierReturnFigures } from '@/lib/accounting/supplierPayables';

describe('stock value', () => {
  it('uses the batches, and the material price for stock without one', () => {
    expect(materialStockValue({ currentStock: 10, unitCost: 5, batches: [{ quantityAvailable: 4, unitCost: 2 }, { quantityAvailable: 6, unitCost: 3 }] })).toBe(26);
    expect(materialStockValue({ currentStock: 12, unitCost: 5, batches: [{ quantityAvailable: 10, unitCost: 2 }] })).toBe(30);
  });
  it('keeps every split equal to its total', () => {
    const rows = splitFils(1000, [{ amount: 3.333 }, { amount: 3.333 }, { amount: 3.334 }]);
    expect(rows.reduce((sum, row) => sum + row.fils, 0)).toBe(1000);
    expect(stockFils(-1.005)).toBe(-101);
    expect(stockVoidKey('dispatch-cogs:abc')).toBe('dispatch-cogs-void:abc');
  });
});

describe('goods sent back to the supplier', () => {
  const line = { materialId: 'm1', value: 50, share: 0.5, meta: null } as Parameters<typeof supplierReturnFigures>[0][number];
  it('takes the bill down by the value and its VAT', () => {
    expect(supplierReturnFigures([line], { subtotalFils: 10000, taxFils: 500 })).toEqual({
      inventory: [{ materialId: 'm1', fils: 5000 }],
      prepaidFils: 0,
      unbilledFils: 0,
      subtotalFils: 5000,
      taxFils: 250,
      leftoverFils: 0,
    });
  });
  it('never takes more than the bill holds', () => {
    expect(supplierReturnFigures([line], { subtotalFils: 3000, taxFils: 150 })).toMatchObject({ subtotalFils: 3000, taxFils: 150, leftoverFils: 2000 });
  });
});

describe('a corrected purchase price', () => {
  it('keeps the bill at the same VAT rate', () => {
    expect(correctedBillAmounts({ subtotalBefore: 1240, subtotalAfter: 1340, taxBefore: 62 })).toEqual({ taxAmount: 67, billAmount: 1407 });
    expect(correctedBillAmounts({ subtotalBefore: 100, subtotalAfter: 110.55, taxBefore: 0 })).toEqual({ taxAmount: 0, billAmount: 110.55 });
    // Rounding in the old VAT is not scaled up: 0.02 on 0.45 is 5%.
    expect(correctedBillAmounts({ subtotalBefore: 0.45, subtotalAfter: 450, taxBefore: 0.02, vatHundredths: 500 })).toEqual({ taxAmount: 22.5, billAmount: 472.5 });
    expect(correctedBillAmounts({ subtotalBefore: 280.94, subtotalAfter: 270, taxBefore: 14.07, vatHundredths: 500, roundingFils: 2.9 })).toEqual({ taxAmount: 13.5, billAmount: 283.5 });
    // A bill at another percent keeps it.
    expect(correctedBillAmounts({ subtotalBefore: 100, subtotalAfter: 200, taxBefore: 15, vatHundredths: 500 })).toEqual({ taxAmount: 30, billAmount: 230 });
  });
});

describe('the inventory account a material may use', () => {
  const account = {
    id: 'a', name: 'Raw material', companyId: 'c', parentId: null, isActive: true, systemKey: null, customerId: null, supplierId: null,
    childCount: 0, accountTypeId: 'ca', increaseSide: 'DEBIT', reportsOn: 'BALANCE_SHEET', normalSide: 'DEBIT', typeKey: 'current_assets', pettyCash: false,
  } as MaterialLedgerAccountSnapshot;
  it('is an active current asset leaf that is not cash', () => {
    expect(materialInventoryAccountProblem(account, null)).toBeNull();
    expect(materialInventoryAccountProblem({ ...account, isActive: false }, null)).toContain('inactive');
    expect(materialInventoryAccountProblem({ ...account, childCount: 1 }, null)).toContain('subaccounts');
    expect(materialInventoryAccountProblem({ ...account, pettyCash: true }, null)).toContain('cannot hold stock');
    expect(materialInventoryAccountProblem({ ...account, typeKey: 'income', accountTypeId: 'i', reportsOn: 'PROFIT_AND_LOSS' }, null)).toContain('current asset');
  });
});
