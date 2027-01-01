'use client';

import { useState } from 'react';

import Modal from '@/components/ui/Modal';
import { Button } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import { useGetNextLocalPurchaseOrderNumberQuery } from '@/store/hooks';

/** Asks for the LPO number, with the next free one filled in, and saves the draft as a final LPO. */
export default function LpoSubmitDialog({ busy, error, onCancel, onSubmit }: {
  busy: boolean;
  error: string;
  onCancel: () => void;
  onSubmit: (lpoNumber: string) => void;
}) {
  const { data, isFetching } = useGetNextLocalPurchaseOrderNumberQuery(undefined, { refetchOnMountOrArgChange: true });
  const [typed, setTyped] = useState<string | null>(null);
  const lpoNumber = typed ?? (isFetching ? '' : data?.lpoNumber ?? '');

  return (
    <Modal
      isOpen
      onClose={() => {
        if (!busy) onCancel();
      }}
      title="Save this LPO?"
      size="sm"
      actions={(
        <>
          <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>Cancel</Button>
          <Button type="submit" form="lpo-submit" disabled={busy || !lpoNumber.trim()}>{busy ? 'Saving…' : 'Save'}</Button>
        </>
      )}
    >
      <form
        id="lpo-submit"
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy && lpoNumber.trim()) onSubmit(lpoNumber.trim());
        }}
      >
        <label className="block text-xs font-medium uppercase tracking-wide text-muted-foreground">
          LPO number
          <Input className="mt-1.5" autoFocus value={lpoNumber} onChange={(event) => setTyped(event.target.value)} />
        </label>
        <p className="text-sm text-muted-foreground">After this it is a final LPO, and goods can be received on it. It can still be edited until all goods are received.</p>
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
      </form>
    </Modal>
  );
}
