'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { useSession } from 'next-auth/react';
import { Download, Printer, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';

import { LPO_PAGE_SELECTOR, waitForLpoPrintRoot } from '@/components/stock/LpoPdfHost';
import { formatTransferQuantity, WarehouseTransferPdfHost } from '@/components/stock/WarehouseTransferSheet';
import Modal from '@/components/ui/Modal';
import { Alert, AlertDescription } from '@/components/ui/shadcn/alert';
import { Button, buttonVariants } from '@/components/ui/shadcn/button';
import { canTransferWarehouse } from '@/lib/permissions/stockModuleAccess';
import { openWarehouseTransferPrint } from '@/lib/print/openWarehouseTransferPrint';
import { quotationPdfBlob } from '@/lib/sales/downloadQuotationPdf';
import { cn } from '@/lib/utils';
import { formatDate, formatDateTime } from '@/lib/utils/formatters';
import { useDeleteWarehouseTransferMutation, useGetWarehouseTransferQuery } from '@/store/hooks';

const PDF_ROOT_ID = 'warehouse-transfer-pdf-root';

function errorText(error: unknown, fallback: string) {
  const message = (error as { data?: { error?: unknown } } | undefined)?.data?.error;
  return typeof message === 'string' ? message : fallback;
}

function saveFile(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 space-y-1">
      <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="text-sm text-foreground wrap-break-word">{value}</p>
    </div>
  );
}

export default function WarehouseTransferPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { data: session } = useSession();
  const canDelete = canTransferWarehouse(
    (session?.user?.permissions ?? []) as string[],
    session?.user?.isSuperAdmin ?? false,
  );

  const { data: transfer, isLoading, error } = useGetWarehouseTransferQuery(id, { refetchOnMountOrArgChange: 30 });
  const [deleteTransfer, { isLoading: deleting }] = useDeleteWarehouseTransferMutation();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [makingPdf, setMakingPdf] = useState(false);

  const downloadPdf = async () => {
    if (!transfer || makingPdf) return;
    setMakingPdf(true);
    try {
      const root = await waitForLpoPrintRoot(PDF_ROOT_ID);
      saveFile(await quotationPdfBlob(root, LPO_PAGE_SELECTOR), `${transfer.transferNumber}.pdf`);
    } catch (pdfError) {
      toast.error(pdfError instanceof Error ? pdfError.message : 'Could not download the PDF');
    } finally {
      setMakingPdf(false);
    }
  };

  const confirmAndDelete = async () => {
    if (!transfer) return;
    try {
      await deleteTransfer(transfer.id).unwrap();
      toast.success(`${transfer.transferNumber} deleted. The stock is back at ${transfer.sourceWarehouseName}.`);
      router.push('/stock/warehouse-transfers');
    } catch (deleteError) {
      setConfirmDelete(false);
      toast.error(errorText(deleteError, 'Could not delete the transfer'), { duration: 8000 });
    }
  };

  if (isLoading) return <p className="text-sm text-muted-foreground">Loading transfer…</p>;
  if (!transfer) {
    return (
      <div className="flex w-full min-w-0 flex-col gap-5">
        <Alert variant="destructive">
          <AlertDescription>{errorText(error, 'Warehouse transfer not found.')}</AlertDescription>
        </Alert>
        <Link
          href="/stock/warehouse-transfers"
          className={cn(buttonVariants({ variant: 'secondary', size: 'sm' }), 'w-fit')}
        >
          Back to transfers
        </Link>
      </div>
    );
  }

  const hasOtherUnit = transfer.lines.some((line) => line.unit !== line.baseUnit);

  return (
    <div className="flex w-full min-w-0 flex-col gap-5">
      <header className="flex w-full min-w-0 flex-col gap-4 border-b border-border pb-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          <Link
            href="/stock/warehouse-transfers"
            className="text-xs font-medium uppercase tracking-wide text-muted-foreground hover:text-foreground"
          >
            ← Warehouse transfers
          </Link>
          <h1 className="text-xl font-semibold tracking-tight text-foreground">{transfer.transferNumber}</h1>
          <p className="text-sm text-muted-foreground">
            {transfer.sourceWarehouseName} → {transfer.destinationWarehouseName}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            onClick={() => openWarehouseTransferPrint(transfer.id, { onError: (message) => toast.error(message) })}
          >
            <Printer className="size-4" />
            Print
          </Button>
          <Button type="button" size="sm" variant="outline" disabled={makingPdf} onClick={() => void downloadPdf()}>
            <Download className="size-4" />
            {makingPdf ? 'Preparing…' : 'Download PDF'}
          </Button>
          {canDelete ? (
            <Button type="button" size="sm" variant="destructive" disabled={deleting} onClick={() => setConfirmDelete(true)}>
              <Trash2 className="size-4" />
              Delete
            </Button>
          ) : null}
        </div>
      </header>

      <div className="grid gap-4 rounded-lg border border-border bg-muted/30 p-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="From warehouse" value={transfer.sourceWarehouseName} />
        <Field label="To warehouse" value={transfer.destinationWarehouseName} />
        <Field label="Date" value={formatDate(transfer.date)} />
        <Field
          label="Done by"
          value={`${transfer.createdByName ?? 'Unknown'} · ${formatDateTime(transfer.createdAt)}`}
        />
      </div>

      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full min-w-[520px] text-sm">
          <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              <th className="w-12 px-3 py-2">#</th>
              <th className="px-3 py-2">Material</th>
              <th className="px-3 py-2 text-right">Quantity</th>
              <th className="px-3 py-2">Unit</th>
              {hasOtherUnit ? <th className="px-3 py-2 text-right">In base unit</th> : null}
            </tr>
          </thead>
          <tbody>
            {transfer.lines.map((line, index) => (
              <tr key={line.id} className="border-t border-border">
                <td className="px-3 py-2 text-muted-foreground">{index + 1}</td>
                <td className="px-3 py-2">{line.materialName}</td>
                <td className="px-3 py-2 text-right tabular-nums">{formatTransferQuantity(line.quantity)}</td>
                <td className="px-3 py-2">{line.unit}</td>
                {hasOtherUnit ? (
                  <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">
                    {formatTransferQuantity(line.baseQuantity)} {line.baseUnit}
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {transfer.notes ? (
        <div className="space-y-1">
          <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Notes</p>
          <p className="whitespace-pre-line text-sm text-foreground">{transfer.notes}</p>
        </div>
      ) : null}

      <Modal
        isOpen={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title={`Delete ${transfer.transferNumber}?`}
        size="sm"
        actions={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setConfirmDelete(false)}>
              Cancel
            </Button>
            <Button type="button" variant="destructive" size="sm" disabled={deleting} onClick={() => void confirmAndDelete()}>
              {deleting ? 'Deleting…' : 'Delete transfer'}
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted-foreground">
          All {transfer.lines.length} material(s) go back from {transfer.destinationWarehouseName} to{' '}
          {transfer.sourceWarehouseName}. The number {transfer.transferNumber} is not used again.
        </p>
      </Modal>
      <WarehouseTransferPdfHost transfer={makingPdf ? transfer : null} rootId={PDF_ROOT_ID} />
    </div>
  );
}
