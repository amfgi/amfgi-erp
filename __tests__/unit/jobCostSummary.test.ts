import * as XLSX from 'xlsx-js-style';

import { buildReportExcel } from '@/lib/export/reportExport';
import { jobCostTotals, materialGapText, totalMaterialValue, workmanshipGapTexts } from '@/lib/jobs/jobCostSummary';
import { jobMaterialSummary } from '@/lib/jobs/jobMaterialSummary';
import { jobCostReport, workmanshipReport } from '@/lib/jobs/jobReports';
import { buildJobWorkmanship, type RowPay, type WorkmanshipRow } from '@/lib/jobs/jobWorkmanship';

const head = { companyName: 'Company', jobNumber: 'J1', currencyCode: 'USD' };
const material = (netCost: number | null, netConsumed = 4) => ({ materialName: 'Resin', unit: 'kg', dispatched: 5, returned: 1, netConsumed, netCost });
const row = (id: string, employeeId = id): WorkmanshipRow => ({
  id, employeeId, name: `Name ${employeeId}`, code: employeeId, workDate: '2026-09-01', jobId: 'j', jobNumber: 'J1', minutes: 540, overtimeMinutes: 60,
});
const paid = (amount: number, estimated = false): RowPay => ({ amount, estimated, note: null });
const workers = (pays: Record<string, RowPay> | null, notEntered: Parameters<typeof buildJobWorkmanship>[2] = []) =>
  buildJobWorkmanship(['a', 'b'].map((id) => row(id)), pays && new Map(Object.entries(pays)), notEntered);
const both = workers({ a: paid(333.33), b: paid(222.22) });

async function sheetRows(report: Parameters<typeof buildReportExcel>[0]) {
  const book = XLSX.read(await buildReportExcel(report).arrayBuffer(), { type: 'array' });
  return XLSX.utils.sheet_to_json<Array<string | number>>(book.Sheets[book.SheetNames[0]], { header: 1 });
}

describe('job cost summary', () => {
  it('adds the two totals as they are shown, to the cent', () => {
    // 0.1 + 0.2 is not 0.3 for a computer, and each part is rounded before it is added.
    expect(jobCostTotals([material(0.1)], true, workers({ a: paid(0.2), b: paid(0) }))).toEqual({ material: 0.1, workmanship: 0.2, total: 0.3 });
    expect(jobCostTotals([material(10.004), material(20.004)], true, both)).toEqual({ material: 30.01, workmanship: 555.55, total: 585.56 });
    expect(jobCostTotals([material(1.005)], true, workers({ a: paid(1), b: paid(0) }))?.total).toBe(2.01);
  });

  it('rounds the material total as the page shows an amount', () => {
    const shown = (value: number) => Number(value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false }));
    for (const value of [1.005, 2.675, 1234.565, 0.0049, 99.995, -1.005, -7.25]) expect(totalMaterialValue([material(value)])).toBe(shown(value));
    expect(Object.is(totalMaterialValue([material(-0.001)]), 0)).toBe(true);
  });

  it('takes returned material out of the total', () => {
    const move = (type: string, quantity: number, totalCost: number) => ({ type, materialId: 'm', quantity, totalCost, material: { name: 'Resin', unit: 'kg' }, batchesUsed: [] });
    const rows = jobMaterialSummary([move('STOCK_OUT', 10, 100), move('RETURN', 4, 40)]);
    expect(jobCostTotals(rows, true, both)).toEqual({ material: 60, workmanship: 555.55, total: 615.55 });
  });

  it.each([
    { cost: true, salary: true },
    { cost: true, salary: false },
    { cost: false, salary: true },
    { cost: false, salary: false },
  ])('shows money only as allowed: material cost $cost, salary $salary', async ({ cost, salary }) => {
    const data = salary ? both : workers(null);
    const rows = [material(cost ? 111.11 : null)];
    expect(jobCostTotals(rows, cost, data) !== null).toBe(cost && salary);

    // The cost is passed in here even when it must be hidden, to be sure the file leaves it out.
    const report = jobCostReport(head, [material(111.11)], cost, data);
    const cells = (await sheetRows(report)).flat();
    expect(cells.includes(111.11)).toBe(cost);
    expect(cells.includes('Total value')).toBe(cost);
    expect(cells.includes(555.55)).toBe(salary);
    expect(cells.includes(666.66)).toBe(cost && salary);
    expect(cells.includes('Total cost')).toBe(cost && salary);
    expect(/USD/.test(cells.join(' '))).toBe(cost || salary);
    expect(cells).toEqual(expect.arrayContaining(['Resin', 4, 'Name a', 'Total workmanship (2)', 18, 2]));
  });

  it('ends the file with the three totals', async () => {
    const rows = await sheetRows(jobCostReport(head, [material(111.11)], true, both));
    const at = rows.findIndex((cells) => cells[0] === 'Material total');
    expect(rows.slice(at, at + 3)).toEqual([['Material total', 111.11], ['Workmanship total', 555.55], ['Total cost', 666.66]]);
    expect(rows[1]).toEqual(['Material and workmanship']);
  });

  it('has the same people and total as the Workmanship tab', () => {
    const tab = workmanshipReport(head, both, { from: '', to: '' }).tables[0];
    const here = jobCostReport(head, [], true, both).tables[1];
    expect(here.rows).toEqual(tab.rows);
    expect(here.footer?.[0].slice(1)).toEqual(tab.footer?.[0].slice(1));
  });

  it('says what the total leaves out', () => {
    const missing = workers({ a: paid(100), b: { problem: 'not_set' } });
    const report = jobCostReport(head, [material(0), material(5)], true, missing);
    expect(report.tables[2].note).toMatch(/^1 material has no value.* 1 employee has days without a known salary/);
    expect(report.tables[1].rows[1]).toContain('Salary not set');
    expect(workmanshipGapTexts(workers({ a: paid(1, true), b: paid(1, true) }))).toEqual(['The salary of 2 employees is estimated.']);
    expect(workmanshipGapTexts(both)).toEqual([]);
    expect(jobCostReport(head, [material(5)], true, both).tables[2].note).toBeUndefined();
    // Everything that went out came back, so no value is right.
    expect(materialGapText([material(0, 0)], true)).toBeNull();
    expect(materialGapText([material(null)], false)).toBeNull();
    expect(workmanshipGapTexts(workers(null)).join()).not.toMatch(/salary/i);
  });

  it('mentions scheduled people without attendance even when nobody has any', async () => {
    const none = buildJobWorkmanship([], new Map(), [{ employeeId: 'a', name: 'A', code: 'A', dates: ['2026-09-01'] }]);
    const cells = (await sheetRows(jobCostReport(head, [material(5)], true, none))).flat().join(' ');
    expect(cells).toContain('No attendance on this job yet. 1 scheduled employee has days without attendance.');
  });

  it('works with only one part, and has no total when there is nothing', () => {
    const none = buildJobWorkmanship([], new Map());
    expect(jobCostTotals([material(5)], true, none)).toEqual({ material: 5, workmanship: 0, total: 5 });
    expect(jobCostTotals([], true, both)).toEqual({ material: 0, workmanship: 555.55, total: 555.55 });
    expect(jobCostTotals([], true, none)).toBeNull();
    expect(jobCostReport(head, [], true, none).tables).toHaveLength(2);
  });
});
