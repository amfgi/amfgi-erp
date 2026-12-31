'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Download, PackagePlus, Pencil, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';

import LpoPdfHost, { LPO_PAGE_SELECTOR, lpoPdfName, waitForLpoPrintRoot } from '@/components/stock/LpoPdfHost';
import { LpoDeleteConfirm } from '@/components/stock/LpoRowActions';
import Modal from '@/components/ui/Modal';
import { Button } from '@/components/ui/shadcn/button';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/shadcn/tooltip';
import { ListTable } from '@/components/ui/ListTable';
import { useVatRate } from '@/lib/accounting/useVatRate';
import { rateText } from '@/lib/money/documentCurrency';
import { lpoForeignTotal } from '@/lib/stock/lpoDocument';
import { downloadQuotationPdf } from '@/lib/sales/downloadQuotationPdf';
import {
  useDeleteLocalPurchaseOrderMutation,
  useGetLocalPurchaseOrderQuery,
} from '@/store/hooks';

function money(value: number) {
  return value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function qty(value: number) {
  return value.toLocaleString(undefined, { maximumFractionDigits: 3 });
}

function IconButton({
  label,
  onClick,
  children,
  disabled,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
  disabled?: boolean;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="cursor-pointer"
          aria-label={label}
          disabled={disabled}
          onClick={onClick}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="space-y-1">
      <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="text-sm text-foreground">{value}</p>
    </div>
  );
}

export default function LpoViewModal({
  orderId,
  onClose,
}: {
  orderId: string | null;
  onClose: () => void;
}) {
  const router = useRouter();
  const { data: order, isLoading, error } = useGetLocalPurchaseOrderQuery(
    { id: orderId ?? '' },
    { skip: !orderId },
  );
  const [remove, removeState] = useDeleteLocalPurchaseOrderMutation();
  const [printing, setPrinting] = useState(false);
  const { hundredths } = useVatRate();
  const foreignTotal = lpoForeignTotal(order?.document, hundredths);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const deleteOrder = () => {
    if (!order) return;
    void remove(order.id)
      .unwrap()
      .then(() => {
        setConfirmDelete(false);
        toast.success('Local purchase order deleted');
        onClose();
      })
      .catch((deleteError: { data?: { error?: string } }) => {
        toast.error(deleteError?.data?.error ?? 'Could not delete');
      });
  };

  const download = async () => {
    if (!order || printing) return;
    setPrinting(true);
    try {
      const root = await waitForLpoPrintRoot('lpo-view-print-root');
      await downloadQuotationPdf(root, lpoPdfName(order), LPO_PAGE_SELECTOR);
    } catch (downloadError) {
      toast.error(downloadError instanceof Error ? downloadError.message : 'Could not download the PDF');
    } finally {
      setPrinting(false);
    }
  };

  const status = !order ? '' : order.isDraft ? 'Draft' : order.filled ? 'Processed' : order.partReceived ? 'Part received' : 'Unprocessed';

  return (
    <>
      <Modal
        isOpen={Boolean(orderId)}
        onClose={onClose}
        title={order?.isDraft ? 'Draft LPO' : order?.lpoNumber ?? 'Local purchase order'}
        description={order ? `${order.supplierName} · ${order.orderDate.slice(0, 10)}` : undefined}
        size="2xl"
        actionsClassName="flex flex-wrap items-center justify-end gap-1"
        actions={
          <TooltipProvider delayDuration={300}>
            {order?.editable ? (
              <IconButton label="Edit" onClick={() => router.push(`/stock/local-purchase-orders/form?edit=${order.id}`)}>
                <Pencil className="size-4" />
              </IconButton>
            ) : null}
            {order && !order.hasReceipt ? (
              <IconButton
                label="Delete"
                disabled={removeState.isLoading}
                onClick={() => setConfirmDelete(true)}
              >
                <Trash2 className="size-4" />
              </IconButton>
            ) : null}
            {order && !order.isDraft && !order.filled ? (
              <IconButton label="Goods receipt" onClick={() => router.push(`/stock/goods-receipt/receive?lpo=${order.id}`)}>
                <PackagePlus className="size-4" />
              </IconButton>
            ) : null}
            {order && !order.isDraft ? (
              <IconButton label="Download PDF" disabled={printing} onClick={() => void download()}>
                <Download className="size-4" />
              </IconButton>
            ) : null}
          </TooltipProvider>
        }
      >
        {isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
        {!isLoading && !order ? (
          <p className="text-sm text-destructive">
            {(error as { data?: { error?: string } } | undefined)?.data?.error ?? 'Local purchase order not found.'}
          </p>
        ) : null}
        {order ? (
          <div className="space-y-4">
            <div className="grid gap-4 rounded-lg border border-border bg-muted/30 p-4 sm:grid-cols-2 lg:grid-cols-4">
              <Field label="Supplier" value={order.supplierName} />
              <Field label="Order date" value={order.orderDate.slice(0, 10)} />
              <Field label="Expected" value={order.expectedDate?.slice(0, 10) || 'Not set'} />
              <Field label="Status" value={status} />
            </div>
            <ListTable className="rounded-lg border border-border">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2">Material</th>
                    <th className="px-3 py-2">UOM</th>
                    <th className="px-3 py-2">Warehouse</th>
                    <th className="px-3 py-2 text-right">Ordered</th>
                    <th className="px-3 py-2 text-right">Received</th>
                    <th className="px-3 py-2 text-right">Open</th>
                    <th className="px-3 py-2 text-right">Unit cost</th>
                    <th className="px-3 py-2 text-right">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {order.lines.map((line) => (
                    <tr key={line.id} className="border-t border-border">
                      <td className="px-3 py-2">{line.materialName}</td>
                      <td className="px-3 py-2">{line.unit}</td>
                      <td className="px-3 py-2">{line.warehouseName}</td>
                      <td className="px-3 py-2 text-right">{qty(line.orderedQty)}</td>
                      <td className="px-3 py-2 text-right">{qty(line.receivedQty)}</td>
                      <td className="px-3 py-2 text-right">{qty(line.openQty)}</td>
                      <td className="px-3 py-2 text-right">{money(line.unitCost)}</td>
                      <td className="px-3 py-2 text-right">{money(line.lineTotal ?? line.quantity * line.unitCost)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ListTable>
            <div className="ml-auto w-full max-w-xs space-y-1 text-sm">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Subtotal</span>
                <span>{money(order.subtotal)}</span>
              </div>
              {order.includeTax ? (
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Tax</span>
                  <span>{money(order.taxAmount ?? 0)}</span>
                </div>
              ) : null}
              <div className="flex justify-between border-t border-border pt-1 font-semibold">
                <span>Total</span>
                <span>{money(order.total)}</span>
              </div>
              {foreignTotal && order.document?.currency ? (
                <div className="flex justify-between text-muted-foreground">
                  <span>{rateText(order.document.currency)}</span>
                  <span>{foreignTotal}</span>
                </div>
              ) : null}
            </div>
            {order.notes ? <p className="whitespace-pre-line text-sm text-foreground">{order.notes}</p> : null}
          </div>
        ) : null}
      </Modal>
      <LpoDeleteConfirm
        open={confirmDelete && Boolean(order)}
        lpoNumber={order?.lpoNumber ?? ''}
        busy={removeState.isLoading}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={deleteOrder}
      />
      <LpoPdfHost order={order && printing ? order : null} rootId="lpo-view-print-root" />
    </>
  );
}
