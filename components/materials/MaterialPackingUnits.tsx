'use client';

import { useState } from 'react';
import toast from 'react-hot-toast';

import Modal from '@/components/ui/Modal';
import SearchSelect from '@/components/ui/SearchSelect';
import { Button } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import { materialInput, materialLink, materialRow } from '@/components/materials/materialStyles';
import { newMaterialUoms, type NewPackingUnit } from '@/lib/materials/materialUnits';
import { extractApiErrorMessage, formatQuantity } from '@/lib/materials/materialProfile';
import { cn } from '@/lib/utils';
import {
  useCreateMaterialUomMutation,
  useDeleteMaterialUomMutation,
  useGetMaterialByIdQuery,
  type MaterialUomDto,
} from '@/store/hooks';

type UnitChoice = { id: string; name: string };

/** The packing units of a material with the row that adds one. */
function PackingUnitList({
  title,
  rows,
  baseUnit,
  units,
  busy = false,
  disabled = false,
  onOpenAdd,
  onAdd,
  onRemove,
}: {
  title: string;
  rows: MaterialUomDto[];
  baseUnit: string;
  units: UnitChoice[];
  busy?: boolean;
  disabled?: boolean;
  /** Gives the id of the base unit to start with, or null when a packing unit cannot be added yet. */
  onOpenAdd: () => Promise<string | null> | string | null;
  /** Gives true once the unit is added. */
  onAdd: (input: { unitId: string; parentId: string; factor: number }) => Promise<boolean> | boolean;
  onRemove: (row: MaterialUomDto) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [unitId, setUnitId] = useState('');
  const [parentId, setParentId] = useState('');
  const [factor, setFactor] = useState('');
  const packing = rows.filter((row) => !row.isBase);

  const openAdd = async () => {
    const baseId = await onOpenAdd();
    if (!baseId) return;
    setParentId(baseId);
    setAdding(true);
  };

  const add = async () => {
    const amount = Number(factor);
    if (!unitId || !parentId || !(amount > 0)) {
      toast.error('Choose a unit and how much it holds');
      return;
    }
    if (!(await onAdd({ unitId, parentId, factor: amount }))) return;
    setUnitId('');
    setFactor('');
    setAdding(false);
  };

  return (
    <div className="sm:col-span-2 xl:col-span-3">
      <p className="text-xs text-muted-foreground">{title}</p>
      {packing.length > 0 ? (
        <ul className="mt-1 text-sm">
          {packing.map((row) => {
            const parent = rows.find((entry) => entry.id === row.parentUomId);
            return (
              <li key={row.id} className={cn(materialRow, 'flex items-center justify-between gap-3 py-1.5')}>
                <span className="w-32 shrink-0 text-foreground">{row.unitName}</span>
                <span className="min-w-0 flex-1 text-muted-foreground">
                  {parent && !parent.isBase ? `${formatQuantity(row.factorToParent)} ${parent.unitName} = ` : ''}
                  {formatQuantity(row.factorToBase)} {baseUnit}
                </span>
                <Button type="button" variant="ghost" size="sm" disabled={disabled} onClick={() => onRemove(row)}>Remove</Button>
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
            <Button type="button" size="sm" disabled={busy} onClick={() => void add()}>{busy ? 'Adding…' : 'Add'}</Button>
            <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setAdding(false)}>Cancel</Button>
          </div>
        </div>
      ) : (
        <button type="button" className={cn(materialLink, 'mt-1.5')} disabled={disabled || busy} onClick={() => void openAdd()}>
          + Add packing unit
        </button>
      )}
    </div>
  );
}

/** Packing units save on their own, right away, and never touch the rest of the form. */
export default function MaterialPackingUnits({
  materialId,
  savedUnit,
  units,
  onRemoved,
}: {
  materialId: string;
  savedUnit: string;
  units: UnitChoice[];
  onRemoved: (unitId: string) => void;
}) {
  const { data: material } = useGetMaterialByIdQuery(materialId);
  const [createUom, { isLoading: creating }] = useCreateMaterialUomMutation();
  const [deleteUom, { isLoading: removing }] = useDeleteMaterialUomMutation();
  const [removeTarget, setRemoveTarget] = useState<MaterialUomDto | null>(null);

  const rows = material?.materialUoms ?? [];
  const base = rows.find((row) => row.isBase);

  const openAdd = async () => {
    if (base) return base.id;
    const unit = units.find((entry) => entry.name === savedUnit);
    if (!unit) {
      toast.error('The base unit is not in Settings > Units');
      return null;
    }
    try {
      return (await createUom({ materialId, body: { mode: 'base', unitId: unit.id } }).unwrap())?.id ?? null;
    } catch (error) {
      toast.error(extractApiErrorMessage(error, 'Could not set the base unit'));
      return null;
    }
  };

  const add = async ({ unitId, parentId, factor }: { unitId: string; parentId: string; factor: number }) => {
    try {
      await createUom({ materialId, body: { mode: 'derived', unitId, parentUomId: parentId, factorToParent: factor } }).unwrap();
      toast.success('Packing unit added');
      return true;
    } catch (error) {
      toast.error(extractApiErrorMessage(error, 'Could not add the packing unit'));
      return false;
    }
  };

  const remove = async () => {
    if (!removeTarget) return;
    try {
      await deleteUom({ materialId, uomId: removeTarget.id }).unwrap();
      toast.success('Packing unit removed');
      onRemoved(removeTarget.unitId);
      setRemoveTarget(null);
    } catch (error) {
      toast.error(extractApiErrorMessage(error, 'Could not remove the packing unit'));
    }
  };

  return (
    <>
      <PackingUnitList
        title="Packing units, saved right away"
        rows={rows}
        baseUnit={base?.unitName ?? savedUnit}
        units={units}
        busy={creating}
        disabled={!material}
        onOpenAdd={openAdd}
        onAdd={add}
        onRemove={setRemoveTarget}
      />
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
    </>
  );
}

/** Packing units of a material that is not created yet. They are saved together with it. */
export function NewMaterialPackingUnits({
  baseUnit,
  units,
  value,
  onChange,
  onRemoved,
  disabled,
}: {
  baseUnit: string;
  units: UnitChoice[];
  value: NewPackingUnit[];
  onChange: (rows: NewPackingUnit[]) => void;
  onRemoved: (unitId: string) => void;
  disabled: boolean;
}) {
  const rows = newMaterialUoms(units, baseUnit, value);
  const base = rows[0];

  return (
    <PackingUnitList
      title="Packing units, e.g. 1 drum holds 190 kg"
      rows={rows}
      baseUnit={baseUnit}
      units={units}
      disabled={disabled}
      onOpenAdd={() => {
        if (base.id) return base.id;
        toast.error(baseUnit ? 'The base unit is not in Settings > Units' : 'Choose the base unit first');
        return null;
      }}
      onAdd={({ unitId, parentId, factor }) => {
        // The base unit can still be changed on the form, so a unit that holds it does not name it.
        const parentUnitId = value.some((row) => row.unitId === parentId) ? parentId : undefined;
        onChange([...value, { unitId, parentUnitId, factorToParent: factor }]);
        return true;
      }}
      onRemove={(row) => {
        if (value.some((entry) => entry.parentUnitId === row.unitId)) {
          toast.error('Remove the packing unit that holds this one first');
          return;
        }
        onChange(value.filter((entry) => entry.unitId !== row.unitId));
        onRemoved(row.unitId);
      }}
    />
  );
}
