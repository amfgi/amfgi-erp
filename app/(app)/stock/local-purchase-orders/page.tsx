'use client';

import { useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import toast from 'react-hot-toast';

import LpoPdfHost, { LPO_PAGE_SELECTOR, lpoPdfName, waitForLpoPrintRoot } from '@/components/stock/LpoPdfHost';
import LpoRowActions from '@/components/stock/LpoRowActions';
import LpoViewModal from '@/components/stock/LpoViewModal';
import { Badge } from '@/components/ui/Badge';
import { Input } from '@/components/ui/shadcn/input';
import { Select } from '@/components/ui/shadcn/select';
import { TooltipProvider } from '@/components/ui/shadcn/tooltip';
import { downloadQuotationPdf } from '@/lib/sales/downloadQuotationPdf';
import { isAwaitingFirstResult } from '@/lib/query/isAwaitingFirstResult';
import {
  useGetOpenLocalPurchaseOrdersQuery,
  type LocalPurchaseOrderDetail,
  type LocalPurchaseOrderStatusFilter,
} from '@/store/hooks';

type LpoSort = 'newest' | 'oldest' | 'number';

const STATUS_OPTIONS: Array<{ value: LocalPurchaseOrderStatusFilter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'unprocessed', label: 'Unprocessed' },
  { value: 'processed', label: 'Processed' },
];

const SORT_OPTIONS: Array<{ value: LpoSort; label: string }> = [
  { value: 'newest', label: 'Newest first' },
  { value: 'oldest', label: 'Oldest first' },
  { value: 'number', label: 'LPO number' },
];

function readStatus(value: string | null): LocalPurchaseOrderStatusFilter {
  return value === 'processed' || value === 'unprocessed' ? value : 'all';
}

function readSort(value: string | null): LpoSort {
  return value === 'oldest' || value === 'number' ? value : 'newest';
}

function sortOrders(rows: LocalPurchaseOrderDetail[], sort: LpoSort) {
  const list = [...rows];
  if (sort === 'number') {
    return list.sort((a, b) => a.lpoNumber.localeCompare(b.lpoNumber, undefined, { numeric: true }));
  }
  const direction = sort === 'oldest' ? 1 : -1;
  return list.sort((a, b) => {
    const byDate = a.orderDate.localeCompare(b.orderDate);
    if (byDate !== 0) return byDate * direction;
    return a.lpoNumber.localeCompare(b.lpoNumber, undefined, { numeric: true }) * direction;
  });
}

export default function LocalPurchaseOrdersPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [searchQuery, setSearchQuery] = useState(() => searchParams.get('search') ?? '');
  const deferredSearch = useDeferredValue(searchQuery);
  const [statusFilter, setStatusFilter] = useState<LocalPurchaseOrderStatusFilter>(() => readStatus(searchParams.get('status')));
  const [sort, setSort] = useState<LpoSort>(() => readSort(searchParams.get('sort')));
  const {
    data: ordersData,
    isLoading,
    isFetching,
    isUninitialized,
    isError,
    error,
  } = useGetOpenLocalPurchaseOrdersQuery({ search: deferredSearch, status: statusFilter });
  const orders = useMemo(() => sortOrders(ordersData ?? [], sort), [ordersData, sort]);
  const ordersAwaiting = isAwaitingFirstResult({
    data: ordersData,
    isLoading,
    isFetching,
    isUninitialized,
    isError,
  });
  const [printOrder, setPrintOrder] = useState<LocalPurchaseOrderDetail | null>(null);
  const [printing, setPrinting] = useState(false);
  const [viewOrderId, setViewOrderId] = useState<string | null>(null);
  const viewFromUrl = searchParams.get('view');

  useEffect(() => {
    if (viewFromUrl) setViewOrderId(viewFromUrl);
  }, [viewFromUrl]);

  const listHref = useCallback(() => {
    const params = new URLSearchParams();
    if (searchQuery.trim()) params.set('search', searchQuery.trim());
    if (statusFilter !== 'all') params.set('status', statusFilter);
    if (sort !== 'newest') params.set('sort', sort);
    const query = params.toString();
    return `/stock/local-purchase-orders${query ? `?${query}` : ''}`;
  }, [searchQuery, sort, statusFilter]);

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('view')) return;
    const href = listHref();
    if (`${window.location.pathname}${window.location.search}` === href) return;
    window.history.replaceState(null, '', href);
  }, [listHref]);

  const closeView = useCallback(() => {
    setViewOrderId(null);
    if (searchParams.get('view')) router.replace(listHref());
  }, [listHref, router, searchParams]);

  const emptyText = deferredSearch.trim()
    ? 'No local purchase orders match your search.'
    : statusFilter === 'processed'
      ? 'No processed local purchase orders.'
      : statusFilter === 'all'
        ? 'No local purchase orders yet.'
        : 'No unprocessed local purchase orders.';

  const download = async (id: string) => {
    const order = orders.find((row) => row.id === id);
    if (!order || printing) return;
    setPrintOrder(order);
    setPrinting(true);
    try {
      const root = await waitForLpoPrintRoot('lpo-print-root');
      await downloadQuotationPdf(root, lpoPdfName(order), LPO_PAGE_SELECTOR);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not download the PDF');
    } finally {
      setPrinting(false);
      setPrintOrder(null);
    }
  };

  return (
    <TooltipProvider delayDuration={300}>
      <div className="flex w-full min-w-0 flex-col gap-5">
        <header className="flex items-start justify-between gap-4 border-b border-border pb-4">
          <div>
            <h1 className="text-xl font-semibold tracking-tight">Local purchase orders</h1>
            <p className="mt-1 text-sm text-muted-foreground">Orders sent to suppliers. An LPO turns Processed once its goods receipt covers every line; a short delivery stays Unprocessed until the rest arrives.</p>
          </div>
          <Link href="/stock/local-purchase-orders/form" className="inline-flex h-8 items-center rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground">
            New LPO
          </Link>
        </header>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="min-w-0 flex-1 sm:max-w-md">
            <label htmlFor="lpo-search" className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Search LPOs
            </label>
            <Input
              id="lpo-search"
              className="mt-1.5"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="LPO number or supplier…"
            />
          </div>
          <div className="sm:w-44">
            <label htmlFor="lpo-status" className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Status
            </label>
            <Select
              id="lpo-status"
              className="mt-1.5"
              value={statusFilter}
              onChange={(event) => setStatusFilter(readStatus(event.target.value))}
            >
              {STATUS_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </div>
          <div className="sm:w-44">
            <label htmlFor="lpo-sort" className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Sort by
            </label>
            <Select
              id="lpo-sort"
              className="mt-1.5"
              value={sort}
              onChange={(event) => setSort(readSort(event.target.value))}
            >
              {SORT_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </div>
        </div>
        {ordersAwaiting ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
        {error ? <p className="text-sm text-destructive">{(error as { data?: { error?: string } }).data?.error ?? 'Could not load local purchase orders.'}</p> : null}
        {!ordersAwaiting && !error && orders.length === 0 ? <p className="text-sm text-muted-foreground">{emptyText}</p> : null}
        {orders.length > 0 ? (
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full min-w-[720px] text-sm">
              <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-3 py-2">LPO</th>
                  <th className="px-3 py-2">Date</th>
                  <th className="px-3 py-2">Supplier</th>
                  <th className="px-3 py-2 text-right">Items</th>
                  <th className="px-3 py-2 text-right">Total</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2" />
                </tr>
              </thead>
              <tbody>
                {orders.map((order) => (
                  <tr
                    key={order.id}
                    className="cursor-pointer border-t border-border hover:bg-muted/40"
                    onClick={() => setViewOrderId(order.id)}
                  >
                    <td className="px-3 py-2 font-medium">
                      {order.lpoNumber}
                      {order.partReceived ? <span className="ml-2 text-xs font-normal text-amber-700">Part received</span> : null}
                    </td>
                    <td className="px-3 py-2">{order.orderDate.slice(0, 10)}</td>
                    <td className="px-3 py-2">{order.supplierName}</td>
                    <td className="px-3 py-2 text-right">{order.lineCount}</td>
                    <td className="px-3 py-2 text-right">{order.total.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                    <td className="px-3 py-2">
                      {order.status === 'processed'
                        ? <Badge label="Processed" variant="green" />
                        : <Badge label="Unprocessed" variant="yellow" />}
                    </td>
                    <td
                      className="px-3 py-2"
                      onClick={(event) => event.stopPropagation()}
                      onDoubleClick={(event) => event.stopPropagation()}
                    >
                      <LpoRowActions order={order} onDownload={(id) => void download(id)} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
        <LpoViewModal orderId={viewOrderId} onClose={closeView} />
        <LpoPdfHost order={printOrder} rootId="lpo-print-root" />
      </div>
    </TooltipProvider>
  );
}
