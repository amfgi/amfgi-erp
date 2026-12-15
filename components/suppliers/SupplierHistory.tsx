'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import toast from 'react-hot-toast';

import { Badge, type BadgeVariant } from '@/components/ui/Badge';
import { Button } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import { SUPPLIER_HISTORY_TYPES, localTodayYmd, shiftYmdMonths, type SupplierHistoryType } from '@/lib/suppliers/supplierHistoryRules';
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

const TYPE_LABEL: Record<string, string> = {
  lpo: 'Purchase order',
  receipt: 'Goods receipt',
  payment: 'Payment',
  subcontract: 'Subcontract',
};

type TypeFilter = '' | SupplierHistoryType;

function statusVariant(status: string): BadgeVariant {
  if (['Paid', 'Cleared', 'Received'].includes(status)) return 'green';
  if (['Open', 'Pending', 'On transit', 'Partially received'].includes(status)) return 'yellow';
  if (['Cancelled', 'Bounced'].includes(status)) return 'red';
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
  const today = localTodayYmd();
  const [from, setFrom] = useState(shiftYmdMonths(today, -12));
  const [to, setTo] = useState(today);
  const [allTime, setAllTime] = useState(false);
  const [query, setQuery] = useState('');
  const [offset, setOffset] = useState(0);
  const [rows, setRows] = useState<HistoryRow[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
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
    if (type) params.set('type', type);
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
      if (request === requestId.current) setLoading(false);
    }
  }, [allTime, from, offset, query, supplierId, to, type]);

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
            <Input type="date" value={from} disabled={allTime} onChange={(event) => { setOffset(0); setFrom(event.target.value); }} className="h-8 w-36" />
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            To
            <Input type="date" value={to} disabled={allTime} onChange={(event) => { setOffset(0); setTo(event.target.value); }} className="h-8 w-36" />
          </label>
          <Button type="button" size="sm" variant={allTime ? 'default' : 'outline'} onClick={() => { setOffset(0); setAllTime((value) => !value); }}>
            All time
          </Button>
        </div>
        <div className="flex flex-wrap gap-1">
          <button type="button" className={chipClass(type === '')} onClick={() => onTypeChange('')}>All</button>
          {SUPPLIER_HISTORY_TYPES.map((item) => (
            <button key={item} type="button" className={chipClass(type === item)} onClick={() => onTypeChange(item)}>
              {TYPE_LABEL[item]}
            </button>
          ))}
        </div>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-border bg-card shadow-sm">
        <table className="w-full min-w-[720px] text-left text-sm">
          <thead className="bg-muted/50 text-[11px] uppercase tracking-wide text-muted-foreground">
            <tr>
              {['Date', 'Type', 'Reference', 'Detail', 'Amount', 'Status', ''].map((heading) => (
                <th key={heading || 'open'} className="px-3 py-2 font-medium">{heading}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={7} className="px-3 py-8 text-center text-sm text-muted-foreground">Loading history…</td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-3 py-8 text-center text-sm text-muted-foreground">Nothing in this range.</td>
              </tr>
            ) : (
              rows.map((row) => (
                <tr key={`${row.type}-${row.id}`} className="border-t border-border">
                  <td className="px-3 py-2.5 whitespace-nowrap text-xs">{formatDate(row.occurredOn)}</td>
                  <td className="px-3 py-2.5 text-xs">{TYPE_LABEL[row.type] ?? row.type}</td>
                  <td className="px-3 py-2.5 font-medium">{row.reference}</td>
                  <td className="px-3 py-2.5 text-xs text-muted-foreground">{row.detail}</td>
                  <td className="px-3 py-2.5 tabular-nums">{row.amount == null ? '—' : formatCurrency(row.amount)}</td>
                  <td className="px-3 py-2.5"><Badge label={row.status} variant={statusVariant(row.status)} /></td>
                  <td className="px-3 py-2.5 text-right">
                    <Link href={row.href} data-nav-href={row.href} className="text-xs font-medium text-emerald-700 underline-offset-2 hover:underline dark:text-emerald-300">Open</Link>
                    {row.payHref ? (
                      <Link href={row.payHref} data-nav-href={row.payHref} className="ml-3 text-xs font-medium text-emerald-700 underline-offset-2 hover:underline dark:text-emerald-300">Pay</Link>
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

function chipClass(active: boolean) {
  return cn(
    'rounded-full border px-2.5 py-1 text-xs',
    active ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-border bg-background text-muted-foreground hover:text-foreground',
  );
}
