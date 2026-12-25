'use client';

import { useState } from 'react';
import toast from 'react-hot-toast';

import Modal from '@/components/ui/Modal';
import SearchSelect from '@/components/ui/SearchSelect';
import { Button } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import { materialInput, materialLink, materialRow } from '@/components/materials/materialStyles';
import { extractApiErrorMessage, formatQuantity } from '@/lib/materials/materialProfile';
import { cn } from '@/lib/utils';
import {
  useCreateMaterialUomMutation,
  useDeleteMaterialUomMutation,
  useGetMaterialByIdQuery,
  type MaterialUomDto,
} from '@/store/hooks';

/** Packing units save on their own, right away, and never touch the rest of the form. */
export default function MaterialPackingUnits({
  materialId,
  savedUnit,
  units,
}: {
  materialId: string;
  savedUnit: string;
  units: Array<{ id: string; name: string }>;
}) {
  const { data: material } = useGetMaterialByIdQuery(materialId);
  const [createUom, { isLoading: creating }] = useCreateMaterialUomMutation();
  const [deleteUom, { isLoading: removing }] = useDeleteMaterialUomMutation();
  const [adding, setAdding] = useState(false);
  const [unitId, setUnitId] = useState('');
  const [parentId, setParentId] = useState('');
  const [factor, setFactor] = useState('');
  const [removeTarget, setRemoveTarget] = useState<MaterialUomDto | null>(null);

  const rows = material?.materialUoms ?? [];
  const base = rows.find((row) => row.isBase);
  const packing = rows.filter((row) => !row.isBase);

  const openAdd = async () => {
    if (!base) {
      const unit = units.find((entry) => entry.name === savedUnit);
      if (!unit) {
        toast.error('The base unit is not in Settings > Units');
        return;
      }
      try {
        const created = await createUom({ materialId, body: { mode: 'base', unitId: unit.id } }).unwrap();
        setParentId(created?.id ?? '');
      } catch (error) {
        toast.error(extractApiErrorMessage(error, 'Could not set the base unit'));
        return;
      }
    } else {
      setParentId(base.id);
    }
    setAdding(true);
  };

  const add = async () => {
    const amount = Number(factor);
    if (!unitId || !parentId || !(amount > 0)) {
      toast.error('Choose a unit and how much it holds');
      return;
    }
    try {
      await createUom({ materialId, body: { mode: 'derived', unitId, parentUomId: parentId, factorToParent: amount } }).unwrap();
      setUnitId('');
      setFactor('');
      setAdding(false);
      toast.success('Packing unit added');
    } catch (error) {
      toast.error(extractApiErrorMessage(error, 'Could not add the packing unit'));
    }
  };

  const remove = async () => {
    if (!removeTarget) return;
    try {
      await deleteUom({ materialId, uomId: removeTarget.id }).unwrap();
      toast.success('Packing unit removed');
      setRemoveTarget(null);
    } catch (error) {
      toast.error(extractApiErrorMessage(error, 'Could not remove the packing unit'));
    }
  };

  return (
    <div className="sm:col-span-2 xl:col-span-3">
      <p className="text-xs text-muted-foreground">Packing units, saved right away</p>
      {packing.length > 0 ? (
        <ul className="mt-1 text-sm">
          {packing.map((row) => {
            const parent = rows.find((entry) => entry.id === row.parentUomId);
            return (
              <li key={row.id} className={cn(materialRow, 'flex items-center justify-between gap-3 py-1.5')}>
                <span className="w-32 shrink-0 text-foreground">{row.unitName}</span>
                <span className="min-w-0 flex-1 text-muted-foreground">
                  {parent && !parent.isBase ? `${formatQuantity(row.factorToParent)} ${parent.unitName} = ` : ''}
                  {formatQuantity(row.factorToBase)} {base?.unitName ?? savedUnit}
                </span>
                <Button type="button" variant="ghost" size="sm" onClick={() => setRemoveTarget(row)}>Remove</Button>
              </li>
            );
          })}
        </ul>
      ) : null}

      {adding ? (
        <div className="mt-2 grid gap-3 sm:grid-cols-[1fr_8rem_1fr_auto] sm:items-end">
          <div>
            <p className="mb-1 text-xs text-muted-foreground">One</p>
            <SearchSelect
              items={units.filter((entry) => !rows.some((row) => row.unitId === entry.id)).map((entry) => ({ id: entry.id, label: entry.name }))}
              value={unitId}
              onChange={setUnitId}
              placeholder="Unit, e.g. drum"
              openOnFocus
              dropdownInPortal
              inputProps={{ className: materialInput }}
            />
          </div>
          <div>
            <label htmlFor="packing-factor" className="mb-1 block text-xs text-muted-foreground">holds</label>
            <Input id="packing-factor" type="number" min="0.0001" step="any" value={factor} onChange={(event) => setFactor(event.target.value)} placeholder="e.g. 190" />
          </div>
          <div>
            <p className="mb-1 text-xs text-muted-foreground">of</p>
            <SearchSelect
              items={rows.map((row) => ({ id: row.id, label: row.unitName }))}
              value={parentId}
              onChange={setParentId}
              placeholder="Unit"
              openOnFocus
              dropdownInPortal
              inputProps={{ className: materialInput }}
            />
          </div>
          <div className="flex gap-2">
            <Button type="button" size="sm" disabled={creating} onClick={() => void add()}>{creating ? 'Adding…' : 'Add'}</Button>
            <Button type="button" size="sm" variant="ghost" disabled={creating} onClick={() => setAdding(false)}>Cancel</Button>
          </div>
        </div>
      ) : (
        <button type="button" className={cn(materialLink, 'mt-1.5')} disabled={!material || creating} onClick={() => void openAdd()}>
          + Add packing unit
        </button>
      )}

      <Modal
        isOpen={removeTarget !== null}
        onClose={() => setRemoveTarget(null)}
        title="Remove packing unit"
        size="sm"
        actions={
          <>
            <Button type="button" variant="outline" disabled={removing} onClick={() => setRemoveTarget(null)}>Cancel</Button>
            <Button type="button" variant="destructive" disabled={removing} onClick={() => void remove()}>{removing ? 'Removing…' : 'Remove'}</Button>
          </>
        }
      >
        <p className="text-sm text-muted-foreground">Remove {removeTarget?.unitName} from this material?</p>
      </Modal>
    </div>
  );
}
