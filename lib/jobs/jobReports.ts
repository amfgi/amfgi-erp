/** The files of the job details tabs. Each one holds what its tab shows. A cost is left out for a user who may not see it. */

import type { Report, ReportCell, ReportColumn, ReportKind, ReportTable } from '@/lib/export/reportExport';
import { COSTING_METHODS, shortDay, variancePercent, type BudgetActualRow, type CostingMethod, type CostingTotals, type UnitTotal } from '@/lib/jobs/jobCosting';
import { jobCostTotals, materialGapText, totalMaterialValue, workmanshipGapTexts } from '@/lib/jobs/jobCostSummary';
import { salaryLeftOutText, salaryProblemText, workedHours, type JobWorkmanship } from '@/lib/jobs/jobWorkmanship';
import type { JobMoney } from '@/lib/customers/customerJobMoney';
import { formatQuantity } from '@/lib/materials/materialProfile';
import { formatDate, parseDmyToYmd } from '@/lib/utils/formatters';

/** What every report of a job starts with. */
export type JobReportHead = {
  companyName: string;
  jobNumber: string;
  description?: string | null;
  customer?: string | null;
  currencyCode: string;
  /** Which jobs are counted, when it is not simply this one. */
  scope?: string | null;
};

export type DayRange = { from: string; to: string };

/** Local calendar day of a saved time, YYYY-MM-DD. */
export function localDay(value: string | Date) {
  return parseDmyToYmd(formatDate(value)) ?? '';
}

export function inDayRange(day: string, { from, to }: DayRange) {
  return (!from || day >= from) && (!to || day <= to);
}

export function dayRangeLabel({ from, to }: DayRange) {
  if (from && to) return from === to ? formatDate(from) : `${formatDate(from)} to ${formatDate(to)}`;
  if (from) return `From ${formatDate(from)}`;
  return to ? `Until ${formatDate(to)}` : 'All dates';
}

/** The range as moments, for times saved with a clock time. `before` is the first moment after the last day. */
export function dayRangeMoments({ from, to }: DayRange) {
  const start = (day: string, plus = 0) => {
    const [year, month, date] = day.split('-').map(Number);
    return new Date(year, month - 1, date + plus).toISOString();
  };
  return { since: from ? start(from) : undefined, before: to ? start(to, 1) : undefined };
}

function jobReport(head: JobReportHead, title: string, tables: ReportTable[], extra: { lines?: string[]; range?: DayRange } = {}): Report {
  const { range } = extra;
  const days = range && (range.from || range.to) ? ` ${[range.from && `from ${range.from}`, range.to && `to ${range.to}`].filter(Boolean).join(' ')}` : '';
  return {
    companyName: head.companyName,
    title,
    lines: [
      `Job: ${head.jobNumber}${head.description ? ` - ${head.description.replace(/\s+/g, ' ').trim()}` : ''}`,
      ...(head.customer ? [`Customer: ${head.customer}`] : []),
      ...(head.scope ? [head.scope] : []),
      ...(range ? [`Dates: ${dayRangeLabel(range)}`] : []),
      ...(extra.lines ?? []),
    ],
    tables,
    fileName: `${title} ${head.jobNumber}${days}`,
  };
}

const text = (header: string): ReportColumn => ({ header, kind: 'text' });
const quantity = (header: string): ReportColumn => ({ header, kind: 'quantity' });
const over = (value: number, limit: number): 'good' | 'bad' | null => (Math.abs(value) < limit ? null : value > 0 ? 'bad' : 'good');
const toned = (value: number, tone: 'good' | 'bad' | null): ReportCell => (tone ? { value, tone } : value);

/** Day columns that still leave room for the others on a PDF page. */
const PDF_DAY_COLUMNS = 6;

export function budgetReport(
  head: JobReportHead,
  data: {
    rows: BudgetActualRow[];
    totals: CostingTotals;
    dateKeys: string[];
    unitTotals: UnitTotal[];
    hasBudget: boolean;
    budgetProblem: string | null;
    method: CostingMethod;
  },
  showCost: boolean,
  kind: ReportKind,
): Report {
  const { rows, totals, dateKeys, hasBudget } = data;
  const money = (header: string): ReportColumn => ({ header: `${header} (${head.currencyCode})`, kind: 'money' });
  const dayColumns = kind === 'xlsx' || dateKeys.length <= PDF_DAY_COLUMNS ? dateKeys : [];
  const columns: ReportColumn[] = [
    text('Material'),
    text('Unit'),
    ...dayColumns.map((key) => quantity(formatDate(key) || key)),
    quantity('Actual qty'),
    ...(hasBudget ? [quantity('Budget qty'), quantity('Qty variance')] : []),
    ...(hasBudget && showCost ? [money('Budget cost')] : []),
    ...(showCost ? [money('Actual cost')] : []),
    ...(hasBudget && showCost ? [money('Cost variance'), { header: 'Variance %', kind: 'percent' } as const] : []),
  ];
  const totalRows = data.unitTotals.length > 0 ? data.unitTotals : [null];
  const main: ReportTable = {
    columns,
    rows: rows.map((row) => {
      const qtyTone = hasBudget ? over(row.actualQty - row.budgetQty, 0.0005) : null;
      const costVariance = row.actualCost - row.budgetCost;
      return [
        row.materialName,
        row.unit,
        ...dayColumns.map((key) => row.dispatchByDate[key]?.qty ?? null),
        toned(row.actualQty, qtyTone),
        ...(hasBudget ? [row.budgetQty, toned(row.actualQty - row.budgetQty, qtyTone)] : []),
        ...(hasBudget && showCost ? [row.budgetCost] : []),
        ...(showCost ? [row.actualCost] : []),
        ...(hasBudget && showCost ? [toned(costVariance, over(costVariance, 0.005)), variancePercent(row.actualCost, row.budgetCost)] : []),
      ];
    }),
    footer: totalRows
      .filter((total) => total !== null || showCost)
      .map((total, index) => [
        index === 0 ? 'Totals' : 'Total qty',
        total?.unit ?? null,
        ...dayColumns.map((key) => (total ? total.byDate[key] ?? 0 : null)),
        total?.totalQty ?? null,
        ...(hasBudget ? [null, null] : []),
        ...(hasBudget && showCost ? [index === 0 ? totals.totalBudget : null] : []),
        ...(showCost ? [index === 0 ? totals.totalActual : null] : []),
        ...(hasBudget && showCost
          ? index === 0 ? [toned(totals.totalVariance, over(totals.totalVariance, 0.005)), totals.totalVariancePct] : [null, null]
          : []),
      ]),
    empty: 'No budget or consumption recorded yet.',
  };
  const withYear = new Set(dateKeys.map((key) => key.slice(0, 4))).size > 1;
  const byDate = (days: Array<[string, number]>) =>
    days.sort(([a], [b]) => a.localeCompare(b)).map(([key, qty]) => `${shortDay(key, withYear)}: ${formatQuantity(qty)}`).join(', ');
  const dayTable: ReportTable = {
    title: 'Quantity by date',
    columns: [text('Material'), text('Unit'), text('Quantity by date')],
    rows: rows
      .filter((row) => Object.keys(row.dispatchByDate).length > 0)
      .map((row) => [row.materialName, row.unit, byDate(Object.entries(row.dispatchByDate).map(([key, day]) => [key, day.qty]))]),
    footer: data.unitTotals.map((total) => ['Total qty', total.unit, byDate(Object.entries(total.byDate))]),
  };
  return jobReport(head, 'Budget vs consumption', [main, ...(dayColumns.length < dateKeys.length ? [dayTable] : [])], {
    lines: [
      ...(showCost ? [`Costing method: ${COSTING_METHODS.find((item) => item.id === data.method)?.label}`] : []),
      ...(showCost && hasBudget ? [`Budget consumed: ${totals.consumptionPct.toFixed(1)}%`] : []),
      ...(data.budgetProblem ? [`Budget data unavailable. ${data.budgetProblem} Showing actual consumption only.`] : []),
    ],
  });
}

type MaterialRow = { materialName: string; unit: string; dispatched: number; returned: number; netConsumed: number; netCost: number | null };

/** The Material summary tab: the materials, the people who worked on the job, and for who may see both what they cost together. */
export function jobCostReport(head: JobReportHead, rows: MaterialRow[], showCost: boolean, workmanship: JobWorkmanship): Report {
  const costs = jobCostTotals(rows, showCost, workmanship);
  const materialGap = materialGapText(rows, showCost);
  const peopleGaps = workmanshipGapTexts(workmanship);
  const people = employeesTable(head, workmanship, 'Total workmanship');
  return jobReport(head, 'Material and workmanship', [
    {
      title: 'Material summary',
      columns: [
        text('Material'), text('Unit'), quantity('Dispatched'), quantity('Returned'), quantity('Net consumed'),
        ...(showCost ? [{ header: `Value (${head.currencyCode})`, kind: 'money' } as const] : []),
      ],
      rows: rows.map((row) => [row.materialName, row.unit, row.dispatched, row.returned, row.netConsumed, ...(showCost ? [row.netCost] : [])]),
      footer: showCost && rows.length > 0 ? [['Total value', null, null, null, null, totalMaterialValue(rows)]] : [],
      empty: 'No materials dispatched yet.',
      note: showCost ? ['Value is the cost of the dispatched material, less what was returned.', materialGap].filter(Boolean).join(' ') : undefined,
    },
    {
      ...people,
      title: 'Workmanship',
      // An empty table shows this text only, without the note.
      empty: ['No attendance on this job yet.', ...peopleGaps].join(' '),
      note: [people.note, ...peopleGaps].join(' '),
    },
    ...(costs
      ? [{
          title: 'Total cost',
          narrow: true,
          columns: [text('Item'), { header: `Amount (${head.currencyCode})`, kind: 'money' } as const],
          rows: [['Material total', costs.material], ['Workmanship total', costs.workmanship]],
          footer: [['Total cost', costs.total]],
          note: [materialGap, ...peopleGaps].filter(Boolean).join(' ') || undefined,
        }]
      : []),
  ]);
}

const salaryColumns = (head: JobReportHead, showSalary: boolean): ReportColumn[] =>
  showSalary ? [{ header: `Salary (${head.currencyCode})`, kind: 'money' }] : [];
const salaryCells = (showSalary: boolean, item: { salary?: number | null; salaryProblem?: 'not_set' | 'error' }): ReportCell[] =>
  showSalary ? [item.salary ?? salaryProblemText(item.salaryProblem)] : [];

/** One row per employee with the total under it. */
function employeesTable(head: JobReportHead, { showSalary, employees, totals }: JobWorkmanship, totalLabel: string): ReportTable {
  return {
    columns: [text('Employee'), text('ID'), text('Date'), quantity('Days'), quantity('Hours'), quantity('OT hours'), ...salaryColumns(head, showSalary)],
    rows: employees.map((employee) => [
      employee.name,
      employee.code,
      dayRangeLabel({ from: employee.firstDay, to: employee.lastDay }),
      employee.dayCount,
      workedHours(employee.minutes),
      workedHours(employee.overtimeMinutes),
      ...salaryCells(showSalary, employee),
    ]),
    footer: employees.length > 0
      ? [[`${totalLabel} (${totals.employees})`, null, null, null, workedHours(totals.minutes), workedHours(totals.overtimeMinutes), ...(showSalary ? [totals.salary ?? 0] : [])]]
      : [],
    note: [
      'OT hours are included in hours.',
      showSalary && 'Salary is for the days worked on the job only, without leave, paid days off or fines.',
    ].filter(Boolean).join(' '),
  };
}

export function workmanshipReport(head: JobReportHead, data: JobWorkmanship, range: DayRange): Report {
  const { showSalary, employees, totals, notEntered } = data;
  const people = employeesTable(head, data, 'Total');
  const leftOut = showSalary ? salaryLeftOutText(totals.employeesWithoutSalary) : null;
  const noteOf = (day: { estimated?: boolean; note?: string }) => [day.estimated && 'Estimated', day.note].filter(Boolean).join('. ') || null;
  const withNotes = showSalary && employees.some((employee) => employee.days.some((day) => noteOf(day)));
  return jobReport(head, 'Workmanship', [
    {
      ...people,
      empty: range.from || range.to ? 'No attendance on this job in these dates.' : 'No attendance on this job yet.',
      note: [people.note, leftOut].filter(Boolean).join(' '),
    },
    ...(employees.length > 0
      ? [{
          title: 'Days',
          columns: [{ header: 'Date', kind: 'date' } as const, text('Employee'), text('ID'), text('Job'), quantity('Hours'), quantity('OT hours'), ...salaryColumns(head, showSalary), ...(withNotes ? [text('Note')] : [])],
          rows: employees.flatMap((employee) => employee.days.map((day) => [
            day.date,
            employee.name,
            employee.code,
            day.jobNumber,
            workedHours(day.minutes),
            workedHours(day.overtimeMinutes),
            ...salaryCells(showSalary, day),
            ...(withNotes ? [noteOf(day)] : []),
          ])),
        }]
      : []),
    ...(notEntered.length > 0
      ? [{
          title: 'Attendance not entered',
          columns: [text('Employee'), text('ID'), text('Dates')],
          rows: notEntered.map((person) => [person.name, person.code, person.dates.map((date) => formatDate(date)).join(', ')]),
          note: 'In the schedule of this job, but without attendance on these dates. Not counted above.',
        }]
      : []),
  ], { range });
}

export function transactionsReport(
  head: JobReportHead,
  rows: Array<{
    date: string | Date;
    type: string;
    quantity: number;
    notes?: string | null;
    performedByName?: string | null;
    material?: { name: string; unit: string } | null;
    job?: { jobNumber: string } | null;
    warehouse?: { name: string } | null;
  }>,
  range: DayRange,
  takesOut: (type: string) => boolean,
): Report {
  return jobReport(head, 'Transactions', [{
    columns: [{ header: 'Date', kind: 'date' }, text('Type'), text('Material'), quantity('Qty'), text('Unit'), text('Job'), text('Warehouse'), text('Notes'), text('By')],
    rows: rows.map((row) => {
      // The names the tab shows.
      const type = row.type === 'STOCK_OUT' ? 'dispatched' : row.type.replace(/_/g, ' ').toLowerCase();
      return [
        localDay(row.date),
        type.charAt(0).toUpperCase() + type.slice(1),
        row.material?.name ?? null,
        (takesOut(row.type) ? -1 : 1) * Math.abs(Number(row.quantity)),
        row.material?.unit ?? null,
        row.job?.jobNumber ?? null,
        row.warehouse?.name ?? null,
        row.notes ?? null,
        row.performedByName ?? null,
      ];
    }),
    empty: 'No transactions in these dates.',
    note: 'Quantity that went out has a minus.',
  }], { range });
}

export type ProgressReportData = {
  status: string;
  plannedStart: string | null;
  plannedEnd: string | null;
  progressPercent: number;
  actualStart: string | null;
  actualEnd: string | null;
  note: string | null;
  lines: Array<{ name: string; percent: number; status: string }>;
  stats: {
    internalMaterialBudget: number;
    totalActualMaterialCost: number;
    remainingInternalBudget: number;
    lpoValue: number | null;
    lpoRemainingAfterConsumption: number | null;
    internalBudgetVsLpoRemaining: number | null;
    weightedPercent: number;
    sumWorkedDays: number;
    sumHours: number;
    maxWorkers: number;
    avgWorkersPerDay: number;
    sumTrackedComplete: number;
    linesWithTracking: number;
    linesAwaitingAttendance: number;
  };
};

export function progressReport(head: JobReportHead, data: ProgressReportData, showCost: boolean): Report {
  const { stats } = data;
  const day = (value: string | null) => (value ? formatDate(value) : 'Not set');
  return jobReport(head, 'Progress', [
    {
      title: 'Progress and schedule',
      columns: [text('Status'), text('Planned start'), text('Planned end'), text('Progress'), text('Actual start'), text('Actual end'), text('Note')],
      rows: [[data.status, day(data.plannedStart), day(data.plannedEnd), `${formatQuantity(data.progressPercent)}%`, day(data.actualStart), day(data.actualEnd), data.note]],
    },
    {
      title: `Budget lines (${data.lines.length})`,
      columns: [text('Line'), { header: 'Progress', kind: 'percent' }, text('Status')],
      rows: data.lines.map((line) => [line.name, line.percent, line.status]),
      empty: 'No budget lines in the costing result yet.',
    },
    ...(data.lines.length > 0
      ? [
          {
            title: 'Money',
            narrow: true,
            columns: [text('Item'), { header: `Amount (${head.currencyCode})`, kind: 'money' } as const],
            rows: [
              ...(showCost
                ? [
                    ['Internal material budget', stats.internalMaterialBudget],
                    ['Actual consumption', stats.totalActualMaterialCost],
                    ['Remaining internal budget', stats.remainingInternalBudget],
                  ]
                : []),
              ['LPO / contract value', stats.lpoValue ?? 'Not set'],
              ...(showCost && stats.lpoRemainingAfterConsumption !== null ? [['LPO less consumption', stats.lpoRemainingAfterConsumption]] : []),
              ...(showCost && stats.internalBudgetVsLpoRemaining !== null ? [['Internal budget less that', stats.internalBudgetVsLpoRemaining]] : []),
            ],
            note: showCost ? 'Consumption is every issue and return on the job, budgeted or not.' : undefined,
          },
          {
            title: 'Work',
            narrow: true,
            columns: [text('Item'), quantity('Value')],
            rows: [
              ['Weighted progress (%)', stats.weightedPercent],
              ['Attendance work days', stats.sumWorkedDays],
              ['Worked hours', stats.sumHours],
              ['Workers', stats.maxWorkers],
              ['Average workers a day', stats.avgWorkersPerDay],
              ['Tracked quantity', stats.sumTrackedComplete],
              ['Lines with tracking', stats.linesWithTracking],
              ['Lines awaiting pace', stats.linesAwaitingAttendance],
            ],
            note: 'Progress is weighted by the material budget of each line. Attendance is counted once for the whole job.',
          },
        ]
      : []),
  ]);
}

export function quantityLogReport(
  head: JobReportHead,
  targets: Array<{ jobItemName: string; label: string; unit: string | null; targetValue: number; completedValue: number; percentComplete: number; entryCount: number }>,
  entries: Array<{ entryDate: string | Date; jobItemName: string; trackerLabel: string; trackerUnit: string | null; quantity: number; note?: string | null }>,
  range: DayRange,
): Report {
  return jobReport(head, 'Quantity log', [
    {
      title: 'Trackable targets',
      columns: [text('Budget line'), text('Trackable'), quantity('Target'), quantity('Completed'), quantity('Remaining'), { header: 'Done', kind: 'percent' }, text('Unit'), quantity('Entries')],
      rows: targets.map((row) => [
        row.jobItemName, row.label, row.targetValue, row.completedValue, Math.max(row.targetValue - row.completedValue, 0), row.percentComplete, row.unit, row.entryCount,
      ]),
      empty: 'No trackable items on this job yet.',
      note: range.from || range.to ? 'Targets count every date. The dates above are for the entries below.' : undefined,
    },
    {
      title: 'Dated entries',
      columns: [{ header: 'Date', kind: 'date' }, text('Budget line'), text('Trackable'), quantity('Qty'), text('Unit'), text('Note')],
      rows: entries.map((entry) => [localDay(entry.entryDate), entry.jobItemName, entry.trackerLabel, entry.quantity, entry.trackerUnit, entry.note ?? null]),
      empty: 'No quantity entries in these dates.',
    },
  ], { range });
}

export function paymentsReport(
  head: JobReportHead,
  data: {
    totalFils: number | null;
    sums: JobMoney;
    invoices: Array<{ reference: string; occurredOn: string; variations: string; sharedWith: string; status: string; counted: boolean; totalFils: number; paidFils: number; openFils: number }>;
  },
): Report {
  const { sums } = data;
  const money = (header: string): ReportColumn => ({ header: `${header} (${head.currencyCode})`, kind: 'money' });
  return jobReport(head, 'Invoices and payments', [
    {
      columns: [money('Job total'), money('Invoiced'), money('Received'), money('Due'), money('Not invoiced yet')],
      rows: [[
        data.totalFils == null ? 'Not set' : data.totalFils / 100,
        sums.invoicedFils / 100,
        sums.receivedFils / 100,
        sums.dueFils / 100,
        sums.toInvoiceFils == null ? 'Needs a job total' : sums.toInvoiceFils / 100,
      ]],
      note: sums.overInvoicedFils > 0 ? `Invoiced ${head.currencyCode} ${(sums.overInvoicedFils / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })} above the job total.` : undefined,
    },
    {
      title: 'Invoices',
      columns: [{ header: 'Date', kind: 'date' }, text('Invoice'), text('Made on'), text('Shared with'), money('Amount'), money('Received'), money('Due'), text('Status')],
      rows: data.invoices.map((invoice) => [
        localDay(invoice.occurredOn),
        invoice.reference,
        invoice.variations || null,
        invoice.sharedWith || null,
        invoice.totalFils / 100,
        invoice.counted ? invoice.paidFils / 100 : null,
        invoice.counted ? invoice.openFils / 100 : null,
        invoice.status,
      ]),
      empty: 'No invoice or proforma for this job yet.',
      note: data.invoices.some((invoice) => invoice.counted && invoice.sharedWith)
        ? "A shared invoice shows only this job's part, split by the job totals, or equally when a job has no total."
        : undefined,
    },
  ]);
}
