'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import toast from 'react-hot-toast';

import LpoPdfHost, { waitForLpoPrintRoot } from '@/components/stock/LpoPdfHost';
import LpoRowActions from '@/components/stock/LpoRowActions';
import LpoViewModal from '@/components/stock/LpoViewModal';
import { TooltipProvider } from '@/components/ui/shadcn/tooltip';
import { downloadQuotationPdf } from '@/lib/sales/downloadQuotationPdf';
import { isAwaitingFirstResult } from '@/lib/query/isAwaitingFirstResult';
import {
  useGetOpenLocalPurchaseOrdersQuery,
  type LocalPurchaseOrderDetail,
} from '@/store/hooks';

export default function LocalPurchaseOrdersPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const {
    data: ordersData,
    isLoading,
    isFetching,
    isUninitialized,
    isError,
    error,
  } = useGetOpenLocalPurchaseOrdersQuery();
  const orders = ordersData ?? [];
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

  const closeView = useCallback(() => {
    setViewOrderId(null);
    if (searchParams.get('view')) router.replace('/stock/local-purchase-orders');
  }, [router, searchParams]);

  const download = async (id: string) => {
    const order = orders.find((row) => row.id === id);
    if (!order || printing) return;
    setPrintOrder(order);
    setPrinting(true);
    try {
      const root = await waitForLpoPrintRoot('lpo-print-root');
      await downloadQuotationPdf(root, order.lpoNumber, '.lpo-page');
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
            <p className="mt-1 text-sm text-muted-foreground">Orders sent to suppliers. A short delivery stays here until the rest arrives.</p>
          </div>
          <Link href="/stock/local-purchase-orders/form" className="inline-flex h-8 items-center rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground">
            New LPO
          </Link>
        </header>
        {ordersAwaiting ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
        {error ? <p className="text-sm text-destructive">{(error as { data?: { error?: string } }).data?.error ?? 'Could not load local purchase orders.'}</p> : null}
        {!ordersAwaiting && !error && orders.length === 0 ? <p className="text-sm text-muted-foreground">No open local purchase orders.</p> : null}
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
