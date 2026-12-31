'use client';

import { useState } from 'react';

import LpoOrderFields from '@/components/stock/LpoOrderFields';
import LpoSupplierPicker, { itemSupplierChoices } from '@/components/stock/LpoSupplierPicker';
import Modal from '@/components/ui/Modal';
import { Button } from '@/components/ui/shadcn/button';
import { useCompanyCurrency } from '@/lib/money/useCompanyCurrency';
import { orderLine, orderLineProblem, type OrderPick } from '@/lib/stock/lpoOrderList';
import { useGetLpoSupplierOptionsQuery } from '@/store/hooks';

/** Supplier, quantity and price for one low stock item, before it joins the list to order. */
export default function AddToLpoModal({ pick: initial, listed, onClose, onAdd }: {
  pick: OrderPick;
  /** It is on the list already, so this changes it. */
  listed: boolean;
  onClose: () => void;
  onAdd: (pick: OrderPick) => void;
}) {
  const currency = useCompanyCurrency();
  const [pick, setPick] = useState(initial);
  const { material } = pick;
  const { data, isError } = useGetLpoSupplierOptionsQuery([material.id], { refetchOnMountOrArgChange: true });
  const options = data?.[material.id] ?? [];
  const line = orderLine(pick, options);
  const problem = orderLineProblem(line);
  const [choosing, setChoosing] = useState(false);

  return (
    <Modal
      isOpen
      onClose={onClose}
      title="Add to LPO"
      description={`${material.name} · in stock ${material.currentStock} ${material.unit}, reorder level ${material.reorderLevel ?? 'not set'}`}
      size="lg"
      actions={(
        <>
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button
            type="button"
            disabled={(!data && !isError) || !line.supplier || Boolean(problem)}
            onClick={() => onAdd({ ...pick, supplier: line.supplier ?? undefined })}
          >
            {listed ? 'Update list' : 'Add to list'}
          </Button>
        </>
      )}
    >
      {!data && !isError ? (
        <p className="text-sm text-muted-foreground">Loading suppliers…</p>
      ) : (
        <div className="space-y-4">
          {isError ? <p className="text-sm text-destructive">Could not load the earlier suppliers.</p> : null}
          {line.supplier ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2.5">
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground">Buy from</p>
                <p className="break-words text-sm font-semibold text-foreground">{line.supplier.name}</p>
              </div>
              {choosing ? null : (
                <Button type="button" variant="outline" size="sm" className="cursor-pointer" onClick={() => setChoosing(true)}>Change supplier</Button>
              )}
            </div>
          ) : null}
          {choosing || !line.supplier ? (
            <LpoSupplierPicker
              title={line.supplier ? 'Choose another supplier' : 'Choose a supplier'}
              hint={line.supplier ? 'The price changes to that supplier’s last price.' : undefined}
              earlier={itemSupplierChoices(options, material.unit)}
              currentId={line.supplier?.id}
              onChoose={(supplier) => {
                setPick((current) => ({ ...current, supplier, price: undefined }));
                setChoosing(false);
              }}
              onCancel={line.supplier ? () => setChoosing(false) : undefined}
            />
          ) : null}
          <LpoOrderFields
            line={line}
            currency={currency}
            onQuantity={(quantity) => setPick((current) => ({ ...current, quantity }))}
            onPrice={(price) => setPick((current) => ({ ...current, price }))}
          />
          {problem ? <p className="text-sm text-destructive">{problem}</p> : null}
        </div>
      )}
    </Modal>
  );
}
