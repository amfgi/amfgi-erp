'use client';

import { useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';

import Modal from '@/components/ui/Modal';
import { Button } from '@/components/ui/shadcn/button';
import { readApiJson } from '@/lib/utils/readApiResponse';
import { useDeleteSupplierMutation } from '@/store/hooks';

export type SupplierDeleteCheck = {
  source: string;
  canDelete: boolean;
  canHardDelete: boolean;
  canDeactivate: boolean;
  deleteBlockedReason?: string;
  linkedBatchesCount: number;
  message?: string;
};

type Props = {
  supplier: { id: string; name: string } | null;
  open: boolean;
  onClose: () => void;
  onFinished: (result: { permanent?: boolean; message?: string }) => void;
};

export default function SupplierDeleteModal({ supplier, open, onClose, onFinished }: Props) {
  const [check, setCheck] = useState<SupplierDeleteCheck | null>(null);
  const [loading, setLoading] = useState(false);
  const [deleteSupplier, { isLoading: isDeleting }] = useDeleteSupplierMutation();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open || !supplier) return;
    let cancelled = false;
    setLoading(true);
    setCheck(null);
    const supplierId = supplier.id;
    void (async () => {
      try {
        const response = await fetch(`/api/suppliers/${supplierId}/check-delete`, { cache: 'no-store' });
        const json = await readApiJson<SupplierDeleteCheck>(response);
        if (!response.ok || !json?.success || !json.data) {
          throw new Error(json?.error || 'Could not check delete rules');
        }
        if (!cancelled) setCheck(json.data);
      } catch (error) {
        if (!cancelled) {
          toast.error(error instanceof Error ? error.message : 'Could not check delete rules');
          onCloseRef.current();
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, supplier?.id]);

  const confirm = async () => {
    if (!supplier) return;
    try {
      const result = await deleteSupplier(supplier.id).unwrap();
      toast.success(result.message ?? (result.permanent ? 'Supplier deleted' : 'Supplier deactivated'));
      onFinished(result);
    } catch (error) {
      const message =
        typeof error === 'object' && error && 'data' in error && typeof (error as { data?: { error?: unknown } }).data?.error === 'string'
          ? (error as { data: { error: string } }).data.error
          : 'Failed to delete supplier';
      toast.error(message);
    }
  };

  return (
    <Modal isOpen={open} onClose={onClose} title="Delete supplier">
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">
          {supplier ? (
            <>
              You are about to remove <span className="font-semibold text-foreground">{supplier.name}</span>.
            </>
          ) : (
            'You are about to remove this supplier.'
          )}
        </p>
        <div className="rounded-lg border border-border bg-muted/30 p-4">
          <p className="text-sm text-muted-foreground">{loading ? 'Checking delete rules…' : check?.message || 'Checking delete rules…'}</p>
        </div>
        <div className="flex gap-3 pt-2">
          <Button type="button" variant="outline" className="flex-1" disabled={isDeleting} onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="destructive"
            className="flex-1"
            disabled={loading || check?.canDelete === false || isDeleting}
            onClick={() => void confirm()}
          >
            {isDeleting ? 'Please wait…' : check?.canDeactivate ? 'Deactivate' : 'Delete'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
