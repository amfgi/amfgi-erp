import {
  budgetActualRows,
  costingTotals,
  dispatchDateKeys,
  jobValueShown,
  movementByUnit,
  shortDay,
  unitTotals,
  type MaterialConsumption,
} from '@/lib/jobs/jobCosting';

const budget = new Map([
  ['resin', { qty: 10, cost: 100, name: 'Resin', unit: 'kg' }],
  ['catalyst', { qty: 2, cost: 50, name: 'Catalyst', unit: 'liter' }],
]);
const consumption: MaterialConsumption[] = [
  {
    materialId: 'resin', materialName: 'Resin', unit: 'kg', totalQuantity: 7, totalCost: 70,
    dispatchByDate: { '2026-10-14': { qty: 9, cost: 90 }, '2026-10-15': { qty: -2, cost: -20 } },
  },
  { materialId: 'mat', materialName: 'Fiber mat', unit: 'kg', totalQuantity: 3, totalCost: 30, dispatchByDate: { '2026-10-11': { qty: 3, cost: 30 } } },
];

describe('budget against consumption', () => {
  it('keeps materials that are only budgeted and only issued', () => {
    const rows = budgetActualRows(budget, consumption);
    expect(rows.map((row) => [row.materialName, row.budgetQty, row.actualQty])).toEqual([
      ['Catalyst', 2, 0],
      ['Fiber mat', 0, 3],
      ['Resin', 10, 7],
    ]);
    expect(dispatchDateKeys(rows)).toEqual(['2026-10-11', '2026-10-14', '2026-10-15']);
  });

  it('totals quantity per unit, never across units', () => {
    const mixed = budgetActualRows(new Map(), [
      ...consumption,
      { materialId: 'c', materialName: 'Catalyst', unit: 'liter', totalQuantity: 1, totalCost: 5, dispatchByDate: { '2026-10-14': { qty: 1, cost: 5 } } },
    ]);
    expect(unitTotals(mixed).map((total) => [total.unit, total.totalQty])).toEqual([['liter', 1], ['kg', 10]]);
  });

  it('works out variance and budget consumed', () => {
    expect(costingTotals(200, 150)).toMatchObject({ totalVariance: -50, totalVariancePct: -25, consumptionPct: 75 });
    expect(costingTotals(0, 10)).toMatchObject({ totalVariancePct: 100, consumptionPct: 0 });
  });
});

describe('job details figures', () => {
  it('lists material movement per unit, the largest first', () => {
    expect(movementByUnit([
      { unit: 'liter', dispatched: 5, netConsumed: 4 },
      { unit: 'kg', dispatched: 20, netConsumed: 18 },
      { unit: 'kg', dispatched: 1, netConsumed: 1 },
    ])).toEqual([{ unit: 'kg', dispatched: 21, net: 19 }, { unit: 'liter', dispatched: 5, net: 4 }]);
  });

  it('shows the LPO value, then the work value, as the job list does', () => {
    expect(jobValueShown({ jobWorkValue: 10, lpoValue: '20.55' })).toEqual({ value: 20.55, source: 'lpo' });
    expect(jobValueShown({ jobWorkValue: 10, lpoValue: null })).toEqual({ value: 10, source: 'work' });
    expect(jobValueShown({})).toBeNull();
  });

  it('adds the year to a day only when asked', () => {
    expect(shortDay('2026-10-01', false)).toBe('01 Oct');
    expect(shortDay('2026-10-01', true)).toBe('01 Oct 26');
  });
});
