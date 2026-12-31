'use client';

import { useState } from 'react';
import { Download, Eye, PackagePlus, Pencil, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';

import Modal from '@/components/ui/Modal';
import { RowActions } from '@/components/ui/RowActions';
import { Button } from '@/components/ui/shadcn/button';
import { useDeleteLocalPurchaseOrderMutation, type LocalPurchaseOrderDetail } from '@/store/hooks';

export default function LpoRowActions({
  order,
  onView,
  onDownload,
}: {
  order: Pick<LocalPurchaseOrderDetail, 'id' | 'editable' | 'hasReceipt' | 'filled' | 'lpoNumber' | 'isDraft'>;
  onView: () => void;
  onDownload: (id: string) => void;
}) {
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
    <>
      <RowActions
        actions={[
          !order.isDraft && { label: 'View', icon: Eye, onClick: onView },
          order.editable && {
            label: 'Edit',
            icon: Pencil,
            pinned: true,
            href: `/stock/local-purchase-orders/form?edit=${order.id}`,
          },
          !order.isDraft && !order.filled && {
            label: 'Goods receipt',
            icon: PackagePlus,
            href: `/stock/goods-receipt/receive?lpo=${order.id}`,
          },
          !order.isDraft && { label: 'Download PDF', icon: Download, onClick: () => onDownload(order.id) },
          !order.hasReceipt && {
            label: 'Delete',
            icon: Trash2,
            tone: 'danger',
            disabled: removeState.isLoading,
            onClick: () => setConfirmDelete(true),
          },
        ]}
      />
      <LpoDeleteConfirm
        open={confirmDelete}
        lpoNumber={order.lpoNumber}
        busy={removeState.isLoading}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={deleteOrder}
      />
    </>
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
      <p className="text-sm text-foreground">{lpoNumber || 'This draft'} will be removed. This cannot be undone.</p>
    </Modal>
  );
}
