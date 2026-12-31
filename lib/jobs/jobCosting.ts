/** Budget against consumption of one job, as shown on the job details page, its print and its Excel file. */

import { jobTotal } from '@/lib/customers/customerJobMoney';

export type CostingMethod = 'FIFO' | 'MOVING_AVERAGE' | 'CURRENT_PRICE';

export const COSTING_METHODS: Array<{ id: CostingMethod; label: string }> = [
  { id: 'FIFO', label: 'FIFO' },
  { id: 'MOVING_AVERAGE', label: 'Moving average' },
  { id: 'CURRENT_PRICE', label: 'Current price' },
];

export type DispatchDay = { qty: number; cost: number };

export interface MaterialConsumption {
  materialId: string;
  materialName: string;
  unit: string;
  totalQuantity: number;
  totalCost: number;
  dispatchByDate?: Record<string, DispatchDay>;
}

export type MaterialBudget = { qty: number; cost: number; name: string; unit: string };

export type BudgetActualRow = {
  materialId: string;
  materialName: string;
  unit: string;
  budgetQty: number;
  budgetCost: number;
  actualQty: number;
  actualCost: number;
  dispatchByDate: Record<string, DispatchDay>;
};

export type UnitTotal = { unit: string; byDate: Record<string, number>; totalQty: number };

export function variancePercent(actual: number, budget: number) {
  if (budget === 0) return actual === 0 ? 0 : 100;
  return ((actual - budget) / Math.abs(budget)) * 100;
}

function dispatchDays(days: Record<string, DispatchDay> | undefined) {
  const result: Record<string, DispatchDay> = {};
  for (const [key, day] of Object.entries(days ?? {})) {
    const qty = Number(day?.qty);
    const cost = Number(day?.cost);
    if (key && Number.isFinite(qty) && Number.isFinite(cost)) result[key] = { qty, cost };
  }
  return result;
}

/** One row for every material that is in the budget, was issued, or both. */
export function budgetActualRows(budget: Map<string, MaterialBudget>, consumption: MaterialConsumption[]): BudgetActualRow[] {
  const merged = new Map<string, BudgetActualRow>();
  for (const [materialId, item] of budget) {
    merged.set(materialId, {
      materialId,
      materialName: item.name,
      unit: item.unit,
      budgetQty: item.qty,
      budgetCost: item.cost,
      actualQty: 0,
      actualCost: 0,
      dispatchByDate: {},
    });
  }
  for (const item of consumption) {
    const row = merged.get(item.materialId);
    merged.set(item.materialId, {
      materialId: item.materialId,
      materialName: row?.materialName || item.materialName,
      unit: row?.unit || item.unit,
      budgetQty: row?.budgetQty ?? 0,
      budgetCost: row?.budgetCost ?? 0,
      actualQty: item.totalQuantity,
      actualCost: item.totalCost,
      dispatchByDate: dispatchDays(item.dispatchByDate),
    });
  }
  return [...merged.values()].sort((a, b) => a.materialName.localeCompare(b.materialName));
}

export function costingTotals(totalBudget: number, totalActual: number) {
  return {
    totalBudget,
    totalActual,
    totalVariance: totalActual - totalBudget,
    totalVariancePct: variancePercent(totalActual, totalBudget),
    consumptionPct: totalBudget > 0 ? (totalActual / totalBudget) * 100 : 0,
  };
}

export type CostingTotals = ReturnType<typeof costingTotals>;

/** Every day with a dispatch or return, oldest first, as yyyy-mm-dd. */
export function dispatchDateKeys(rows: BudgetActualRow[]) {
  return [...new Set(rows.flatMap((row) => Object.keys(row.dispatchByDate)))].sort();
}

/** One total per unit, because kg, liters and pieces can't be added together. */
export function unitTotals(rows: BudgetActualRow[]): UnitTotal[] {
  const byUnit = new Map<string, UnitTotal>();
  for (const row of rows) {
    for (const [key, day] of Object.entries(row.dispatchByDate)) {
      const total = byUnit.get(row.unit) ?? { unit: row.unit, byDate: {}, totalQty: 0 };
      total.byDate[key] = (total.byDate[key] ?? 0) + day.qty;
      total.totalQty += day.qty;
      byUnit.set(row.unit, total);
    }
  }
  return [...byUnit.values()];
}

/** Heading of a day column: "31 Oct", or "31 Oct 26" when the days are in more than one year. */
export function shortDay(key: string, withYear: boolean) {
  const [year, month, day] = key.split('-').map(Number);
  if (!year || !month || !day) return key;
  const label = new Date(Date.UTC(year, month - 1, day)).toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' });
  return `${String(day).padStart(2, '0')} ${label}${withYear ? ` ${String(year).slice(-2)}` : ''}`;
}

export type UnitMovement = { unit: string; dispatched: number; net: number };

/** Material issued to a job, one line per unit, the largest first. */
export function movementByUnit(rows: Array<{ unit: string; dispatched: number; netConsumed: number }>): UnitMovement[] {
  const byUnit = new Map<string, UnitMovement>();
  for (const row of rows) {
    const total = byUnit.get(row.unit) ?? { unit: row.unit, dispatched: 0, net: 0 };
    total.dispatched += row.dispatched;
    total.net += row.netConsumed;
    byUnit.set(row.unit, total);
  }
  return [...byUnit.values()].sort((a, b) => b.net - a.net || a.unit.localeCompare(b.unit));
}

/** What the job itself is worth on its details page: the LPO value, or the job work value, as on the job list. */
export function jobValueShown(job: { jobWorkValue?: number | string | null; lpoValue?: number | string | null }) {
  const fils = (value: number | string | null | undefined) => Math.round(Number(value ?? 0) * 100);
  const total = jobTotal({ lpoFils: fils(job.lpoValue), workFils: fils(job.jobWorkValue) });
  return total && { value: total.totalFils / 100, source: total.source };
}
