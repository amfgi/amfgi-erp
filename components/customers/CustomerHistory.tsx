'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';

import BatchPaymentModal, { type BatchPaymentRow } from '@/components/accounting/BatchPaymentModal';
import InvoiceDocumentModal from '@/components/sales/InvoiceDocumentModal';
import { Badge, type BadgeVariant } from '@/components/ui/Badge';
import { Button } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import { Skeleton } from '@/components/ui/shadcn/skeleton';
import type { CustomerHistoryType, CustomerSalesFilter } from '@/lib/customers/customerHistoryRules';
import { localTodayYmd } from '@/lib/suppliers/supplierHistoryRules';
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
  openAmount: number | null;
  status: string;
  href: string | null;
  receiveInvoiceId: string | null;
};

const FILTER_LABEL: Record<CustomerSalesFilter, string> = {
  invoice: 'Invoice',
  proforma: 'Proforma',
  quotation: 'Quotation',
};

function statusVariant(status: string): BadgeVariant {
  if (['Paid', 'Cleared', 'Invoiced', 'PO received'].includes(status)) return 'green';
  if (['Part paid', 'Quotation'].includes(status)) return 'blue';
  if (['Draft', 'Pending', 'Query'].includes(status)) return 'yellow';
  if (['Unpaid', 'Bounced', 'Cancelled', 'Rejected', 'Lost'].includes(status)) return 'red';
  return 'gray';
}

/** What a new document on each list is called, and the page it opens on. */
const CREATE: Record<CustomerSalesFilter, { label: string; path: string }> = {
  invoice: { label: 'New invoice', path: '/sales/invoices/form' },
  proforma: { label: 'New proforma', path: '/sales/proformas/form' },
  quotation: { label: 'New query', path: '/sales/queries/form' },
};

type Common = {
  customerId: string;
  customerName: string;
  /** Payments can be received here. */
  canReceive: boolean;
  /** Runs after a payment is saved or voided, so the header figures follow. */
  onChanged: () => void;
};

type Props =
  | (Common & { payments: true })
  | (Common & {
      payments?: false;
      /** The sales lists this user may open. Never empty. */
      filters: CustomerSalesFilter[];
      type: '' | CustomerSalesFilter;
      onTypeChange: (type: '' | CustomerSalesFilter) => void;
      /** The documents this user may start for the customer. */
      creatable: CustomerSalesFilter[];
    });

export default function CustomerHistory(props: Props) {
  const { customerId, customerName, canReceive, onChanged } = props;
  const router = useRouter();
  const today = localTodayYmd();
  const filters = props.payments ? [] : props.filters;
  // Sales opens on the first list this user may see. The others are switched on with their own button.
  const activeType: CustomerHistoryType = props.payments
    ? 'payment'
    : props.type && filters.includes(props.type) ? props.type : filters[0];
  const showOpen = activeType === 'invoice';
  const showTick = canReceive && (activeType === 'invoice' || activeType === 'payment');
  const headings = [...(showTick ? ['Select'] : []), 'Date', 'Reference', 'Details', 'Amount', ...(showOpen ? ['Open'] : []), 'Status', ''];
  const columnCount = headings.length;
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
  const [trackedType, setTrackedType] = useState(activeType);
  const requestId = useRef(0);
  const [picked, setPicked] = useState<Map<string, BatchPaymentRow>>(new Map());
  const [batchOpen, setBatchOpen] = useState(false);
  const [receiveId, setReceiveId] = useState<string | null>(null);
  const pickedFils = [...picked.values()].reduce((sum, row) => sum + row.openFils, 0);
  if (activeType !== trackedType) {
    setTrackedType(activeType);
    setOffset(0);
    setPicked(new Map());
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
      const res = await fetch(`/api/customers/${customerId}/history?${params}`, { cache: 'no-store' });
      const json = await readApiJson<{ rows?: HistoryRow[]; hasMore?: boolean }>(res);
      if (request !== requestId.current) return;
      if (!res.ok || !json?.success) {
        toast.error(json?.error ?? (props.payments ? 'Could not load payments' : 'Could not load sales'));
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
  }, [activeType, allTime, customerId, from, offset, props.payments, query, to]);

  useEffect(() => {
    void load();
  }, [load]);

  const togglePicked = (row: HistoryRow, invoiceId: string) => {
    setPicked((current) => {
      const next = new Map(current);
      if (!next.delete(invoiceId)) {
        const documentDate = row.occurredOn.slice(0, 10);
        next.set(invoiceId, {
          id: invoiceId,
          primary: row.reference,
          secondary: formatDate(documentDate),
          openFils: Math.round((row.openAmount ?? row.amount ?? 0) * 100),
          documentDate,
        });
      }
      return next;
    });
  };

  const paymentsChanged = () => {
    setPicked(new Map());
    void load();
    onChanged();
  };

  const create = !props.payments && activeType !== 'payment' && props.creatable.includes(activeType) ? CREATE[activeType] : null;
  const createHref = create ? `${create.path}?customerId=${encodeURIComponent(customerId)}` : null;

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h2 className="text-lg font-semibold">{props.payments ? 'Payments' : 'Sales'}</h2>
        <p className="text-sm text-muted-foreground">{props.payments
            ? 'Money received, invoices still unpaid, and manual journal entries. A part paid invoice shows only what is left.'
            : 'Header figures are all time. This table follows the dates and type you pick.'}</p>
      </div>
        {create && createHref ? (
          <Button type="button" size="sm" data-nav-href={createHref} onClick={() => router.push(createHref)}>
            {create.label}
          </Button>
        ) : null}
      </div>
      <div className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-3 shadow-sm">
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            Search
            <Input value={query} onChange={(event) => { setOffset(0); setQuery(event.target.value); }} className="h-8 w-44" placeholder={props.payments ? 'Invoice, cheque, journal…' : 'Number, job, LPO…'} />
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
          {picked.size > 0 ? (
            <div className="ml-auto flex flex-wrap items-center gap-2">
              <span className="text-xs tabular-nums text-muted-foreground">{picked.size} selected, {formatCurrency(pickedFils / 100)}</span>
              <Button type="button" size="sm" variant="ghost" onClick={() => setPicked(new Map())}>Clear</Button>
              <Button type="button" size="sm" onClick={() => {
                if (picked.size === 1) setReceiveId([...picked.keys()][0]);
                else setBatchOpen(true);
              }}>Receive payment</Button>
            </div>
          ) : null}
        </div>
        {!props.payments && filters.length > 1 ? (
        <div
          role="tablist"
          aria-label="History type"
          className="relative grid w-full max-w-md rounded-xl bg-muted p-1"
          style={{ gridTemplateColumns: `repeat(${filters.length}, minmax(0, 1fr))` }}
        >
          {/* The highlight slides under the active tab. */}
          <span
            aria-hidden
            className="absolute inset-y-1 left-1 rounded-lg bg-background shadow-sm transition-transform duration-300 ease-out motion-reduce:transition-none"
            style={{
              width: `calc((100% - 0.5rem) / ${filters.length})`,
              transform: `translateX(${Math.max(0, filters.findIndex((item) => item === activeType)) * 100}%)`,
            }}
          />
          {filters.map((item) => (
            <button
              key={item}
              type="button"
              role="tab"
              aria-selected={activeType === item}
              onClick={() => props.onTypeChange(item === filters[0] ? '' : item)}
              className={cn(
                'relative z-10 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors duration-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50',
                activeType === item ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {FILTER_LABEL[item]}
            </button>
          ))}
        </div>
        ) : null}
      </div>

      <div
        aria-busy={loading}
        className={cn('min-h-64 overflow-x-auto rounded-2xl border border-border bg-card shadow-sm transition-opacity duration-300 ease-out', loading && loadedOnce && 'opacity-50')}
      >
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead className="bg-muted/50 text-[11px] uppercase tracking-wide text-muted-foreground">
            <tr>
              {headings.map((heading) => (
                <th key={heading || 'action'} className={cn('px-3 py-2 font-medium', !heading && 'sticky right-0', (heading === 'Amount' || heading === 'Open') && 'text-right')}>{heading === 'Select' ? <span className="sr-only">Select</span> : heading}</th>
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
              rows.map((row) => {
                const href = row.href;
                const invoiceId = row.receiveInvoiceId;
                return (
                <tr
                  key={`${row.type}-${row.id}`}
                  {...(href ? { role: 'link', tabIndex: 0, 'data-nav-href': href, 'aria-label': `Open ${row.reference}`, onClick: () => router.push(href) } : {})}
                  onKeyDown={(event) => {
                    if (href && event.key === 'Enter') router.push(href);
                  }}
                  className={cn('border-t border-border transition-colors', href && 'cursor-pointer hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none')}
                >
                  {showTick ? (
                    <td className="w-10 px-3 py-2.5" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
                      {invoiceId ? (
                        <input
                          type="checkbox"
                          aria-label={`Select ${row.reference}`}
                          className="size-4 align-middle accent-emerald-600"
                          checked={picked.has(invoiceId)}
                          onChange={() => togglePicked(row, invoiceId)}
                        />
                      ) : null}
                    </td>
                  ) : null}
                  <td className="px-3 py-2.5 whitespace-nowrap text-xs">{formatDate(row.occurredOn)}</td>
                  <td className="whitespace-nowrap px-3 py-2.5 font-medium">{row.reference}</td>
                  <td className="max-w-[9rem] truncate px-3 2xl:max-w-[16rem] py-2.5 text-xs text-muted-foreground" title={row.detail || undefined}>{row.detail || '—'}</td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">{row.amount == null ? '—' : formatCurrency(row.amount)}</td>
                  {showOpen ? <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">{row.openAmount == null ? '—' : formatCurrency(row.openAmount)}</td> : null}
                  <td className="whitespace-nowrap px-3 py-2.5">
                    <Badge label={row.status} variant={statusVariant(row.status)} />
                  </td>
                  {/* Receive stays in view when the screen is narrower than the table. */}
                  <td className="sticky right-0 bg-card px-3 py-2 text-right">
                    {canReceive && invoiceId ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7 px-3"
                        onClick={(event) => {
                          event.stopPropagation();
                          setReceiveId(invoiceId);
                        }}
                        onKeyDown={(event) => event.stopPropagation()}
                      >
                        Receive
                      </Button>
                    ) : null}
                  </td>
                </tr>
                );
              })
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

      {batchOpen && picked.size > 0 ? (
        <BatchPaymentModal
          kind="invoices"
          partyName={customerName}
          rows={[...picked.values()]}
          onClose={() => setBatchOpen(false)}
          onSaved={() => {
            setBatchOpen(false);
            toast.success('Payment received');
            paymentsChanged();
          }}
        />
      ) : null}
      {receiveId ? (
        <InvoiceDocumentModal invoiceId={receiveId} canManage={canReceive} onClose={() => setReceiveId(null)} onChanged={paymentsChanged} />
      ) : null}
    </section>
  );
}
