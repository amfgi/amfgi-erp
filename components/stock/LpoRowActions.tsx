'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Download, PackagePlus, Pencil, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';

import Modal from '@/components/ui/Modal';
import { Button } from '@/components/ui/shadcn/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/shadcn/tooltip';
import { useDeleteLocalPurchaseOrderMutation, type LocalPurchaseOrderDetail } from '@/store/hooks';

export function IconButton({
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
          onClick={(event) => {
            event.stopPropagation();
            onClick();
          }}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

export default function LpoRowActions({
  order,
  onDownload,
}: {
  order: Pick<LocalPurchaseOrderDetail, 'id' | 'editable' | 'filled' | 'lpoNumber'>;
  onDownload: (id: string) => void;
}) {
  const router = useRouter();
  const [remove, removeState] = useDeleteLocalPurchaseOrderMutation();
  const [confirmDelete, setConfirmDelete] = useState(false);

  const deleteOrder = () => {
    void remove(order.id)
      .unwrap()
      .then(() => {
        setConfirmDelete(false);
        toast.success('Local purchase order deleted');
      })
      .catch((error: { data?: { error?: string } }) => toast.error(error?.data?.error ?? 'Could not delete'));
  };

  return (
    <div className="flex justify-end">
      {order.editable ? (
        <IconButton label="Edit" onClick={() => router.push(`/stock/local-purchase-orders/form?edit=${order.id}`)}>
          <Pencil className="size-4" />
        </IconButton>
      ) : null}
      {order.editable ? (
        <IconButton
          label="Delete"
          disabled={removeState.isLoading}
          onClick={() => setConfirmDelete(true)}
        >
          <Trash2 className="size-4" />
        </IconButton>
      ) : null}
      {!order.filled ? (
        <IconButton
          label="Goods receipt"
          onClick={() => router.push(`/stock/goods-receipt/receive?lpo=${order.id}`)}
        >
          <PackagePlus className="size-4" />
        </IconButton>
      ) : null}
      <IconButton label="Download PDF" onClick={() => onDownload(order.id)}>
        <Download className="size-4" />
      </IconButton>
      <LpoDeleteConfirm
        open={confirmDelete}
        lpoNumber={order.lpoNumber}
        busy={removeState.isLoading}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={deleteOrder}
      />
    </div>
  );
}

/** Asks before an LPO is deleted, in the app's own dialog instead of the browser's. */
export function LpoDeleteConfirm({
  open,
  lpoNumber,
  busy,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  lpoNumber: string;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Modal
      isOpen={open}
      onClose={() => {
        if (!busy) onCancel();
      }}
      title="Delete this local purchase order?"
      size="sm"
      actions={(
        <>
          <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>Cancel</Button>
          <Button type="button" variant="destructive" disabled={busy} onClick={onConfirm}>{busy ? 'Deleting…' : 'Delete'}</Button>
        </>
      )}
    >
      <p className="text-sm text-foreground">{lpoNumber} will be removed. This cannot be undone.</p>
    </Modal>
  );
}
