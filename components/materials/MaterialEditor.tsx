'use client';

import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import toast from 'react-hot-toast';

import { useBreadcrumbLabel } from '@/components/layout/BreadcrumbLabel';
import MaterialPackingUnits, { NewMaterialPackingUnits } from '@/components/materials/MaterialPackingUnits';
import { materialCard, materialHeading, materialInput, materialLink } from '@/components/materials/materialStyles';
import Modal from '@/components/ui/Modal';
import SearchSelect from '@/components/ui/SearchSelect';
import { Button } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import { Skeleton } from '@/components/ui/shadcn/skeleton';
import {
  isAssembly,
  materialCreatePayload,
  materialFormChanges,
  materialFormError,
  materialFormPayload,
  materialFormState,
  type MaterialFormState,
} from '@/lib/materials/materialForm';
import { extractApiErrorMessage, formatAmount, formatQuantity, formatUnitPrice } from '@/lib/materials/materialProfile';
import { newMaterialUoms, packingUnitsProblem, priceAfterUnitChange, type NewPackingUnit } from '@/lib/materials/materialUnits';
import { isNonStock } from '@/lib/materials/nonStock';
import { P } from '@/lib/permissions';
import { cn } from '@/lib/utils';
import {
  useCreateCategoryMutation,
  useCreateMaterialLogMutation,
  useCreateMaterialMutation,
  useCreateUnitMutation,
  useCreateWarehouseMutation,
  useGetCategoriesQuery,
  useGetMaterialByIdQuery,
  useGetMaterialLedgerChoicesQuery,
  useGetMaterialsQuery,
  useGetStockValuationQuery,
  useGetUnitsQuery,
  useGetWarehousesQuery,
  useLazyGetMaterialAssemblyQuery,
  useLazyGetMaterialByIdQuery,
  useUpdateMaterialMutation,
  useUpsertMaterialAssemblyMutation,
  type Material,
} from '@/store/hooks';

const MATERIALS_URL = '/stock/materials';

const STOCK_TYPES = [
  'Raw Material',
  'Consumable',
  'Work In Progress',
  'Finished Goods',
  'Semi-finished',
  'Asset',
  'Service',
  'Stock Assembly',
  'Non-Stock',
  'Other',
];

const BASE_UNIT = 'base';
const EMPTY_OPTIONS: Array<{ id: string; name: string }> = [];

type AssemblyRow = { key: number; componentMaterialId: string; quantity: string };
type QuickAddKind = 'unit' | 'category' | 'warehouse';

let nextRowKey = 1;

function Section({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return (
    <section className="grid gap-x-8 gap-y-4 border-t border-(--border-soft) p-5 first:border-t-0 sm:p-6 lg:grid-cols-[11rem_minmax(0,1fr)]">
      <div>
        <h2 className={materialHeading}>{title}</h2>
        <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>
      </div>
      <div className="grid items-start gap-4 sm:grid-cols-2 xl:grid-cols-3">{children}</div>
    </section>
  );
}

function Field({ label, hint, wide, action, children }: { label: string; hint?: string; wide?: boolean; action?: ReactNode; children: ReactNode }) {
  return (
    <div className={cn('min-w-0', wide && 'sm:col-span-2 xl:col-span-3')}>
      <div className="mb-1 flex items-baseline justify-between gap-2 text-xs text-muted-foreground">
        <span>{label}</span>
        {action}
      </div>
      {children}
      {hint ? <p className="mt-1 text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

function EditorMessage({ text, onBack }: { text: string; onBack: () => void }) {
  return (
    <div className={cn(materialCard, 'p-8 text-center')}>
      <p className="text-sm text-muted-foreground">{text}</p>
      <Button type="button" variant="outline" size="sm" className="mt-4" onClick={onBack}>Back</Button>
    </div>
  );
}

export default function MaterialEditor({ mode, materialId }: { mode: 'create' | 'edit'; materialId?: string }) {
  const router = useRouter();
  const { data: session } = useSession();
  const user = session?.user;
  const [loadMaterial] = useLazyGetMaterialByIdQuery();
  const [loadAssembly] = useLazyGetMaterialAssemblyQuery();
  const [loaded, setLoaded] = useState<{ material: Material; rows: AssemblyRow[] } | null>(null);
  const [missing, setMissing] = useState(false);

  // The form starts from a fresh copy and keeps what is typed, whatever refreshes in the background.
  useEffect(() => {
    if (mode !== 'edit' || !materialId) return;
    let cancelled = false;
    void (async () => {
      try {
        const material = await loadMaterial(materialId, false).unwrap();
        const assembly = material.stockType === 'Stock Assembly' ? await loadAssembly(materialId, false).unwrap() : null;
        if (cancelled) return;
        setLoaded({
          material,
          rows: (assembly?.components ?? []).map((row) => ({
            key: nextRowKey++,
            componentMaterialId: row.componentMaterialId,
            quantity: String(row.quantity),
          })),
        });
      } catch {
        if (!cancelled) setMissing(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadAssembly, loadMaterial, materialId, mode]);

  useBreadcrumbLabel(mode === 'edit' ? loaded?.material.name : null);

  const permission = mode === 'create' ? P.MATERIAL_CREATE : P.MATERIAL_EDIT;
  const allowed = Boolean(user && (user.isSuperAdmin || (user.permissions as string[]).includes(permission)));
  const back = () => router.push(mode === 'edit' && materialId && !missing ? `${MATERIALS_URL}/${materialId}` : MATERIALS_URL);

  if (missing) return <EditorMessage text="This material could not be opened." onBack={back} />;
  if (user && !allowed) {
    return <EditorMessage text={mode === 'create' ? 'You do not have permission to add materials.' : 'You do not have permission to edit materials.'} onBack={back} />;
  }
  if (!user || (mode === 'edit' && !loaded)) {
    return (
      <div className="flex flex-col gap-4" aria-busy="true" aria-label="Loading material">
        <Skeleton className="h-9 w-56" />
        <Skeleton className="h-96 rounded-2xl" />
      </div>
    );
  }
  return <MaterialForm material={loaded?.material ?? null} initialRows={loaded?.rows ?? []} />;
}

function MaterialForm({ material, initialRows }: { material: Material | null; initialRows: AssemblyRow[] }) {
  const router = useRouter();
  const [saved] = useState(() => materialFormState(material));
  const [form, setForm] = useState(saved);
  const [rows, setRows] = useState(initialRows);
  const [saving, setSaving] = useState(false);
  const [confirmStockMove, setConfirmStockMove] = useState(false);
  const [quickAdd, setQuickAdd] = useState<QuickAddKind | null>(null);
  const [quickName, setQuickName] = useState('');
  const [quickLocation, setQuickLocation] = useState('');
  const [packingUnits, setPackingUnits] = useState<NewPackingUnit[]>([]);
  const [packingSaved, setPackingSaved] = useState(false);
  const createdId = useRef<string | null>(null);

  const { data: units = EMPTY_OPTIONS } = useGetUnitsQuery(undefined, { refetchOnMountOrArgChange: 30 });
  const { data: categories = EMPTY_OPTIONS } = useGetCategoriesQuery(undefined, { refetchOnMountOrArgChange: 30 });
  const { data: warehouses = EMPTY_OPTIONS } = useGetWarehousesQuery(undefined, { refetchOnMountOrArgChange: 30 });
  const { data: choices } = useGetMaterialLedgerChoicesQuery();
  const { data: valuation } = useGetStockValuationQuery(undefined, { refetchOnMountOrArgChange: 30 });
  const assembly = isAssembly(form);
  const { data: allMaterials = [] } = useGetMaterialsQuery(undefined, { skip: !assembly, refetchOnMountOrArgChange: 30 });

  const [createMaterial] = useCreateMaterialMutation();
  const [updateMaterial] = useUpdateMaterialMutation();
  const [createMaterialLog] = useCreateMaterialLogMutation();
  const [upsertAssembly] = useUpsertMaterialAssemblyMutation();
  const [createUnit, { isLoading: creatingUnit }] = useCreateUnitMutation();
  const [createCategory, { isLoading: creatingCategory }] = useCreateCategoryMutation();
  const [createWarehouse, { isLoading: creatingWarehouse }] = useCreateWarehouseMutation();
  const quickBusy = creatingUnit || creatingCategory || creatingWarehouse;

  const currencyCode = valuation?.summary.currencyCode ?? 'AED';
  const set = <Key extends keyof MaterialFormState>(key: Key, value: MaterialFormState[Key]) =>
    setForm((current) => ({ ...current, [key]: value }));

  // A material with no account of its own uses the default one, so the form shows that.
  const withDefaults = useMemo(() => {
    const idOf = (list: Array<{ id: string; systemKey: string | null }> | undefined, key: string) =>
      list?.find((row) => row.systemKey === key)?.id ?? '';
    const defaults = {
      incomeAccountId: idOf(choices?.income, 'sales'),
      cogsAccountId: idOf(choices?.cost, 'cost_of_goods_sold'),
      inventoryAccountId: idOf(choices?.inventory, 'inventory'),
    };
    const purchasesId = idOf(choices?.cost, 'purchases') || defaults.cogsAccountId;
    return (state: MaterialFormState): MaterialFormState =>
      isNonStock(state.stockType)
        ? { ...state, incomeAccountId: '', cogsAccountId: state.cogsAccountId || purchasesId, inventoryAccountId: '' }
        : {
            ...state,
            incomeAccountId: state.incomeAccountId || defaults.incomeAccountId,
            cogsAccountId: state.cogsAccountId || defaults.cogsAccountId,
            inventoryAccountId: state.inventoryAccountId || defaults.inventoryAccountId,
          };
  }, [choices]);
  const current = withDefaults(form);
  const before = withDefaults(saved);

  const nonStock = isNonStock(form.stockType);
  const setStockType = (stockType: string) =>
    setForm((state) => {
      if (isNonStock(state.stockType) === isNonStock(stockType)) return { ...state, stockType };
      // The accounts of the other kind don't fit, so it starts from its own again.
      const own = isNonStock(saved.stockType) === isNonStock(stockType) ? saved : null;
      return {
        ...state,
        stockType,
        incomeAccountId: own?.incomeAccountId ?? '',
        cogsAccountId: own?.cogsAccountId ?? '',
        inventoryAccountId: own?.inventoryAccountId ?? '',
      };
    });

  const unitLabel = form.unit || 'base unit';
  const { data: latest } = useGetMaterialByIdQuery(material?.id ?? '', { skip: !material });
  const uoms = material ? (latest ?? material).materialUoms ?? [] : newMaterialUoms(units, form.unit, packingUnits);
  const packing = uoms.filter((row) => !row.isBase);
  const unitName = (unitId: string) => packing.find((row) => row.unitId === unitId)?.unitName ?? form.unit;

  const setSellingUnit = (unitId: string) => {
    const unit = latest && unitName(unitId) === form.unit ? latest.unit : unitName(unitId);
    setForm((state) => ({
      ...state,
      sellingUnitId: unitId,
      // The saved sale prices are for one selling unit, so they are worked out again for the new one.
      salePrice: latest ? priceAfterUnitChange(latest, state.salePrice, unit) : state.salePrice,
      minSalePrice: latest ? priceAfterUnitChange({ ...latest, salePrice: latest.minSalePrice }, state.minSalePrice, unit) : state.minSalePrice,
    }));
  };
  const packingUnitRemoved = (unitId: string) => {
    if (form.buyingUnitId === unitId) set('buyingUnitId', '');
    if (form.sellingUnitId === unitId) setSellingUnit('');
  };

  const accountLabel = (id: string) =>
    [...(choices?.income ?? []), ...(choices?.cost ?? []), ...(choices?.inventory ?? [])].find((row) => row.id === id)?.label ?? 'Account';

  const components = allMaterials.filter((entry) => entry.id !== material?.id && entry.isActive);
  const costOf = (row: AssemblyRow) =>
    (Number(row.quantity) || 0) * Number(components.find((entry) => entry.id === row.componentMaterialId)?.unitCost ?? 0);
  const componentCost = rows.reduce((sum, row) => sum + costOf(row), 0);
  const overhead = Math.max(Number(form.assemblyOverheadPercent) || 0, 0);
  const totalCost = componentCost * (1 + overhead / 100);
  const calculatedCost = totalCost / Math.max(Number(form.assemblyOutputQuantity) || 1, 0.0001);
  const dynamicCost = assembly && form.assemblyUseDynamicCost;

  const rowsText = (list: AssemblyRow[]) => JSON.stringify(list.map((row) => [row.componentMaterialId, row.quantity]));
  const dirty = JSON.stringify(current) !== JSON.stringify(before) || (assembly && rowsText(rows) !== rowsText(initialRows)) || packingUnits.length > 0;

  useEffect(() => {
    if (!dirty && !saving) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty, saving]);

  const typeChanged = Boolean(material) && nonStock !== isNonStock(before.stockType);
  const typeMovesStock = typeChanged && Number(material?.currentStock ?? 0) > 0;
  const stockValueToMove =
    material && !typeChanged && before.inventoryAccountId && current.inventoryAccountId !== before.inventoryAccountId ? material.stockValue ?? 0 : 0;

  const save = async (stockMoveConfirmed = false) => {
    const problem =
      materialFormError(current, material ? before : null) ??
      packingUnitsProblem(units.find((entry) => entry.name === form.unit)?.id, packingUnits);
    if (problem) {
      toast.error(problem);
      return;
    }
    if ((stockValueToMove !== 0 || typeMovesStock) && !stockMoveConfirmed) {
      setConfirmStockMove(true);
      return;
    }
    if (dynamicCost && rows.length > 0 && allMaterials.length === 0) {
      toast.error('Component costs are still loading. Try again in a moment.');
      return;
    }
    setSaving(true);
    try {
      let id = material?.id ?? createdId.current;
      if (id) {
        await updateMaterial({ id, data: materialFormPayload(current, calculatedCost) }).unwrap();
      } else {
        id = (await createMaterial(materialCreatePayload(current, calculatedCost, packingUnits)).unwrap()).id;
        // If a later step fails, saving again updates this material instead of adding it twice.
        createdId.current = id;
        setPackingSaved(true);
      }
      if (assembly) {
        await upsertAssembly({
          materialId: id,
          outputQuantity: Number(current.assemblyOutputQuantity) || 1,
          overheadPercent: Number(current.assemblyOverheadPercent) || 0,
          components: rows
            .filter((row) => row.componentMaterialId && Number(row.quantity) > 0)
            .map((row) => ({ componentMaterialId: row.componentMaterialId, quantity: Number(row.quantity) })),
        }).unwrap();
      }
      const changes = materialFormChanges(material ? before : null, current, accountLabel, unitName);
      if (Object.keys(changes).length > 0) {
        await createMaterialLog({ materialId: id, action: material ? 'updated' : 'created', changes }).unwrap();
      }
      toast.success(material ? 'Material saved' : 'Material created');
      router.push(`${MATERIALS_URL}/${id}`);
    } catch (error) {
      toast.error(extractApiErrorMessage(error, material ? 'Failed to save the material' : 'Failed to create the material'));
      setSaving(false);
    }
  };

  const openQuickAdd = (kind: QuickAddKind) => {
    setQuickName('');
    setQuickLocation('');
    setQuickAdd(kind);
  };

  const submitQuickAdd = async (event: FormEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const name = quickName.trim();
    if (!name || !quickAdd) return;
    try {
      if (quickAdd === 'unit') set('unit', (await createUnit({ name }).unwrap()).name);
      if (quickAdd === 'category') set('category', (await createCategory({ name }).unwrap()).name);
      if (quickAdd === 'warehouse') {
        set('warehouse', (await createWarehouse({ name, location: quickLocation.trim() || undefined }).unwrap()).name);
      }
      setQuickAdd(null);
    } catch (error) {
      toast.error(extractApiErrorMessage(error, `Failed to create the ${quickAdd}`));
    }
  };

  /** Keeps a saved name that is no longer in the list, such as an inactive warehouse. */
  const nameItems = (list: Array<{ name: string }>, value: string) => {
    const names = list.map((entry) => entry.name);
    return (value && !names.includes(value) ? [...names, value] : names).map((name) => ({ id: name, label: name }));
  };

  const textInput = (key: 'name' | 'externalItemName' | 'ids' | 'dimension', label: string, props?: { placeholder?: string; maxLength?: number }) => (
    <Input aria-label={label} value={form[key]} onChange={(event) => set(key, event.target.value)} {...props} />
  );
  const numberInput = (
    key: 'reorderLevel' | 'unitCost' | 'salePrice' | 'minSalePrice' | 'netWeight' | 'grossWeight' | 'openingStock' | 'assemblyOutputQuantity' | 'assemblyOverheadPercent',
    label: string,
  ) => (
    <Input aria-label={label} type="number" min="0" step="any" value={form[key]} onChange={(event) => set(key, event.target.value)} />
  );
  const select = (
    key: 'unit' | 'stockType' | 'category' | 'warehouse' | 'incomeAccountId' | 'cogsAccountId' | 'inventoryAccountId',
    label: string,
    items: Array<{ id: string; label: string }>,
  ) => (
    <SearchSelect
      items={items}
      value={current[key]}
      onChange={(value) => (key === 'stockType' ? setStockType(value) : set(key, value))}
      placeholder="Select"
      openOnFocus
      minCharactersToSearch={0}
      dropdownInPortal
      clearOnEmptyInput={key === 'category' || key === 'warehouse'}
      inputProps={{ 'aria-label': label, className: materialInput }}
    />
  );
  /** The base unit and the packing units. An empty value is the base unit. */
  const unitSelect = (label: string, value: string, onChange: (unitId: string) => void) => (
    <SearchSelect
      items={[{ id: BASE_UNIT, label: unitLabel }, ...packing.map((row) => ({ id: row.unitId, label: row.unitName }))]}
      value={value || BASE_UNIT}
      onChange={(id) => onChange(id === BASE_UNIT ? '' : id)}
      placeholder="Select"
      openOnFocus
      minCharactersToSearch={0}
      dropdownInPortal
      inputProps={{ 'aria-label': label, className: materialInput }}
    />
  );
  const newButton = (kind: QuickAddKind) => (
    <button type="button" className={cn(materialLink, 'text-xs')} onClick={() => openQuickAdd(kind)}>New</button>
  );

  const buyingUom = packing.find((row) => row.unitId === form.buyingUnitId);
  const buyingCostHint =
    buyingUom && Number(form.unitCost) > 0
      ? `One ${buyingUom.unitName} (${formatQuantity(buyingUom.factorToBase)} ${unitLabel}) costs ${formatUnitPrice(Number(form.unitCost) * buyingUom.factorToBase, currencyCode)}.`
      : undefined;
  const backHref = material ? `${MATERIALS_URL}/${material.id}` : MATERIALS_URL;

  return (
    <div className="flex w-full min-w-0 flex-col gap-4 pb-8">
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="break-words text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
              {material ? `Edit ${material.name}` : 'New material'}
            </h1>
            {dirty ? <p className="mt-0.5 text-xs text-muted-foreground">Unsaved changes</p> : null}
          </div>
          <div className="flex gap-2">
            <Button type="button" variant="secondary" size="sm" disabled={saving} data-nav-href={backHref} onClick={() => router.push(backHref)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={saving}>
              {saving ? 'Saving…' : material ? 'Save changes' : 'Create material'}
            </Button>
          </div>
        </div>

        <div className={materialCard}>
          <Section title="Basic" hint="Name and how you find it">
            <div className="sm:col-span-2">
              <Field label="Item name">{textInput('name', 'Item name', { maxLength: 100 })}</Field>
            </div>
            <Field label="Stock type">{select('stockType', 'Stock type', nameItems(STOCK_TYPES.map((name) => ({ name })), form.stockType))}</Field>
            <Field label="Category" action={newButton('category')}>{select('category', 'Category', nameItems(categories, form.category))}</Field>
            <Field label="External item name">{textInput('externalItemName', 'External item name', { maxLength: 100, placeholder: 'e.g. QuickBooks item code' })}</Field>
            <Field label="IDs">{textInput('ids', 'IDs', { maxLength: 2000, placeholder: 'Codes, tags or numbers' })}</Field>
            <Field label="Description" wide>
              <textarea
                aria-label="Description"
                rows={2}
                maxLength={500}
                value={form.description}
                onChange={(event) => set('description', event.target.value)}
                className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </Field>
          </Section>

          <Section title="Stock and units" hint="Base unit, packing, low stock alert">
            <Field label="Base unit" action={newButton('unit')} hint="Stock is always kept in this unit.">{select('unit', 'Base unit', nameItems(units, form.unit))}</Field>
            <Field label="Default warehouse" action={newButton('warehouse')}>{select('warehouse', 'Default warehouse', nameItems(warehouses, form.warehouse))}</Field>
            <Field label="Reorder level" hint="Low stock shows at or below this. Empty means no alert.">{numberInput('reorderLevel', 'Reorder level')}</Field>
            {material ? null : <Field label={`Opening stock (${unitLabel})`}>{numberInput('openingStock', 'Opening stock')}</Field>}
            <label className="flex items-center gap-2 text-sm text-foreground sm:col-span-2 xl:col-span-3">
              <input
                type="checkbox"
                checked={form.allowNegativeConsumption}
                onChange={(event) => set('allowNegativeConsumption', event.target.checked)}
                className="size-4 rounded border-border"
              />
              Allow dispatch below zero stock
            </label>
            {material ? (
              <MaterialPackingUnits materialId={material.id} savedUnit={material.unit} units={units} onRemoved={packingUnitRemoved} />
            ) : (
              <NewMaterialPackingUnits
                baseUnit={form.unit}
                units={units}
                value={packingUnits}
                onChange={setPackingUnits}
                onRemoved={packingUnitRemoved}
                disabled={packingSaved}
              />
            )}
            <Field label="Buying unit" hint="LPOs and goods receipts start with this unit.">
              {unitSelect('Buying unit', form.buyingUnitId, (unitId) => set('buyingUnitId', unitId))}
            </Field>
            <Field label="Selling unit" hint="Proformas and invoices start with this unit.">
              {unitSelect('Selling unit', form.sellingUnitId, setSellingUnit)}
            </Field>
            {material ? null : (
              <p className="text-xs text-muted-foreground sm:col-span-2 xl:col-span-3">Photos and documents can be added once the material is created.</p>
            )}
          </Section>

          <Section title="Price" hint={`In ${currencyCode}`}>
            {dynamicCost ? (
              <Field label={`Unit cost per ${unitLabel}`} hint="Worked out from the components below.">
                <p className="flex h-9 items-center text-sm font-medium tabular-nums">{formatUnitPrice(calculatedCost, currencyCode)}</p>
              </Field>
            ) : (
              <Field label={`Unit cost per ${unitLabel}`} hint={buyingCostHint}>{numberInput('unitCost', 'Unit cost')}</Field>
            )}
            {nonStock ? null : (
              <>
                <Field label={`Sale price per ${unitName(form.sellingUnitId) || 'base unit'}, before VAT`} hint="Fills the unit price on proformas and invoices.">{numberInput('salePrice', 'Sale price')}</Field>
                <Field label={`Minimum sale price per ${unitName(form.sellingUnitId) || 'base unit'}, before VAT`} hint="Proformas and invoices cannot go below this. Empty means no limit.">{numberInput('minSalePrice', 'Minimum sale price')}</Field>
              </>
            )}
          </Section>

          {assembly ? (
            <Section title="Assembly" hint="What this item is made from">
              <Field label={`Makes (${unitLabel})`}>{numberInput('assemblyOutputQuantity', 'Assembly output quantity')}</Field>
              <Field label="Overhead (%)" hint="Labour and tools, on top of component cost.">{numberInput('assemblyOverheadPercent', 'Assembly overhead')}</Field>
              <label className="flex items-center gap-2 text-sm text-foreground sm:pt-6">
                <input
                  type="checkbox"
                  checked={form.assemblyUseDynamicCost}
                  onChange={(event) => set('assemblyUseDynamicCost', event.target.checked)}
                  className="size-4 rounded border-border"
                />
                Unit cost from components
              </label>
              <div className="flex flex-col gap-2 sm:col-span-2 xl:col-span-3">
                {rows.map((row) => (
                  <div key={row.key} className="grid items-center gap-2 sm:grid-cols-[minmax(0,1fr)_8rem_8rem_auto]">
                    <SearchSelect
                      items={components.map((entry) => ({ id: entry.id, label: `${entry.name} (${entry.unit})` }))}
                      value={row.componentMaterialId}
                      onChange={(value) => setRows((list) => list.map((entry) => (entry.key === row.key ? { ...entry, componentMaterialId: value } : entry)))}
                      placeholder="Select material"
                      openOnFocus
                      dropdownInPortal
                      inputProps={{ 'aria-label': 'Component', className: materialInput }}
                    />
                    <Input
                      aria-label="Component quantity"
                      type="number"
                      min="0"
                      step="any"
                      placeholder="Qty"
                      value={row.quantity}
                      onChange={(event) => setRows((list) => list.map((entry) => (entry.key === row.key ? { ...entry, quantity: event.target.value } : entry)))}
                    />
                    <span className="text-right text-sm tabular-nums text-muted-foreground">{formatAmount(costOf(row), currencyCode)}</span>
                    <Button type="button" variant="ghost" size="sm" onClick={() => setRows((list) => list.filter((entry) => entry.key !== row.key))}>Remove</Button>
                  </div>
                ))}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <button type="button" className={materialLink} onClick={() => setRows((list) => [...list, { key: nextRowKey++, componentMaterialId: '', quantity: '' }])}>
                    + Add component
                  </button>
                  <span className="text-xs text-muted-foreground">
                    Components {formatAmount(componentCost, currencyCode)}, with overhead {formatAmount(totalCost, currencyCode)}
                  </span>
                </div>
              </div>
            </Section>
          ) : null}

          <Section title="Accounts" hint="Where the ledger entries go">
            {nonStock ? (
              <Field label="Expense" hint="Takes the cost when it is stocked in. It goes out of stock at 0.00.">{select('cogsAccountId', 'Expense account', choices?.cost ?? [])}</Field>
            ) : (
              <>
                <Field label="Income" hint="When an invoice sells it.">{select('incomeAccountId', 'Income account', choices?.income ?? [])}</Field>
                <Field label="Expense" hint="When it leaves stock.">{select('cogsAccountId', 'Expense account', choices?.cost ?? [])}</Field>
                <Field label="Inventory asset" hint="Holds what the stock is worth.">{select('inventoryAccountId', 'Inventory asset account', choices?.inventory ?? [])}</Field>
              </>
            )}
          </Section>

          <Section title="Weight and size" hint="Optional">
            <Field label="Net weight">{numberInput('netWeight', 'Net weight')}</Field>
            <Field label="Gross weight">{numberInput('grossWeight', 'Gross weight')}</Field>
            <Field label="Dimension">{textInput('dimension', 'Dimension', { maxLength: 100, placeholder: 'e.g. 120 x 80 x 40 cm' })}</Field>
          </Section>
        </div>
      </form>

      <Modal
        isOpen={confirmStockMove}
        onClose={() => setConfirmStockMove(false)}
        title="Move the stock value?"
        size="sm"
        actions={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setConfirmStockMove(false)}>Cancel</Button>
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setConfirmStockMove(false);
                void save(true);
              }}
            >
              Move and save
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted-foreground">
          {typeMovesStock
            ? `${formatQuantity(Number(material?.currentStock ?? 0))} ${material?.unit ?? ''} is in stock. Its value in the ledger moves from ${accountLabel(nonStock ? before.inventoryAccountId : before.cogsAccountId)} to ${accountLabel(nonStock ? current.cogsAccountId : current.inventoryAccountId)}, dated today. Older entries stay as they are.`
            : `${formatAmount(stockValueToMove, currencyCode)} of stock moves from ${accountLabel(before.inventoryAccountId)} to ${accountLabel(current.inventoryAccountId)} in the ledger, dated today. Older entries stay as they are.`}
        </p>
      </Modal>

      <Modal isOpen={quickAdd !== null} onClose={() => setQuickAdd(null)} title={`New ${quickAdd ?? ''}`} size="sm">
        <form onSubmit={(event) => void submitQuickAdd(event)} className="flex flex-col gap-3">
          <Input aria-label="Name" autoFocus required value={quickName} onChange={(event) => setQuickName(event.target.value)} placeholder="Name" />
          {quickAdd === 'warehouse' ? (
            <Input aria-label="Location" value={quickLocation} onChange={(event) => setQuickLocation(event.target.value)} placeholder="Location (optional)" />
          ) : null}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setQuickAdd(null)}>Cancel</Button>
            <Button type="submit" size="sm" disabled={quickBusy}>{quickBusy ? 'Creating…' : 'Create'}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
