'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';

import { Badge, type BadgeVariant } from '@/components/ui/Badge';
import { Button, buttonVariants } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import { Skeleton } from '@/components/ui/shadcn/skeleton';
import { SUPPLIER_HISTORY_VISIBLE_FILTERS, localTodayYmd, type SupplierHistoryFilter } from '@/lib/suppliers/supplierHistoryRules';
import { cn } from '@/lib/utils';
import { formatCurrency, formatDate } from '@/lib/utils/formatters';
import { readApiJson } from '@/lib/utils/readApiResponse';

type HistoryRow = {
  type: string;
  id: string;
  occurredOn: string;
  reference: string;
  detail: string;
  amount: number | null;
  status: string;
  href: string;
  payHref: string | null;
};

const FILTER_LABEL: Record<SupplierHistoryFilter, string> = {
  purchase: 'LPO & goods receipt',
  payment: 'Payment',
  subcontract: 'Subcontract',
};

type TypeFilter = '' | SupplierHistoryFilter;

/**
 * In this list an LPO still waiting on goods is Unprocessed, or Partly delivered once some
 * goods came in. A goods receipt is Processed; payment state lives on the Payment tab.
 * A cancelled or void receipt keeps that status so it is not read as done.
 */
function displayStatus(row: HistoryRow): string {
  if (row.type === 'lpo') return row.status === 'Partially received' ? 'Partly delivered' : 'Unprocessed';
  if (row.type === 'receipt') return row.status === 'Cancelled' || row.status === 'Void' ? row.status : 'Processed';
  return row.status;
}

function statusVariant(status: string): BadgeVariant {
  if (['Paid', 'Cleared', 'Received', 'Processed'].includes(status)) return 'green';
  if (status === 'Unprocessed') return 'yellow';
  if (['Partly delivered', 'Part paid'].includes(status)) return 'blue';
  if (['Open', 'Pending', 'On transit', 'Partially received'].includes(status)) return 'yellow';
  if (['Cancelled', 'Bounced', 'Unpaid'].includes(status)) return 'red';
  if (status === 'Ordered') return 'blue';
  return 'gray';
}

export default function SupplierHistory({
  supplierId,
  type,
  onTypeChange,
}: {
  supplierId: string;
  type: TypeFilter;
  onTypeChange: (type: TypeFilter) => void;
}) {
  const router = useRouter();
  const today = localTodayYmd();
  const columnCount = 5;
  // The list opens on LPOs and goods receipts. Other types are switched on with their own button.
  const activeType: SupplierHistoryFilter = type || 'purchase';
  // No dates picked means all time. Picking a date narrows the list to that range.
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const allTime = !from && !to;
  const [query, setQuery] = useState('');
  const [offset, setOffset] = useState(0);
  const [rows, setRows] = useState<HistoryRow[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadedOnce, setLoadedOnce] = useState(false);
  const [trackedType, setTrackedType] = useState(type);
  const requestId = useRef(0);
  if (type !== trackedType) {
    setTrackedType(type);
    setOffset(0);
  }

  const load = useCallback(async () => {
    const request = ++requestId.current;
    setLoading(true);
    const params = new URLSearchParams();
    if (allTime) params.set('all', '1');
    else {
      if (from) params.set('from', from);
      if (to) params.set('to', to);
    }
    if (query.trim()) params.set('q', query.trim());
    params.set('type', activeType);
    if (offset > 0) params.set('offset', String(offset));
    try {
      const res = await fetch(`/api/suppliers/${supplierId}/history?${params}`, { cache: 'no-store' });
      const json = await readApiJson<{ rows?: HistoryRow[]; hasMore?: boolean }>(res);
      if (request !== requestId.current) return;
      if (!res.ok || !json?.success) {
        toast.error(json?.error ?? 'Could not load supply history');
        setRows([]);
        setHasMore(false);
        return;
      }
      setRows(json.data?.rows ?? []);
      setHasMore(Boolean(json.data?.hasMore));
    } finally {
      if (request === requestId.current) {
        setLoading(false);
        setLoadedOnce(true);
      }
    }
  }, [activeType, allTime, from, offset, query, supplierId, to]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section className="flex flex-col gap-3">
      <div>
        <h2 className="text-lg font-semibold">Supply history</h2>
        <p className="text-sm text-muted-foreground">Header figures are all time. This table follows the dates and type you pick.</p>
      </div>
      <div className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-3 shadow-sm">
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            Search
            <Input value={query} onChange={(event) => { setOffset(0); setQuery(event.target.value); }} className="h-8 w-44" placeholder="LPO, receipt, cheque…" />
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            From
            <Input type="date" value={from} max={to || today} onChange={(event) => { setOffset(0); setFrom(event.target.value); }} className="h-8 w-36" />
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            To
            <Input type="date" value={to} min={from || undefined} onChange={(event) => { setOffset(0); setTo(event.target.value); }} className="h-8 w-36" />
          </label>
          <Button type="button" size="sm" variant={allTime ? 'default' : 'outline'} onClick={() => { setOffset(0); setFrom(''); setTo(''); }}>
            All time
          </Button>
        </div>
        <div
          role="tablist"
          aria-label="History type"
          className="relative grid w-full max-w-md rounded-xl bg-muted p-1"
          style={{ gridTemplateColumns: `repeat(${SUPPLIER_HISTORY_VISIBLE_FILTERS.length}, minmax(0, 1fr))` }}
        >
          {/* The highlight slides under the active tab. */}
          <span
            aria-hidden
            className="absolute inset-y-1 left-1 rounded-lg bg-background shadow-sm transition-transform duration-300 ease-out motion-reduce:transition-none"
            style={{
              width: `calc((100% - 0.5rem) / ${SUPPLIER_HISTORY_VISIBLE_FILTERS.length})`,
              transform: `translateX(${Math.max(0, SUPPLIER_HISTORY_VISIBLE_FILTERS.indexOf(activeType)) * 100}%)`,
            }}
          />
          {SUPPLIER_HISTORY_VISIBLE_FILTERS.map((item) => (
            <button
              key={item}
              type="button"
              role="tab"
              aria-selected={activeType === item}
              onClick={() => onTypeChange(item === 'purchase' ? '' : item)}
              className={cn(
                'relative z-10 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors duration-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50',
                activeType === item ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {FILTER_LABEL[item]}
            </button>
          ))}
        </div>
      </div>

      <div
        aria-busy={loading}
        className={cn('min-h-64 overflow-x-auto rounded-2xl border border-border bg-card shadow-sm transition-opacity duration-300 ease-out', loading && loadedOnce && 'opacity-50')}
      >
        <table className="w-full min-w-[560px] text-left text-sm">
          <thead className="bg-muted/50 text-[11px] uppercase tracking-wide text-muted-foreground">
            <tr>
              {['Date', 'Reference', 'Amount', 'Status', ''].map((heading) => (
                <th key={heading || 'open'} className="px-3 py-2 font-medium">{heading}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {loading && !loadedOnce ? (
              Array.from({ length: 5 }).map((_, index) => (
                <tr key={`skeleton-${index}`} className="border-t border-border">
                  <td colSpan={columnCount} className="px-3 py-2.5">
                    <Skeleton className="h-5 w-full" />
                  </td>
                </tr>
              ))
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={columnCount} className="px-3 py-8 text-center text-sm text-muted-foreground">{loading ? 'Loading history…' : 'Nothing in this range.'}</td>
              </tr>
            ) : (
              rows.map((row) => (
                <tr
                  key={`${row.type}-${row.id}`}
                  role="link"
                  tabIndex={0}
                  data-nav-href={row.href}
                  aria-label={`Open ${row.reference}`}
                  onClick={() => router.push(row.href)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') router.push(row.href);
                  }}
                  className="cursor-pointer border-t border-border transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none"
                >
                  <td className="px-3 py-2.5 whitespace-nowrap text-xs">{formatDate(row.occurredOn)}</td>
                  <td className="px-3 py-2.5 font-medium">{row.reference}</td>
                  <td className="px-3 py-2.5 tabular-nums">{row.amount == null ? '—' : formatCurrency(row.amount)}</td>
                  <td className="px-3 py-2.5">
                    <Badge label={displayStatus(row)} variant={statusVariant(displayStatus(row))} />
                  </td>
                  <td className="px-3 py-2 text-right">
                    {row.payHref ? (
                      <Link
                        href={row.payHref}
                        data-nav-href={row.payHref}
                        onClick={(event) => event.stopPropagation()}
                        onKeyDown={(event) => event.stopPropagation()}
                        className={buttonVariants({ variant: 'outline', size: 'sm', className: 'h-7 px-3' })}
                      >
                        Pay
                      </Link>
                    ) : null}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">{offset === 0 ? 'Latest' : `From row ${offset + 1}`}</p>
        <div className="flex gap-2">
          <Button type="button" size="sm" variant="outline" disabled={offset === 0 || loading} onClick={() => setOffset((value) => Math.max(0, value - 50))}>
            Previous
          </Button>
          <Button type="button" size="sm" variant="outline" disabled={!hasMore || loading} onClick={() => setOffset((value) => value + 50)}>
            Next
          </Button>
        </div>
      </div>
    </section>
  );
}
