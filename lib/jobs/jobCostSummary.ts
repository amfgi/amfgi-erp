/** What a job cost in material and workmanship together. Both parts come from their own tab, nothing is worked out again here. */

import { salaryLeftOutText, type JobWorkmanship } from '@/lib/jobs/jobWorkmanship';

export type MaterialCostRow = { netConsumed: number; netCost: number | null };

/** Whole cents, rounded as the amounts on the page are. */
function cents(value: number) {
  return Math.sign(value) * Math.round(Number((Math.abs(value) * 100).toFixed(4))) + 0;
}

/** Rounded to the cent, so the total shown is the total that is added up. */
export function totalMaterialValue(rows: Array<{ netCost: number | null }>) {
  return cents(rows.reduce((sum, row) => sum + (row.netCost ?? 0), 0)) / 100;
}

export type JobCostTotals = { material: number; workmanship: number; total: number };

/**
 * The two totals and their sum. Null for a user who may not see both: with the sum and one part the other is known.
 * Null too when there is nothing to add up.
 */
export function jobCostTotals(rows: MaterialCostRow[], showCost: boolean, workmanship: JobWorkmanship): JobCostTotals | null {
  if (!showCost || !workmanship.showSalary || workmanship.totals.salary === undefined) return null;
  if (rows.length === 0 && workmanship.employees.length === 0) return null;
  const material = totalMaterialValue(rows);
  const salary = workmanship.totals.salary;
  return { material, workmanship: salary, total: (cents(material) + cents(salary)) / 100 };
}

const count = (value: number, one: string, more: string) => `${value} ${value === 1 ? one : more}`;

/** Used material without any cost. */
export function materialGapText(rows: MaterialCostRow[], showCost: boolean) {
  if (!showCost) return null;
  const missing = rows.filter((row) => Math.abs(row.netConsumed) >= 0.0005 && Math.abs(row.netCost ?? 0) < 0.005).length;
  return missing > 0 ? `${count(missing, 'material has', 'materials have')} no value and ${missing === 1 ? 'adds' : 'add'} nothing to the total.` : null;
}

/** What keeps the workmanship total from being complete or exact. */
export function workmanshipGapTexts({ showSalary, employees, totals, notEntered }: JobWorkmanship): string[] {
  const estimated = showSalary ? employees.filter((employee) => employee.estimated).length : 0;
  return [
    showSalary ? salaryLeftOutText(totals.employeesWithoutSalary) : null,
    estimated > 0 ? `The salary of ${count(estimated, 'employee is', 'employees is')} estimated.` : null,
    notEntered.length > 0 ? `${count(notEntered.length, 'scheduled employee has', 'scheduled employees have')} days without attendance. Those days are not counted.` : null,
  ].filter((text) => text !== null);
}
