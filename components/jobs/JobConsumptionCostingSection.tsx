'use client';

import { Fragment, useEffect, useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import toast from 'react-hot-toast';
import * as XLSX from 'xlsx-js-style';

import {
  jobNumberCell,
  jobTable,
  jobTableHead,
  jobTableRow,
  signedAmount,
  signedPercent,
  varianceTone,
} from '@/components/jobs/details/JobDetailsParts';
import type { JobCosting } from '@/components/jobs/details/useJobCosting';
import { materialCard, materialHeading } from '@/components/materials/materialStyles';
import { ListTable } from '@/components/ui/ListTable';
import { Button } from '@/components/ui/shadcn/button';
import { Skeleton } from '@/components/ui/shadcn/skeleton';
import { useSingleFlight } from '@/hooks/useSingleFlight';
import { COSTING_METHODS, shortDay, variancePercent } from '@/lib/jobs/jobCosting';
import { formatQuantity } from '@/lib/materials/materialProfile';
import { useCompanyCurrency } from '@/lib/money/useCompanyCurrency';
import { useCanViewMaterialCost } from '@/lib/permissions/useCanViewMaterialCost';
import { cn } from '@/lib/utils';
import { formatDate, formatDateTime } from '@/lib/utils/formatters';

/** Room the other columns need, and one day column, in px. Days that do not fit open under the row. */
const TABLE_WIDTH = { withBudget: 790, withoutBudget: 480 };
const DAY_WIDTH = { short: 48, withYear: 62 };

function formatAed(value: number, currencyCode: string) {
  return `${currencyCode} ${value.toLocaleString('en-AE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatQty(value: number) {
  return value.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 3 });
}

function plainAmount(value: number) {
  return value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function signedQty(value: number) {
  if (Math.abs(value) < 0.0005) return '0';
  return `${value > 0 ? '+' : '−'}${formatQuantity(Math.abs(value))}`;
}

function dateColumnHeading(key: string) {
  return key ? formatDate(key) || key : '';
}

function actualQtyTone(actual: number, budget: number, showBudget: boolean) {
  if (!showBudget || Math.abs(actual - budget) < 0.0005) return '';
  return varianceTone(actual > budget ? 1 : -1);
}

function actualQtyExcelColor(actual: number, budget: number, showBudget: boolean) {
  if (!showBudget || Math.abs(actual - budget) < 0.0005) return '334155';
  return actual < budget ? '047857' : 'E11D48';
}

/** The report as it is printed: every day in a column of its own. Only its markup is used, so it has no screen styles. */
function PrintContent({ costing, scopeNote, currencyCode, showCost }: { costing: JobCosting; scopeNote: string | null; currencyCode: string; showCost: boolean }) {
  const { rows, totals, hasBudget, budgetProblem, dateKeys, unitTotals, method } = costing;
  const days = dateKeys.length > 0 ? dateKeys : [''];
  const plus = (value: number) => (value >= 0 ? '+' : '');
  return (
    <>
      {budgetProblem ? <div><strong>Budget data unavailable.</strong> {budgetProblem} Showing actual consumption only.</div> : null}
      {scopeNote ? <div>{scopeNote}</div> : null}
      {showCost ? <div>
        {hasBudget ? <div><p>Budget (quoted)</p><p>{formatAed(totals.totalBudget, currencyCode)}</p></div> : null}
        <div>
          <p>Actual consumption</p>
          <p>{formatAed(totals.totalActual, currencyCode)}</p>
          <p>{method === 'FIFO' ? 'FIFO (first in first out)' : COSTING_METHODS.find((item) => item.id === method)?.label}</p>
        </div>
        {hasBudget ? (
          <>
            <div>
              <p>Variance</p>
              <p>{plus(totals.totalVariance)}{formatAed(totals.totalVariance, currencyCode)}</p>
              <p>{plus(totals.totalVariancePct)}{totals.totalVariancePct.toFixed(1)}% vs budget</p>
            </div>
            <div><p>Budget consumed</p><p>{totals.consumptionPct.toFixed(1)}%</p></div>
          </>
        ) : null}
      </div> : null}
      {rows.length > 0 ? (
        <table>
          <thead>
            <tr>
              <th>Material</th>
              <th>Unit</th>
              {days.map((key) => <th key={key || 'date'}>{dateColumnHeading(key)}</th>)}
              <th className="num">Actual Qty</th>
              {hasBudget ? <><th className="num">Budget Qty</th><th className="num">Qty variance</th>{showCost ? <th className="num">Budget cost</th> : null}</> : null}
              {showCost ? <th className="num">Actual cost</th> : null}
              {showCost && hasBudget ? <th className="num">Cost variance</th> : null}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const qtyVar = row.actualQty - row.budgetQty;
              const costVar = row.actualCost - row.budgetCost;
              const costVarPct = variancePercent(row.actualCost, row.budgetCost);
              return (
                <tr key={row.materialId}>
                  <td>{row.materialName}</td>
                  <td>{row.unit}</td>
                  {days.map((key) => <td key={key || 'date'}>{row.dispatchByDate[key] ? formatQty(row.dispatchByDate[key].qty) : null}</td>)}
                  <td className="num">{formatQty(row.actualQty)}</td>
                  {hasBudget ? (
                    <>
                      <td className="num">{formatQty(row.budgetQty)}</td>
                      <td className="num">{plus(qtyVar)}{formatQty(qtyVar)}</td>
                      {showCost ? <td className="num">{formatAed(row.budgetCost, currencyCode)}</td> : null}
                    </>
                  ) : null}
                  {showCost ? <td className="num">{formatAed(row.actualCost, currencyCode)}</td> : null}
                  {showCost && hasBudget ? (
                    <td className="num">
                      <div>
                        <span>{plus(costVar)}{formatAed(costVar, currencyCode)}</span>
                        <span>{plus(costVarPct)}{costVarPct.toFixed(1)}%</span>
                      </div>
                    </td>
                  ) : null}
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            {showCost ? <tr className="total-row">
              <td colSpan={(hasBudget ? 5 : 3) + days.length}>Totals</td>
              {hasBudget ? <td className="num">{formatAed(totals.totalBudget, currencyCode)}</td> : null}
              <td className="num">{formatAed(totals.totalActual, currencyCode)}</td>
              {hasBudget ? <td className="num">{plus(totals.totalVariance)}{formatAed(totals.totalVariance, currencyCode)}</td> : null}
            </tr> : null}
            {unitTotals.map((total) => (
              <tr key={total.unit} className="value-row">
                <td>Total qty</td>
                <td>{total.unit}</td>
                {days.map((key) => <td key={key || 'date'}>{formatQty(total.byDate[key] ?? 0)}</td>)}
                <td className="num">{formatQty(total.totalQty)}</td>
                {showCost || hasBudget ? <td colSpan={(hasBudget ? 2 : 0) + (showCost ? (hasBudget ? 3 : 1) : 0)} /> : null}
              </tr>
            ))}
          </tfoot>
        </table>
      ) : (
        <p>No budget or consumption recorded yet.</p>
      )}
      <p>Generated on {formatDateTime(new Date())}</p>
    </>
  );
}

function DayList({ days, unit, withYear }: { days: Array<[string, number]>; unit: string; withYear: boolean }) {
  return (
    <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs tabular-nums">
      {days.map(([key, qty]) => (
        <span key={key} title={dateColumnHeading(key)}>
          <span className="text-muted-foreground">{shortDay(key, withYear)}</span> {formatQuantity(qty)} {unit}
        </span>
      ))}
    </div>
  );
}

export default function JobConsumptionCostingSection({ costing, scopeNote }: {
  costing: JobCosting;
  /** Which jobs are counted, for the printed report. */
  scopeNote: string | null;
}) {
  const currencyCode = useCompanyCurrency();
  const showCost = useCanViewMaterialCost();
  const showCostVariance = showCost && costing.hasBudget;
  const excelExport = useSingleFlight();
  const { method, setMethod, loading, data, rows, totals, dateKeys, unitTotals: quantityTotals, hasBudget: showBudgetColumns, budgetProblem } = costing;
  const tableRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  /** Null until the user picks: then the days show when they fit. */
  const [daysPicked, setDaysPicked] = useState<boolean | null>(null);
  /** Rows opened or closed one by one, when the days are under the rows. */
  const [openRows, setOpenRows] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const box = tableRef.current;
    if (!box) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(box);
    return () => observer.disconnect();
  }, []);

  const shownDateKeys = dateKeys.length > 0 ? dateKeys : [''];
  const withYear = new Set(dateKeys.map((key) => key.slice(0, 4))).size > 1;
  const tableWidth = showBudgetColumns ? TABLE_WIDTH.withBudget : TABLE_WIDTH.withoutBudget;
  const daysFit = width >= tableWidth + dateKeys.length * (withYear ? DAY_WIDTH.withYear : DAY_WIDTH.short);
  const showDays = daysPicked ?? daysFit;
  const dayColumns = daysFit && showDays ? dateKeys : [];
  const folded = !daysFit && dateKeys.length > 0;
  const columnCount = 3 + (showBudgetColumns ? 2 : 0) + (showCost ? (showBudgetColumns ? 3 : 1) : 0) + dayColumns.length;
  const isOpen = (id: string) => folded && (openRows[id] ?? showDays);
  const toggleRow = (id: string) => setOpenRows((current) => ({ ...current, [id]: !isOpen(id) }));
  const daysOf = (days: Record<string, number>) => Object.entries(days).sort(([a], [b]) => a.localeCompare(b));

  const rowName = (id: string, name: string, hasDays: boolean) =>
    folded && hasDays ? (
      <button
        type="button"
        className="-ml-1 inline-flex items-start gap-1 rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-expanded={isOpen(id)}
        title={isOpen(id) ? 'Hide quantity by date' : 'Show quantity by date'}
        onClick={(event) => {
          event.stopPropagation();
          toggleRow(id);
        }}
      >
        <ChevronRight className={cn('mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform', isOpen(id) && 'rotate-90')} />
        {name}
      </button>
    ) : (
      name
    );

  const handleExportExcel = () => {
    if (!data) return;
    const headers = [
      'Material',
      'Unit',
      ...shownDateKeys.map(dateColumnHeading),
      'Actual Qty',
      ...(showBudgetColumns ? ['Budget Qty', 'Qty Variance'] : []),
      ...(showCostVariance ? ['Budget Cost'] : []),
      ...(showCost ? ['Actual Cost'] : []),
      ...(showCostVariance ? ['Cost Variance'] : []),
    ];
    const actualQtyIndex = 2 + shownDateKeys.length;
    const body = rows.map((row) => {
      const qtyVar = row.actualQty - row.budgetQty;
      const costVar = row.actualCost - row.budgetCost;
      return [
        row.materialName,
        row.unit,
        ...shownDateKeys.map((key) => (key ? (row.dispatchByDate[key]?.qty ?? '') : '')),
        row.actualQty,
        ...(showBudgetColumns ? [row.budgetQty, qtyVar] : []),
        ...(showCostVariance ? [row.budgetCost] : []),
        ...(showCost ? [row.actualCost] : []),
        ...(showCostVariance ? [costVar] : []),
      ];
    });
    const blankLead = Array<string>(1 + shownDateKeys.length + (showBudgetColumns ? 3 : 1)).fill('');
    const totalsRow: Array<string | number> = [
      'Totals',
      ...blankLead,
      ...(showBudgetColumns ? [totals.totalBudget] : []),
      totals.totalActual,
      ...(showBudgetColumns ? [totals.totalVariance] : []),
    ];
    const valueTail = Array<string>(headers.length - shownDateKeys.length - 3).fill('');
    const totalQtyRows = quantityTotals.map((total): Array<string | number> => [
      'Total qty',
      total.unit,
      ...shownDateKeys.map((key) => total.byDate[key] ?? 0),
      total.totalQty,
      ...valueTail,
    ]);
    const sheetRows: Array<Array<string | number>> = [
      ['Budget vs Consumption Report'],
      ['Job Number', data.job.jobNumber, 'Customer', data.job.customer ?? '', 'Method', method],
      ['Description', data.job.description ?? '', 'Generated', formatDateTime(new Date())],
      [],
      headers,
      ...body,
      ...(showCost ? [totalsRow] : []),
      ...totalQtyRows,
    ];
    const sheet = XLSX.utils.aoa_to_sheet(sheetRows);
    const lastCol = Math.max(headers.length - 1, 5);
    sheet['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: lastCol } }];
    sheet['!cols'] = headers.map((header, index) => ({
      wch: index === 0 ? 28 : index < 2 + shownDateKeys.length ? 16 : Math.max(12, header.length + 1),
    }));
    const headerRow = 4;
    const border = {
      top: { style: 'thin', color: { rgb: 'CBD5E1' } },
      bottom: { style: 'thin', color: { rgb: 'CBD5E1' } },
      left: { style: 'thin', color: { rgb: 'CBD5E1' } },
      right: { style: 'thin', color: { rgb: 'CBD5E1' } },
    };
    for (let col = 0; col < headers.length; col += 1) {
      const headerCell = sheet[XLSX.utils.encode_cell({ r: headerRow, c: col })];
      if (headerCell) {
        headerCell.s = {
          font: { name: 'Calibri', bold: true, sz: 10, color: { rgb: '0F172A' } },
          fill: { patternType: 'solid', fgColor: { rgb: 'F1F5F9' } },
          alignment: { horizontal: col < 2 ? 'left' : 'right', vertical: 'center' },
          border,
        };
      }
    }
    rows.forEach((row, index) => {
      const cell = sheet[XLSX.utils.encode_cell({ r: headerRow + 1 + index, c: actualQtyIndex })];
      if (!cell) return;
      cell.s = {
        font: { name: 'Calibri', color: { rgb: actualQtyExcelColor(row.actualQty, row.budgetQty, showBudgetColumns) } },
        alignment: { horizontal: 'right' },
        border,
      };
    });
    const paintFooter = (rowIndex: number, fill: string) => {
      for (let col = 0; col < headers.length; col += 1) {
        const address = XLSX.utils.encode_cell({ r: rowIndex, c: col });
        if (!sheet[address]) sheet[address] = { t: 's', v: '' };
        sheet[address].s = {
          font: { name: 'Calibri', bold: true, sz: 10, color: { rgb: '0F172A' } },
          fill: { patternType: 'solid', fgColor: { rgb: fill } },
          border,
        };
      }
    };
    const totalsExcelRow = headerRow + 1 + rows.length;
    if (showCost) paintFooter(totalsExcelRow, 'ECFDF5');
    quantityTotals.forEach((_, index) => paintFooter(totalsExcelRow + (showCost ? 1 : 0) + index, 'F0F9FF'));
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, 'Budget vs consumption');
    const raw = XLSX.write(book, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
    const blob = new Blob([raw], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `budget-vs-consumption-${data.job.jobNumber}.xlsx`;
    anchor.click();
    URL.revokeObjectURL(url);
    toast.success('Report exported to Excel');
  };

  const handlePrint = () => {
    const printContent = document.getElementById('job-consumption-print-content');
    if (!printContent) return;

    const printWindow = window.open('', '', 'height=600,width=900');
    if (!printWindow) {
      toast.error('Please enable popups to print');
      return;
    }

    printWindow.document.write(`
      <!DOCTYPE html>
      <html>
        <head>
          <title>Budget vs Consumption - ${data?.job.jobNumber ?? ''}</title>
          <style>
            body { font-family: Arial, sans-serif; margin: 0; padding: 20px; background: white; color: #333; }
            .container { max-width: 1024px; margin: 0 auto; }
            table { width: 100%; border-collapse: collapse; margin-top: 20px; }
            th { background-color: #f5f5f5; padding: 10px; text-align: left; font-weight: bold; border-bottom: 2px solid #333; font-size: 12px; }
            td { padding: 8px 10px; border-bottom: 1px solid #ddd; font-size: 12px; }
            tr:nth-child(even) { background-color: #f9f9f9; }
            .num { text-align: right; font-variant-numeric: tabular-nums; }
            .total-row { background-color: #ecfdf5; font-weight: bold; }
            .value-row { background-color: #f0f9ff; font-weight: bold; }
          </style>
        </head>
        <body>
          <div class="container">${printContent.innerHTML}</div>
        </body>
      </html>
    `);

    printWindow.document.close();
    setTimeout(() => {
      printWindow.print();
      printWindow.close();
    }, 250);
  };

  return (
    <section className={cn(materialCard, 'p-3.5')}>
      <div className="flex flex-wrap items-center justify-between gap-3 px-2 pb-2">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <h2 className={materialHeading}>Budget vs consumption</h2>
          {showCost ? <div role="group" aria-label="Costing method" className="flex rounded-lg bg-muted p-0.5">
            {COSTING_METHODS.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={method === item.id}
                onClick={() => setMethod(item.id)}
                className={cn(
                  'whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  method === item.id ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {item.label}
              </button>
            ))}
          </div> : null}
          {dateKeys.length > 0 ? (
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="size-4 accent-teal-700"
                checked={showDays}
                onChange={(event) => {
                  setDaysPicked(event.target.checked);
                  setOpenRows({});
                }}
              />
              Qty by date
            </label>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" type="button" onClick={handlePrint} disabled={loading || !data}>
            Print
          </Button>
          <Button
            variant="secondary"
            size="sm"
            type="button"
            onClick={() => void excelExport.run(handleExportExcel)}
            loading={excelExport.pending}
            disabled={loading || !data}
          >
            Export Excel
          </Button>
        </div>
      </div>

      {!loading && budgetProblem ? (
        <p className="mx-2 mb-2 rounded-lg bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-200/90">
          <span className="font-semibold">Budget data unavailable.</span> {budgetProblem} Showing actual consumption only.
        </p>
      ) : null}

      <div ref={tableRef}>
        {loading ? (
          <Skeleton className="mx-2 h-56" />
        ) : rows.length === 0 ? (
          <p className="px-2 py-8 text-center text-sm text-muted-foreground">No budget or consumption recorded yet.</p>
        ) : (
          <ListTable>
            <table className={cn(jobTable, 'text-[13px]')}>
              <thead className={jobTableHead}>
                <tr>
                  <th>Material</th>
                  <th>Unit</th>
                  {dayColumns.map((key) => (
                    <th key={key} className="whitespace-nowrap px-1! text-right text-[11px]" title={dateColumnHeading(key)}>{shortDay(key, withYear)}</th>
                  ))}
                  <th className="text-right">Actual qty</th>
                  {showBudgetColumns ? (
                    <>
                      <th className="text-right">Budget qty</th>
                      <th className="text-right">Qty variance</th>
                      {showCost ? <th className="text-right">Budget ({currencyCode})</th> : null}
                    </>
                  ) : null}
                  {showCost ? <th className="text-right">Actual ({currencyCode})</th> : null}
                  {showCostVariance ? <th className="text-right">Variance ({currencyCode})</th> : null}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const qtyVar = row.actualQty - row.budgetQty;
                  const costVar = row.actualCost - row.budgetCost;
                  const days = daysOf(Object.fromEntries(Object.entries(row.dispatchByDate).map(([key, day]) => [key, day.qty])));
                  const canOpen = folded && days.length > 0;
                  return (
                    <Fragment key={row.materialId}>
                      <tr className={cn(jobTableRow, canOpen && 'cursor-pointer hover:bg-muted/40')} onClick={canOpen ? () => toggleRow(row.materialId) : undefined}>
                        <td className="font-medium text-foreground">{rowName(row.materialId, row.materialName, days.length > 0)}</td>
                        <td className="text-muted-foreground">{row.unit}</td>
                        {dayColumns.map((key) => (
                          <td key={key} className={cn(jobNumberCell, 'px-1! text-xs text-muted-foreground')}>
                            {row.dispatchByDate[key] ? formatQuantity(row.dispatchByDate[key].qty) : null}
                          </td>
                        ))}
                        <td className={cn(jobNumberCell, 'font-semibold', actualQtyTone(row.actualQty, row.budgetQty, showBudgetColumns))}>{formatQuantity(row.actualQty)}</td>
                        {showBudgetColumns ? (
                          <>
                            <td className={jobNumberCell}>{formatQuantity(row.budgetQty)}</td>
                            <td className={cn(jobNumberCell, actualQtyTone(row.actualQty, row.budgetQty, true))}>{signedQty(qtyVar)}</td>
                            {showCost ? <td className={jobNumberCell}>{plainAmount(row.budgetCost)}</td> : null}
                          </>
                        ) : null}
                        {showCost ? <td className={cn(jobNumberCell, 'font-semibold')}>{plainAmount(row.actualCost)}</td> : null}
                        {showCostVariance ? (
                          <td className={cn(jobNumberCell, varianceTone(costVar))}>
                            {signedAmount(costVar)} <span className="text-xs">{signedPercent(variancePercent(row.actualCost, row.budgetCost))}</span>
                          </td>
                        ) : null}
                      </tr>
                      {canOpen && isOpen(row.materialId) ? (
                        <tr className="[&>td]:px-2.5 [&>td]:pb-2.5">
                          <td colSpan={columnCount} className="sm:pl-7!"><DayList days={days} unit={row.unit} withYear={withYear} /></td>
                        </tr>
                      ) : null}
                    </Fragment>
                  );
                })}
              </tbody>
              <tfoot className="font-semibold">
                {(quantityTotals.length > 0 ? quantityTotals : [null]).map((total, index) => {
                  const id = `total-${total?.unit ?? ''}`;
                  return (
                    <Fragment key={id}>
                      <tr className={cn(jobTableRow, 'bg-muted/60')}>
                        <td>{rowName(id, index === 0 ? 'Totals' : 'Total qty', total !== null)}</td>
                        <td className="text-muted-foreground">{total?.unit}</td>
                        {dayColumns.map((key) => (
                          <td key={key} className={cn(jobNumberCell, 'px-1! text-xs')}>{total ? formatQuantity(total.byDate[key] ?? 0) : null}</td>
                        ))}
                        <td className={jobNumberCell}>{total ? formatQuantity(total.totalQty) : null}</td>
                        {showBudgetColumns ? (
                          <>
                            <td />
                            <td />
                            {showCost ? <td className={jobNumberCell}>{index === 0 ? plainAmount(totals.totalBudget) : null}</td> : null}
                          </>
                        ) : null}
                        {showCost ? <td className={jobNumberCell}>{index === 0 ? plainAmount(totals.totalActual) : null}</td> : null}
                        {showCostVariance ? (
                          <td className={cn(jobNumberCell, varianceTone(totals.totalVariance))}>
                            {index === 0 ? <>{signedAmount(totals.totalVariance)} <span className="text-xs">{signedPercent(totals.totalVariancePct)}</span></> : null}
                          </td>
                        ) : null}
                      </tr>
                      {total && isOpen(id) ? (
                        <tr className="bg-muted/60 font-normal [&>td]:px-2.5 [&>td]:pb-2.5">
                          <td colSpan={columnCount} className="sm:pl-7!"><DayList days={daysOf(total.byDate)} unit={total.unit} withYear={withYear} /></td>
                        </tr>
                      ) : null}
                    </Fragment>
                  );
                })}
              </tfoot>
            </table>
          </ListTable>
        )}
      </div>

      {loading ? null : <p className="px-2 pt-3 text-xs text-muted-foreground">Generated on {formatDateTime(new Date())}</p>}
      <div id="job-consumption-print-content" className="hidden">
        {loading ? null : <PrintContent costing={costing} scopeNote={scopeNote} currencyCode={currencyCode} showCost={showCost} />}
      </div>
    </section>
  );
}
