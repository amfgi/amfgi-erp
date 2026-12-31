'use client';

import { useState } from 'react';
import { ArrowRightLeft, X } from 'lucide-react';
import toast from 'react-hot-toast';

import LpoOrderFields from '@/components/stock/LpoOrderFields';
import LpoSupplierPicker, { itemSupplierChoices } from '@/components/stock/LpoSupplierPicker';
import Modal from '@/components/ui/Modal';
import { Button } from '@/components/ui/shadcn/button';
import { Select } from '@/components/ui/shadcn/select';
import { useCompanyCurrency } from '@/lib/money/useCompanyCurrency';
import { groupBySupplier, groupSupplierOptions, orderLine, orderLineProblem, type OrderLine, type OrderPick } from '@/lib/stock/lpoOrderList';
import { formatDate } from '@/lib/utils/formatters';
import { useCreateLpoDraftsMutation, useGetLpoSupplierOptionsQuery, useGetMaterialOrderStatusQuery } from '@/store/hooks';

function count(value: number, noun: string) {
  return `${value} ${noun}${value === 1 ? '' : 's'}`;
}

/** The picked items under the supplier they are bought from. Each supplier becomes one draft LPO. */
export default function LpoDraftReviewModal({ picks, onChange, onRemove, onClose, onCreated }: {
  picks: OrderPick[];
  /** The picks that changed. */
  onChange: (picks: OrderPick[]) => void;
  onRemove: (materialId: string) => void;
  onClose: () => void;
  onCreated: () => void;
}) {
  const currency = useCompanyCurrency();
  const ids = picks.map((pick) => pick.material.id).sort();
  const { data: options, isError } = useGetLpoSupplierOptionsQuery(ids, { skip: ids.length === 0, refetchOnMountOrArgChange: true });
  const { data: orderStatus } = useGetMaterialOrderStatusQuery(undefined, { refetchOnMountOrArgChange: true });
  const [createDrafts, { isLoading: creating }] = useCreateLpoDraftsMutation();
  /** What a supplier is being chosen for: an item (its material id) or a whole group. */
  const [choosing, setChoosing] = useState<string | null>(null);
  /** An existing draft to add to, by supplier id. */
  const [target, setTarget] = useState<Record<string, string>>({});

  const loading = !options && !isError;
  const lines = picks.map((pick) => orderLine(pick, options?.[pick.material.id] ?? []));
  const { groups, missing } = groupBySupplier(lines);
  const drafts = orderStatus?.drafts ?? [];
  const draftFor = (supplierId: string) => drafts.find((draft) => draft.supplierId === supplierId && draft.id === target[supplierId]);
  const added = groups.filter((group) => draftFor(group.supplier.id)).length;
  const saveLabel = added === 0
    ? groups.length > 1 ? `Create ${groups.length} drafts` : 'Create draft'
    : added === groups.length ? 'Add to draft' : `Save ${groups.length} drafts`;
  const problem = lines.some((line) => orderLineProblem(line));

  const change = (materialId: string, next: Partial<OrderPick>) => {
    const pick = picks.find((row) => row.material.id === materialId);
    if (pick) onChange([{ ...pick, ...next }]);
  };

  /** Buys these items from another supplier. Their prices follow it. A group that ends up with the same supplier joins that one. */
  const chooseSupplier = (moved: OrderLine[], supplier: { id: string; name: string }) => {
    const ids = new Set(moved.map((line) => line.material.id));
    onChange(picks.filter((pick) => ids.has(pick.material.id)).map((pick) => ({ ...pick, supplier, price: undefined })));
    setChoosing(null);
    toast.success(`${moved.length === 1 ? moved[0].material.name : count(moved.length, 'item')} will be bought from ${supplier.name}`);
  };

  const picker = (key: string, chosen: OrderLine[]) => {
    if (choosing !== key) return null;
    const [first] = chosen;
    const earlier = chosen.length === 1
      ? itemSupplierChoices(options?.[first.material.id] ?? [], first.material.unit)
      : groupSupplierOptions(chosen, options ?? {}).map((option) => ({
          id: option.supplierId,
          name: option.supplierName,
          detail: `Supplied ${option.itemCount} of these ${chosen.length} items · last on ${formatDate(option.lastAt)}`,
        }));
    const what = chosen.length === 1 ? first.material.name : `all ${chosen.length} items`;
    return (
      <LpoSupplierPicker
        title={first.supplier ? `Choose another supplier for ${what}` : `Choose a supplier for ${what}`}
        hint={first.supplier ? `Now: ${first.supplier.name}. The price changes to the new supplier’s last price.` : undefined}
        earlier={earlier}
        currentId={first.supplier?.id}
        noteFor={(supplierId) => {
          const at = groups.findIndex((group) => group.supplier.id === supplierId);
          return at < 0 ? undefined : `Goes into LPO draft ${at + 1}, which is for this supplier`;
        }}
        onChoose={(supplier) => chooseSupplier(chosen, supplier)}
        onCancel={() => setChoosing(null)}
      />
    );
  };

  async function create() {
    try {
      const result = await createDrafts(groups.map((group) => ({
        supplierId: group.supplier.id,
        draftId: draftFor(group.supplier.id)?.id,
        items: group.lines.map((line) => ({
          materialId: line.material.id,
          quantityUomId: line.uomId || undefined,
          quantity: line.quantity.trim() ? Number(line.quantity) : undefined,
          unitPrice: line.price.trim() ? Number(line.price) : undefined,
        })),
      }))).unwrap();
      toast.success([
        result.created ? `${count(result.created, 'draft')} created` : '',
        result.updated ? `${count(result.updated, 'draft')} updated` : '',
      ].filter(Boolean).join(', '));
      onCreated();
    } catch (error) {
      toast.error((error as { data?: { error?: string } })?.data?.error ?? 'Could not create the drafts');
    }
  }

  /** `alone` when it is the only item of its group: then the group's supplier button is enough. */
  const item = (line: OrderLine, alone: boolean) => {
    const { material } = line;
    const lineProblem = orderLineProblem(line);
    const inDraft = drafts.some((draft) => draft.materialIds.includes(material.id));
    const onTarget = line.supplier ? draftFor(line.supplier.id)?.materialIds.includes(material.id) : false;
    const due = orderStatus?.onOrder[material.id];
    return (
      <li key={material.id} className="space-y-2 px-3 py-3">
        <div className="grid gap-x-4 gap-y-2 sm:grid-cols-[minmax(0,1fr)_18rem_auto] sm:items-end">
          <div className="min-w-0 pr-9 sm:self-center sm:pr-0">
            <p className="break-words text-sm font-medium text-foreground">{material.name}</p>
            <p className="text-xs text-muted-foreground">
              In stock {material.currentStock} {material.unit}, reorder level {material.reorderLevel ?? 'not set'}
            </p>
            {due || inDraft ? (
              <p className="text-xs text-amber-700 dark:text-amber-300">
                {[due ? `${due.quantity} ${material.unit} already on order` : '', onTarget ? 'Already on this draft: the quantity is added to it' : inDraft ? 'Already in a draft' : ''].filter(Boolean).join(' · ')}
              </p>
            ) : null}
            {alone || choosing === material.id ? null : (
              <button
                type="button"
                className="mt-1 inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-emerald-700 underline-offset-2 hover:underline dark:text-emerald-300"
                onClick={() => setChoosing(material.id)}
              >
                <ArrowRightLeft className="size-3.5" /> {line.supplier ? 'Move only this item to another supplier' : 'Choose a supplier for only this item'}
              </button>
            )}
          </div>
          <LpoOrderFields
            line={line}
            currency={currency}
            onQuantity={(quantity) => change(material.id, { quantity })}
            onPrice={(price) => change(material.id, { price })}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="absolute right-2 top-2 size-8 cursor-pointer text-muted-foreground sm:static"
            aria-label={`Remove ${material.name}`}
            title="Remove"
            onClick={() => onRemove(material.id)}
          >
            <X className="size-4" />
          </Button>
        </div>
        {lineProblem ? <p className="text-sm text-destructive">{lineProblem}</p> : null}
        {alone ? null : picker(material.id, [line])}
      </li>
    );
  };

  return (
    <Modal
      isOpen
      onClose={() => {
        if (!creating) onClose();
      }}
      title="Create LPO drafts"
      description="Each box is one LPO draft for one supplier. Check the supplier, quantity and price, then create."
      size="xl"
      actions={(
        <>
          {missing.length > 0 && !loading ? (
            <p className="text-sm text-amber-700 dark:text-amber-300 sm:mr-auto sm:self-center">Choose a supplier for {count(missing.length, 'item')} to continue.</p>
          ) : null}
          <Button type="button" variant="outline" disabled={creating} onClick={onClose}>Back</Button>
          <Button type="button" disabled={creating || loading || lines.length === 0 || missing.length > 0 || problem} onClick={() => void create()}>
            {creating ? 'Saving…' : saveLabel}
          </Button>
        </>
      )}
    >
      {loading ? (
        <p className="text-sm text-muted-foreground">Loading suppliers…</p>
      ) : (
        <div className="space-y-4">
          {isError ? <p className="text-sm text-destructive">Could not load the earlier suppliers. Choose the suppliers yourself or try again.</p> : null}
          {missing.length > 0 ? (
            <section className="rounded-lg border border-amber-300 dark:border-amber-500/40">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-300 bg-amber-50 px-3 py-2 dark:border-amber-500/40 dark:bg-amber-500/10">
                <div>
                  <p className="text-xs font-medium text-amber-800 dark:text-amber-200">{count(missing.length, 'item')}</p>
                  <h3 className="text-base font-semibold text-amber-800 dark:text-amber-200">No supplier yet</h3>
                </div>
                {choosing === 'missing' ? null : (
                  <Button type="button" size="sm" className="cursor-pointer" onClick={() => setChoosing('missing')}>
                    {missing.length === 1 ? 'Choose supplier' : 'Choose one supplier for all'}
                  </Button>
                )}
              </div>
              {choosing === 'missing' ? <div className="p-3">{picker('missing', missing)}</div> : null}
              <ul className="divide-y divide-border [&>li]:relative">{missing.map((line) => item(line, missing.length === 1))}</ul>
            </section>
          ) : null}
          {groups.map((group, index) => {
            const groupKey = `group-${group.supplier.id}`;
            const open = drafts.filter((draft) => draft.supplierId === group.supplier.id);
            return (
              <section key={group.supplier.id} className="rounded-lg border border-border">
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border bg-muted/40 px-3 py-2">
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-muted-foreground">LPO draft {index + 1} · {count(group.lines.length, 'item')}</p>
                    <h3 className="break-words text-base font-semibold text-foreground">{group.supplier.name}</h3>
                  </div>
                  <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
                    {open.length > 0 ? (
                      <Select
                        className="h-8 w-full sm:w-72"
                        aria-label={`Draft for ${group.supplier.name}`}
                        value={draftFor(group.supplier.id)?.id ?? ''}
                        onChange={(event) => setTarget((current) => ({ ...current, [group.supplier.id]: event.target.value }))}
                      >
                        <option value="">New draft</option>
                        {open.map((draft) => (
                          <option key={draft.id} value={draft.id}>
                            Add to draft of {formatDate(draft.createdAt)} ({count(draft.materialIds.length, 'item')})
                          </option>
                        ))}
                      </Select>
                    ) : null}
                    {choosing === groupKey ? null : (
                      <Button type="button" variant="outline" size="sm" className="cursor-pointer" onClick={() => setChoosing(groupKey)}>Change supplier</Button>
                    )}
                  </div>
                </div>
                {choosing === groupKey ? <div className="border-b border-border p-3">{picker(groupKey, group.lines)}</div> : null}
                <ul className="divide-y divide-border [&>li]:relative">{group.lines.map((line) => item(line, group.lines.length === 1))}</ul>
              </section>
            );
          })}
          {lines.length === 0 ? <p className="text-sm text-muted-foreground">Nothing is selected.</p> : null}
        </div>
      )}
    </Modal>
  );
}
