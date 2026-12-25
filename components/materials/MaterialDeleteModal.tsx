'use client';

import { useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';

import Modal from '@/components/ui/Modal';
import { Button } from '@/components/ui/shadcn/button';
import { readApiJson } from '@/lib/utils/readApiResponse';
import { extractApiErrorMessage } from '@/lib/materials/materialProfile';
import { useDeactivateMaterialMutation, useDeleteMaterialMutation } from '@/store/hooks';

type DeleteCheck = { canDelete: boolean; linkedTransactionsCount: number };

type Props = {
  material: { id: string; name: string; isActive: boolean } | null;
  open: boolean;
  onClose: () => void;
  onFinished: (result: { permanent: boolean }) => void;
};

export default function MaterialDeleteModal({ material, open, onClose, onFinished }: Props) {
  const [check, setCheck] = useState<DeleteCheck | null>(null);
  const [deleteMaterial, { isLoading: isDeleting }] = useDeleteMaterialMutation();
  const [deactivateMaterial, { isLoading: isDeactivating }] = useDeactivateMaterialMutation();
  const onCloseRef = useRef(onClose);
  const materialId = material?.id;

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open || !materialId) return;
    let cancelled = false;
    void (async () => {
      setCheck(null);
      try {
        const response = await fetch(`/api/materials/${materialId}/check-delete`, { cache: 'no-store' });
        const json = await readApiJson<DeleteCheck>(response);
        if (!response.ok || !json?.success || !json.data) throw new Error(json?.error || 'Could not check delete rules');
        if (!cancelled) setCheck(json.data);
      } catch (error) {
        if (cancelled) return;
        toast.error(error instanceof Error ? error.message : 'Could not check delete rules');
        onCloseRef.current();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, materialId]);

  if (!material) return null;

  const busy = isDeleting || isDeactivating;
  const permanent = check?.canDelete === true;
  const alreadyInactive = check != null && !permanent && !material.isActive;

  const confirm = async () => {
    try {
      if (permanent) await deleteMaterial(material.id).unwrap();
      else await deactivateMaterial(material.id).unwrap();
      toast.success(permanent ? 'Material deleted' : 'Material deactivated');
      onFinished({ permanent });
    } catch (error) {
      toast.error(extractApiErrorMessage(error, 'Failed to delete material'));
    }
  };

  return (
    <Modal
      isOpen={open}
      onClose={onClose}
      title={permanent || !check ? 'Delete material' : 'Deactivate material'}
      size="sm"
      actions={
        <>
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" variant="destructive" disabled={!check || alreadyInactive || busy} onClick={() => void confirm()}>
            {busy ? 'Please wait…' : permanent || !check ? 'Delete' : 'Deactivate'}
          </Button>
        </>
      }
    >
      <p className="text-sm font-medium text-foreground">{material.name}</p>
      <p className="mt-2 text-sm text-muted-foreground">
        {!check
          ? 'Checking stock history…'
          : permanent
            ? 'It has no stock transactions, so it is removed for good.'
            : alreadyInactive
              ? 'It has stock history, so it cannot be deleted. It is already inactive.'
              : `It has ${check.linkedTransactionsCount} stock transaction${check.linkedTransactionsCount === 1 ? '' : 's'}, so it cannot be deleted. Deactivating hides it from lists and keeps the history.`}
      </p>
    </Modal>
  );
}
