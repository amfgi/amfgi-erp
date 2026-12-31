import { overallCostWeightedProgress } from '@/lib/job-costing/overallProgress';
import { P } from '@/lib/permissions';
import { canViewMaterialCost, costsFor, hideCosts, withoutCostChanges } from '@/lib/permissions/materialCost';

const user = (...permissions: string[]) => ({ isSuperAdmin: false, permissions });

describe('who sees the material cost', () => {
  it('hides it from someone with only Materials View', () => {
    expect(canViewMaterialCost([P.MATERIAL_VIEW], false)).toBe(false);
    expect(canViewMaterialCost([P.MATERIAL_VIEW, P.JOB_VIEW, P.JOB_EDIT, P.REPORT_VIEW, P.SETTINGS_MANAGE], false)).toBe(false);
    expect(canViewMaterialCost([], false)).toBe(false);
  });

  it('shows it with any Transactions permission, with Materials create or edit, and to a super admin', () => {
    for (const permission of [P.TXN_STOCK_IN, P.TXN_STOCK_OUT, P.TXN_ADJUST, P.TXN_RECONCILE, P.MATERIAL_CREATE, P.MATERIAL_EDIT]) {
      expect(canViewMaterialCost([P.MATERIAL_VIEW, permission], false)).toBe(true);
    }
    expect(canViewMaterialCost([], true)).toBe(true);
  });
});

describe('data without the cost', () => {
  const material = {
    name: 'Resin',
    currentStock: 12,
    unitCost: 5,
    salePrice: 9,
    minSalePrice: 7,
    createdAt: new Date('2026-12-31'),
    batches: [{ quantityAvailable: 4, unitCost: 5, totalCost: 20 }],
  };

  it('keeps the quantity, the sale price and the minimum sale price', () => {
    expect(costsFor(user(P.MATERIAL_VIEW), material)).toEqual({
      ...material,
      unitCost: null,
      batches: [{ quantityAvailable: 4, unitCost: null, totalCost: null }],
    });
  });

  it('sends everything to someone who sees the cost', () => {
    expect(costsFor(user(P.TXN_STOCK_IN), material)).toBe(material);
  });

  it('hides the extra fields that are named', () => {
    expect(hideCosts({ value: 3, quantity: 2 }, ['value'])).toEqual({ value: null, quantity: 2 });
  });

  it('leaves the cost out of the change log', () => {
    const logs = [
      { id: '1', changes: { unitCost: { from: 1, to: 2 } } },
      { id: '2', changes: { 'Unit cost': { from: 1, to: 2 }, salePrice: { from: 3, to: 4 } } },
      { id: '3', changes: {} },
    ];
    expect(withoutCostChanges(logs)).toEqual([
      { id: '2', changes: { salePrice: { from: 3, to: 4 } } },
      { id: '3', changes: {} },
    ]);
  });
});

it('weights the job progress by the budget of each line', () => {
  const line = (totalQuotedMaterialCost: number, percentComplete: number) => ({ totalQuotedMaterialCost, progress: { percentComplete } });
  expect(overallCostWeightedProgress([line(300, 100), line(100, 0)])).toBe(75);
  expect(overallCostWeightedProgress([line(0, 100), line(0, 0)])).toBe(50);
  expect(overallCostWeightedProgress([])).toBe(0);
});
