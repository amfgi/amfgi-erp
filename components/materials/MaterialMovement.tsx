'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';

import { DateField } from '@/components/ui/DateField';
import { Button } from '@/components/ui/shadcn/button';
import { Select } from '@/components/ui/shadcn/select';
import { Skeleton } from '@/components/ui/shadcn/skeleton';
import { materialCard, materialHeading, materialLink, materialRow } from '@/components/materials/materialStyles';
import { formatAmount, formatQuantity } from '@/lib/materials/materialProfile';
import { MATERIAL_TRANSACTION_REPORT_TYPE_OPTIONS } from '@/lib/materials/materialTransactionReport';
import { DATE_RANGE_PRESET_OPTIONS, getDateRangeForPreset, type DateRangePreset } from '@/lib/reports/dateRangePresets';
import { cn } from '@/lib/utils';
import { useGetMaterialTransactionReportQuery } from '@/store/hooks';

const PAGE_ROWS = 50;

export type MovementRow = {
  id: string;
  kind: string;
  date: string;
  kindLabel: string;
  jobNumber: string | null;
  partyName: string | null;
  quantity: number;
  unit: string;
  value: number;
  href: string | null;
  direction: 'in' | 'out' | null;
  receiptNote: string | null;
};

/** Leaves out the undo of an entry that was deleted, since the entry itself is no longer listed. */
export function movementRows<Row extends MovementRow>(rows: Row[] | undefined): Row[] {
  return (rows ?? []).filter((row) => row.direction !== null);
}

export function MovementTable({ rows, currencyCode }: { rows: MovementRow[]; currencyCode: string }) {
  const unit = rows[0]?.unit ?? '';
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm sm:min-w-[540px]">
        <thead className="text-xs text-muted-foreground">
          <tr className="border-b border-(--border-soft)">
            <th className="py-2 pr-4 font-normal">Date</th>
            <th className="py-2 pr-4 font-normal">Type</th>
            <th className="hidden py-2 pr-4 font-normal sm:table-cell">Job / party</th>
            <th className="whitespace-nowrap py-2 pl-3 text-right font-normal">In ({unit})</th>
            <th className="whitespace-nowrap py-2 pl-3 text-right font-normal">Out ({unit})</th>
            <th className="hidden py-2 pl-4 text-right font-normal sm:table-cell">Value</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const party = [row.receiptNote, row.jobNumber, row.partyName].filter(Boolean).join(', ') || '—';
            return (
              <tr key={row.id} className={materialRow}>
                <td className="w-28 whitespace-nowrap py-2.5 pr-4 align-top text-muted-foreground">{row.date}</td>
                <td className="py-2.5 pr-4 align-top font-medium text-foreground sm:w-36 sm:whitespace-nowrap">
                  {/* Opening stock links back to this page. */}
                  {row.href && row.kind !== 'opening_stock' ? (
                    <Link href={row.href} className="rounded underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                      {row.kindLabel}
                    </Link>
                  ) : (
                    row.kindLabel
                  )}
                  <span className="block text-xs font-normal text-muted-foreground sm:hidden">
                    {party}
                    <span className="block tabular-nums">{formatAmount(Math.abs(row.value), currencyCode)}</span>
                  </span>
                </td>
                <td className="hidden py-2.5 pr-4 text-muted-foreground sm:table-cell">{party}</td>
                {(['in', 'out'] as const).map((side) => (
                  <td key={side} className="whitespace-nowrap py-2.5 pl-3 text-right align-top tabular-nums text-foreground sm:w-24">
                    {row.direction === side ? formatQuantity(Math.abs(row.quantity)) : null}
                  </td>
                ))}
                <td className="hidden w-36 whitespace-nowrap py-2.5 pl-4 text-right align-top tabular-nums text-muted-foreground sm:table-cell">
                  {formatAmount(Math.abs(row.value), currencyCode)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function MovementSkeleton() {
  return (
    <div className="flex flex-col gap-3 py-2" aria-busy="true" aria-label="Loading stock movement">
      {Array.from({ length: 4 }).map((_, index) => (
        <Skeleton key={index} className="h-6 w-full" />
      ))}
    </div>
  );
}

export default function MaterialMovement({ materialId, currencyCode }: { materialId: string; currencyCode: string }) {
  const [preset, setPreset] = useState<DateRangePreset>('all');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [kind, setKind] = useState('all');
  const [visible, setVisible] = useState(PAGE_ROWS);
  const { currentData, isFetching, isError } = useGetMaterialTransactionReportQuery(
    { materialId, from: from || undefined, to: to || undefined },
    { refetchOnMountOrArgChange: true },
  );

  const rows = useMemo(
    () => movementRows(currentData?.rows).filter((row) => kind === 'all' || row.kind === kind),
    [currentData, kind],
  );

  const changePreset = (next: DateRangePreset) => {
    setPreset(next);
    setVisible(PAGE_ROWS);
    if (next === 'custom') return;
    const range = getDateRangeForPreset(next);
    setFrom(range?.from ?? '');
    setTo(range?.to ?? '');
  };

  return (
    <section className={cn(materialCard, 'p-5 sm:p-6')}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className={materialHeading}>Stock movement</h2>
        <div className="flex flex-wrap items-center gap-2">
          <Select aria-label="Type" className="w-auto" value={kind} onChange={(event) => { setKind(event.target.value); setVisible(PAGE_ROWS); }}>
            {MATERIAL_TRANSACTION_REPORT_TYPE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </Select>
          <Select aria-label="Dates" className="w-auto" value={preset} onChange={(event) => changePreset(event.target.value as DateRangePreset)}>
            {DATE_RANGE_PRESET_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </Select>
          {preset === 'custom' ? (
            <>
              <DateField aria-label="From" className="w-36" value={from} onChange={(event) => setFrom(event.target.value)} />
              <DateField aria-label="To" className="w-36" value={to} onChange={(event) => setTo(event.target.value)} />
            </>
          ) : null}
        </div>
      </div>

      <div className="mt-3">
        {isError ? (
          <p className="py-4 text-sm text-muted-foreground">Could not load stock movement.</p>
        ) : !currentData && isFetching ? (
          <MovementSkeleton />
        ) : rows.length === 0 ? (
          <p className="py-4 text-sm text-muted-foreground">No stock movement for this choice.</p>
        ) : (
          <>
            <MovementTable rows={rows.slice(0, visible)} currencyCode={currencyCode} />
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground">
              <span>{Math.min(visible, rows.length)} of {rows.length} entries. Returned quantity is taken off its dispatch.</span>
              {rows.length > visible ? (
                <Button type="button" variant="ghost" size="sm" className={materialLink} onClick={() => setVisible((count) => count + PAGE_ROWS)}>
                  Show more
                </Button>
              ) : null}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
