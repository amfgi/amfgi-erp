import * as XLSX from 'xlsx-js-style';

import { buildReportExcel, fitColumns, reportFileName, reportText, type Report } from '@/lib/export/reportExport';
import { budgetActualRows, costingTotals, dispatchDateKeys, unitTotals } from '@/lib/jobs/jobCosting';
import {
  budgetReport,
  dayRangeMoments,
  inDayRange,
  jobCostReport,
  paymentsReport,
  progressReport,
  quantityLogReport,
  transactionsReport,
} from '@/lib/jobs/jobReports';
import { buildJobWorkmanship } from '@/lib/jobs/jobWorkmanship';

const head = { companyName: 'Company', jobNumber: 'J26/1', currencyCode: 'USD', customer: 'Customer', description: 'Work' };

async function sheetRows(report: Report) {
  const book = XLSX.read(await buildReportExcel(report).arrayBuffer(), { type: 'array' });
  return XLSX.utils.sheet_to_json<Array<string | number>>(book.Sheets[book.SheetNames[0]], { header: 1 });
}

function budget(dayCount: number) {
  const dispatchByDate = Object.fromEntries(
    Array.from({ length: dayCount }, (_, index) => [`2026-12-${String(index + 1).padStart(2, '0')}`, { qty: 2, cost: 10 }]),
  );
  const rows = budgetActualRows(new Map([['m', { qty: 5, cost: 777, name: 'Resin', unit: 'kg' }]]), [
    { materialId: 'm', materialName: 'Resin', unit: 'kg', totalQuantity: 2 * dayCount, totalCost: 888, dispatchByDate },
  ]);
  return {
    rows, totals: costingTotals(777, 888), dateKeys: dispatchDateKeys(rows), unitTotals: unitTotals(rows), hasBudget: true, budgetProblem: null, method: 'FIFO' as const,
  };
}

const stats = {
  internalMaterialBudget: 777, totalActualMaterialCost: 888, remainingInternalBudget: -111, lpoValue: 5000, lpoRemainingAfterConsumption: 4112,
  internalBudgetVsLpoRemaining: -3335, weightedPercent: 10, sumWorkedDays: 1, sumHours: 8, maxWorkers: 1, avgWorkersPerDay: 1, sumTrackedComplete: 0,
  linesWithTracking: 0, linesAwaitingAttendance: 0,
};
const progress = {
  status: 'Started', plannedStart: null, plannedEnd: null, progressPercent: 10, actualStart: null, actualEnd: null, note: null,
  lines: [{ name: 'Line', percent: 10, status: 'Started' }], stats,
};

describe('job reports', () => {
  it('leaves every cost out for a user who may not see it', () => {
    const material = { materialName: 'Resin', unit: 'kg', dispatched: 5, returned: 1, netConsumed: 4, netCost: 777 };
    const files = JSON.stringify([
      budgetReport(head, budget(2), false, 'pdf'),
      budgetReport(head, budget(2), false, 'xlsx'),
      jobCostReport(head, [material], false, buildJobWorkmanship([], null)),
      progressReport(head, progress, false),
    ]);
    expect(files).not.toMatch(/777|888|111|4112|3335|USD\)","kind":"money"},\{/);
    expect(files).not.toMatch(/[Cc]ost |Total value|consumed:/);
    expect(files).toContain('5000');
  });

  it('adds the total value of the materials', async () => {
    const row = { materialName: 'Resin', unit: 'kg', dispatched: 5, returned: 1, netConsumed: 4 };
    const rows = await sheetRows(jobCostReport(head, [{ ...row, netCost: 10.5 }, { ...row, netCost: 4.25 }], true, buildJobWorkmanship([], null)));
    expect(rows).toContainEqual(['Material', 'Unit', 'Dispatched', 'Returned', 'Net consumed', 'Value (USD)']);
    const total = rows.find((cells) => cells[0] === 'Total value');
    expect(total?.[5]).toBe(14.75);
  });

  it('gives each row as many cells as there are columns', () => {
    for (const showCost of [true, false]) {
      for (const hasBudget of [true, false]) {
        for (const days of [0, 2, 20]) {
          for (const kind of ['pdf', 'xlsx'] as const) {
            for (const table of budgetReport(head, { ...budget(days), hasBudget }, showCost, kind).tables) {
              for (const row of [...table.rows, ...(table.footer ?? [])]) expect(row).toHaveLength(table.columns.length);
            }
          }
        }
      }
    }
  });

  it('puts many days in a table of their own in the PDF, and in columns in Excel', () => {
    expect(budgetReport(head, budget(6), true, 'pdf').tables).toHaveLength(1);
    const pdf = budgetReport(head, budget(7), true, 'pdf');
    expect(pdf.tables).toHaveLength(2);
    expect(String(pdf.tables[1].rows[0][2]).split(', ')).toHaveLength(7);
    const excel = budgetReport(head, budget(7), true, 'xlsx');
    expect(excel.tables).toHaveLength(1);
    expect(excel.tables[0].columns.filter((column) => /^\d\d-\d\d-\d{4}$/.test(column.header))).toHaveLength(7);
  });

  it('writes the chosen dates in the report and in its name', () => {
    const range = { from: '2026-12-01', to: '2026-12-31' };
    const report = transactionsReport(
      head,
      [{ date: new Date(2026, 11, 5, 23, 30), type: 'STOCK_OUT', quantity: 3, material: { name: 'Resin', unit: 'kg' } }],
      range,
      (type) => type === 'STOCK_OUT',
    );
    expect(report.lines).toContain('Dates: 01-12-2026 to 31-12-2026');
    expect(report.tables[0].rows[0].slice(0, 4)).toEqual(['2026-12-05', 'Dispatched', 'Resin', -3]);
    expect(reportFileName(report, 'pdf')).toBe('Transactions J26 1 from 2026-12-01 to 2026-12-31.pdf');
    expect(quantityLogReport(head, [], [], { from: '', to: '' }).lines).toContain('Dates: All dates');
  });

  it('counts both ends of a date range', () => {
    const range = { from: '2026-12-01', to: '2026-12-31' };
    expect(['2026-11-30', '2026-12-01', '2026-12-31', '2027-01-01'].map((day) => inDayRange(day, range))).toEqual([false, true, true, false]);
    expect(dayRangeMoments(range)).toEqual({ since: new Date(2026, 11, 1).toISOString(), before: new Date(2027, 0, 1).toISOString() });
    expect(dayRangeMoments({ from: '', to: '' })).toEqual({ since: undefined, before: undefined });
  });

  it('keeps draft invoices out of received and due', () => {
    const invoice = { reference: 'INV', occurredOn: '2026-12-05', variations: '', sharedWith: '', status: 'Draft', counted: false, totalFils: 10_000, paidFils: 0, openFils: 10_000 };
    const report = paymentsReport(head, { totalFils: null, sums: { invoicedFils: 0, receivedFils: 0, dueFils: 0, toInvoiceFils: null, overInvoicedFils: 0 }, invoices: [invoice] });
    expect(report.tables[0].rows[0][0]).toBe('Not set');
    expect(report.tables[1].rows[0].slice(4, 7)).toEqual([100, null, null]);
  });
});

describe('report export', () => {
  it('writes numbers without float noise or a minus zero', () => {
    expect(reportText(0.1 + 0.2, 'quantity')).toBe('0.3');
    expect(reportText(-0.0001, 'money')).toBe('0.00');
    expect(reportText('2026-12-05', 'date')).toBe('05-12-2026');
  });

  it('fits the columns in the page', () => {
    const total = (widths: number[]) => Math.round(widths.reduce((sum, width) => sum + width, 0));
    expect(fitColumns([20, 10, 200], [true, false, true], 100)).toEqual([20, 10, 70]);
    expect(total(fitColumns([20, 10], [true, false], 100))).toBe(100);
    expect(total(fitColumns([90, 90, 90], [true, false, false], 100))).toBe(100);
  });
});
