'use client';

import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, MoreHorizontal, Pencil, RotateCcw, Trash2 } from 'lucide-react';
import { useSession } from 'next-auth/react';
import toast from 'react-hot-toast';

import { useBreadcrumbLabel } from '@/components/layout/BreadcrumbLabel';
import MaterialBatchStock from '@/components/materials/MaterialBatchStock';
import MaterialChangeLog from '@/components/materials/MaterialChangeLog';
import MaterialDeleteModal from '@/components/materials/MaterialDeleteModal';
import MaterialFiles from '@/components/materials/MaterialFiles';
import MaterialMovement, { MovementSkeleton, MovementTable, StockDifferenceNote, movementRows } from '@/components/materials/MaterialMovement';
import MaterialPriceHistory from '@/components/materials/MaterialPriceHistory';
import { materialCard, materialHeading, materialLink } from '@/components/materials/materialStyles';
import { MaterialSupplierLog } from '@/components/stock/MaterialSupplierLog';
import { Button } from '@/components/ui/shadcn/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/shadcn/dropdown-menu';
import { Skeleton } from '@/components/ui/shadcn/skeleton';
import {
  averageStockCost,
  extractApiErrorMessage,
  formatAmount,
  formatQuantity,
  formatUnitPrice,
  materialStockState,
  missingMaterialFields,
  warehousesWithStock,
} from '@/lib/materials/materialProfile';
import { tradeUom } from '@/lib/materials/materialUnits';
import { isNonStock } from '@/lib/materials/nonStock';
import { P } from '@/lib/permissions';
import { useCanViewMaterialCost } from '@/lib/permissions/useCanViewMaterialCost';
import { cn } from '@/lib/utils';
import { formatDate } from '@/lib/utils/formatters';
import { replaceUrlInPlace } from '@/lib/utils/inPlaceUrl';
import {
  useGetMaterialAssemblyQuery,
  useGetMaterialByIdQuery,
  useGetMaterialLedgerChoicesQuery,
  useGetMaterialTransactionReportQuery,
  useGetPriceLogsQuery,
  useGetStockValuationQuery,
  useUpdateMaterialMutation,
  type Material,
} from '@/store/hooks';

const MATERIALS_URL = '/stock/materials';
const RECENT_ROWS = 5;

const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'movement', label: 'Stock movement' },
  { id: 'suppliers', label: 'Suppliers' },
  { id: 'price', label: 'Price history' },
  { id: 'files', label: 'Files' },
  { id: 'log', label: 'Change log' },
] as const;

type TabId = (typeof TABS)[number]['id'];

function profileHref(materialId: string, tab: TabId) {
  return tab === 'overview' ? `${MATERIALS_URL}/${materialId}` : `${MATERIALS_URL}/${materialId}?tab=${tab}`;
}

function ProfileSkeleton() {
  return (
    <div className="flex w-full min-w-0 flex-col gap-5 pb-8" aria-busy="true" aria-label="Loading material">
      <div className={cn(materialCard, 'p-5 sm:p-6')}>
        <Skeleton className="h-7 w-64 max-w-full" />
        <Skeleton className="mt-2 h-4 w-48 max-w-full" />
        <div className="mt-6 grid grid-cols-2 gap-6 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, index) => (
            <Skeleton key={index} className="h-16" />
          ))}
        </div>
      </div>
      <Skeleton className="h-56 rounded-2xl" />
    </div>
  );
}

function Pill({ tone, children }: { tone: 'warn' | 'plain'; children: ReactNode }) {
  return (
    <span
      className={cn(
        'rounded-full px-2.5 py-0.5 text-xs font-medium',
        tone === 'warn' ? 'bg-amber-500/10 text-amber-800 dark:text-amber-200/90' : 'bg-muted text-muted-foreground',
      )}
    >
      {children}
    </span>
  );
}

function Figure({ label, value, hint, tone }: { label: string; value: string; hint: ReactNode; tone?: 'warn' | 'quiet' }) {
  return (
    <div className="min-w-0 lg:border-l lg:border-(--border-soft) lg:pl-6 lg:first:border-l-0 lg:first:pl-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd
        className={cn(
          'mt-0.5 break-words text-xl font-semibold tabular-nums tracking-tight text-(--foreground-soft)',
          tone === 'warn' && 'text-amber-800 dark:text-amber-200/90',
          tone === 'quiet' && 'font-medium text-muted-foreground',
        )}
      >
        {value}
      </dd>
      <dd className="mt-0.5 text-xs text-muted-foreground">{hint}</dd>
    </div>
  );
}

function Fact({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5 text-sm">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words text-right text-foreground">{value}</dd>
    </div>
  );
}

function AccountsBlock({ material }: { material: Material }) {
  const [open, setOpen] = useState(false);
  const { data: choices, isError } = useGetMaterialLedgerChoicesQuery(undefined, { skip: !open });
  const problems = [material.incomeAccountProblem, material.cogsAccountProblem, material.inventoryAccountProblem].filter(Boolean);
  const nameOf = (rows: Array<{ id: string; label: string; systemKey: string | null }> | undefined, id: string | null | undefined, defaultKey: string) => {
    const row = id ? rows?.find((entry) => entry.id === id) : rows?.find((entry) => entry.systemKey === defaultKey);
    return row?.label ?? null;
  };

  return (
    <section>
      <div className="flex items-center justify-between gap-3">
        <h2 className={materialHeading}>Accounts</h2>
        <button type="button" className={materialLink} aria-expanded={open} onClick={() => setOpen((current) => !current)}>
          {open ? 'Hide' : 'Show'}
        </button>
      </div>
      {open ? (
        isError ? (
          <p className="mt-1 text-sm text-muted-foreground">Could not load the accounts.</p>
        ) : !choices ? (
          <Skeleton className="mt-2 h-16" />
        ) : (
          <dl className="mt-1">
            {isNonStock(material.stockType) ? (
              <Fact label="Expense" value={nameOf(choices.cost, material.cogsAccountId, 'purchases') ?? material.cogsAccountName ?? '—'} />
            ) : (
              <>
                <Fact label="Income" value={nameOf(choices.income, material.incomeAccountId, 'sales') ?? material.incomeAccountName ?? '—'} />
                <Fact label="Expense" value={nameOf(choices.cost, material.cogsAccountId, 'cost_of_goods_sold') ?? material.cogsAccountName ?? '—'} />
                <Fact label="Inventory asset" value={nameOf(choices.inventory, material.inventoryAccountId, 'inventory') ?? material.inventoryAccountName ?? '—'} />
              </>
            )}
          </dl>
        )
      ) : null}
      {(open ? problems : []).map((problem) => (
        <p key={problem} className="mt-1 text-xs text-amber-800 dark:text-amber-200/90">{problem}</p>
      ))}
    </section>
  );
}

function AssemblyCard({ material, currencyCode }: { material: Material; currencyCode: string }) {
  const showCost = useCanViewMaterialCost();
  const { data, isLoading } = useGetMaterialAssemblyQuery(material.id, { refetchOnMountOrArgChange: 30 });
  return (
    <section className={cn(materialCard, 'p-5 sm:p-6')}>
      <h2 className={materialHeading}>Made from</h2>
      {isLoading ? (
        <Skeleton className="mt-3 h-12" />
      ) : !data || data.components.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">No components added yet.</p>
      ) : (
        <>
          <dl className="mt-1">
            {data.components.map((row) => (
              <Fact
                key={row.componentMaterialId}
                label={row.componentMaterial?.name ?? 'Material'}
                value={`${formatQuantity(row.quantity)} ${row.componentMaterial?.unit ?? ''}${showCost ? ` · ${formatAmount(row.lineCost ?? 0, currencyCode)}` : ''}`}
              />
            ))}
          </dl>
          <p className="mt-1 text-xs text-muted-foreground">
            Makes {formatQuantity(data.outputQuantity)} {material.unit}, overhead {formatQuantity(data.overheadPercent)}%
          </p>
        </>
      )}
    </section>
  );
}

function Overview({
  material,
  currencyCode,
  canEdit,
  editHref,
  onOpenMovement,
}: {
  material: Material;
  currencyCode: string;
  canEdit: boolean;
  editHref: string;
  onOpenMovement: () => void;
}) {
  const { data: report, isError } = useGetMaterialTransactionReportQuery({ materialId: material.id }, { refetchOnMountOrArgChange: 30 });
  const warehouses = warehousesWithStock(material);
  const uoms = material.materialUoms ?? [];
  const packing = uoms.filter((row) => !row.isBase);
  const missing = missingMaterialFields(material);
  const rows = movementRows(report?.rows);
  const total = warehouses.reduce((sum, row) => sum + Math.max(row.currentStock, 0), 0);
  const hasDetails = Boolean(
    material.externalItemName || material.ids || material.description || material.dimension ||
      material.netWeight != null || material.grossWeight != null || material.allowNegativeConsumption,
  );

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="flex min-w-0 flex-col gap-5">
        <MaterialBatchStock material={material} currencyCode={currencyCode} />

        {warehouses.length > 1 ? (
          <section className={cn(materialCard, 'p-5 sm:p-6')}>
            <h2 className={materialHeading}>Stock by warehouse</h2>
            <ul className="mt-3 flex flex-col gap-3 text-sm">
              {warehouses.map((row) => (
                <li key={row.warehouseId}>
                  <div className="flex items-baseline justify-between gap-4">
                    <span className="min-w-0 break-words text-foreground">
                      {row.warehouseName ?? 'Warehouse'}
                      {row.warehouseId === material.warehouseId ? <span className="text-muted-foreground"> · default</span> : null}
                    </span>
                    <span className="shrink-0 tabular-nums">{formatQuantity(row.currentStock)} {material.unit}</span>
                  </div>
                  <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                    <div
                      className="h-full rounded-full bg-teal-600/45 dark:bg-teal-400/50"
                      style={{ width: `${total > 0 ? (Math.max(row.currentStock, 0) / total) * 100 : 0}%` }}
                    />
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <section className={cn(materialCard, 'p-5 sm:p-6')}>
          <div className="flex items-center justify-between gap-3">
            <h2 className={materialHeading}>Recent movement</h2>
            {rows.length > RECENT_ROWS ? (
              <button type="button" className={materialLink} data-nav-href={profileHref(material.id, 'movement')} onClick={onOpenMovement}>
                View all {rows.length}
              </button>
            ) : null}
          </div>
          <div className="mt-1">
            {isError ? (
              <p className="py-2 text-sm text-muted-foreground">Could not load stock movement.</p>
            ) : !report ? (
              <MovementSkeleton />
            ) : rows.length === 0 ? (
              <p className="py-2 text-sm text-muted-foreground">No stock movement yet. Receipts and dispatches show up here.</p>
            ) : (
              <>
                <MovementTable rows={rows.slice(0, RECENT_ROWS)} />
                <StockDifferenceNote difference={report.stockDifference} unit={material.unit} />
              </>
            )}
          </div>
        </section>

        {material.stockType === 'Stock Assembly' ? <AssemblyCard material={material} currencyCode={currencyCode} /> : null}
      </div>

      <aside className={cn(materialCard, 'flex flex-col gap-5 p-5 sm:p-6')}>
        {packing.length > 0 ? (
          <section>
            <h2 className={materialHeading}>Packing units</h2>
            <dl className="mt-1">
              {packing.map((row) => {
                const parent = uoms.find((entry) => entry.id === row.parentUomId);
                const inBase = `${formatQuantity(row.factorToBase)} ${material.unit}`;
                return (
                  <Fact
                    key={row.id}
                    label={row.unitName}
                    value={parent && !parent.isBase ? `${formatQuantity(row.factorToParent)} ${parent.unitName} = ${inBase}` : inBase}
                  />
                );
              })}
              <Fact label="Bought in" value={tradeUom(material, 'buying')?.unitName ?? material.unit} />
              <Fact label="Sold in" value={tradeUom(material, 'selling')?.unitName ?? material.unit} />
            </dl>
          </section>
        ) : null}

        {hasDetails ? (
          <section>
            <h2 className={materialHeading}>Details</h2>
            <dl className="mt-1">
              {material.externalItemName ? <Fact label="External name" value={material.externalItemName} /> : null}
              {material.ids ? <Fact label="IDs" value={material.ids} /> : null}
              {material.netWeight != null ? <Fact label="Net weight" value={formatQuantity(material.netWeight)} /> : null}
              {material.grossWeight != null ? <Fact label="Gross weight" value={formatQuantity(material.grossWeight)} /> : null}
              {material.dimension ? <Fact label="Dimension" value={material.dimension} /> : null}
              {material.allowNegativeConsumption ? <Fact label="Negative stock" value="Allowed" /> : null}
            </dl>
            {material.description ? <p className="mt-1.5 whitespace-pre-line break-words text-sm text-muted-foreground">{material.description}</p> : null}
          </section>
        ) : null}

        <AccountsBlock material={material} />

        {missing.length > 0 ? (
          <p className="border-t border-(--border-soft) pt-4 text-xs leading-relaxed text-muted-foreground">
            Not set: {missing.join(', ')}.{' '}
            {canEdit ? <Link href={editHref} data-nav-href={editHref} className={cn(materialLink, 'text-xs')}>Add</Link> : null}
          </p>
        ) : null}
      </aside>
    </div>
  );
}

export default function MaterialProfileView({ materialId }: { materialId: string }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { data: session } = useSession();
  const user = session?.user;
  const can = (permission: string) => Boolean(user && (user.isSuperAdmin || (user.permissions as string[]).includes(permission)));
  const canEdit = can(P.MATERIAL_EDIT);
  const canDelete = can(P.MATERIAL_DELETE);
  const showCost = useCanViewMaterialCost();
  const tabs = TABS.filter((item) => showCost || item.id !== 'price');

  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleted, setDeleted] = useState(false);
  const { data: material, isLoading } = useGetMaterialByIdQuery(materialId, { refetchOnMountOrArgChange: true, skip: deleted });
  const { data: priceLogs = [] } = useGetPriceLogsQuery(materialId, { refetchOnMountOrArgChange: 30, skip: deleted || !showCost });
  const { data: valuation } = useGetStockValuationQuery(undefined, { refetchOnMountOrArgChange: 30 });
  const [updateMaterial, { isLoading: reactivating }] = useUpdateMaterialMutation();

  useBreadcrumbLabel(material?.name);

  if (isLoading || deleted) return <ProfileSkeleton />;
  if (!material) {
    return (
      <div className={cn(materialCard, 'p-8 text-center')}>
        <p className="text-sm text-muted-foreground">This material could not be opened.</p>
        <Button type="button" variant="outline" size="sm" className="mt-4" data-nav-href={MATERIALS_URL} onClick={() => router.push(MATERIALS_URL)}>
          Back to materials
        </Button>
      </div>
    );
  }

  const tabParam = searchParams.get('tab');
  const tab: TabId = tabs.find((item) => item.id === tabParam)?.id ?? 'overview';
  const editHref = `${MATERIALS_URL}/${materialId}/edit`;
  const currencyCode = valuation?.summary.currencyCode ?? 'AED';
  const openTab = (next: TabId) => replaceUrlInPlace(profileHref(materialId, next));

  const stockState = materialStockState(material);
  const warehouses = warehousesWithStock(material);
  const place =
    warehouses.length > 1 ? `${warehouses.length} warehouses` : warehouses[0]?.warehouseName ?? material.warehouse ?? null;
  const reorder = typeof material.reorderLevel === 'number' ? `reorder at ${formatQuantity(material.reorderLevel)} ${material.unit}` : 'no reorder level';
  const average = averageStockCost(material);
  const nonStock = isNonStock(material.stockType);
  const lastPriceChange = priceLogs.reduce<Date | null>((latest, log) => {
    const at = new Date(log.timestamp);
    return !latest || at > latest ? at : latest;
  }, null);

  const reactivate = async () => {
    try {
      await updateMaterial({ id: materialId, data: { isActive: true } }).unwrap();
      toast.success('Material is active again');
    } catch (error) {
      toast.error(extractApiErrorMessage(error, 'Could not reactivate the material'));
    }
  };

  return (
    <div className="flex w-full min-w-0 flex-col gap-5 pb-8">
      <div className={cn(materialCard, 'overflow-hidden')}>
        <div className="px-5 pb-4 pt-5 sm:px-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="min-w-0 break-words text-xl font-semibold tracking-tight text-foreground sm:text-2xl">{material.name}</h1>
                {!material.isActive ? <Pill tone="plain">Inactive</Pill> : null}
                {stockState === 'low' ? <Pill tone="warn">Low stock</Pill> : null}
                {stockState === 'negative' ? <Pill tone="warn">Below zero</Pill> : null}
                {stockState === 'empty' ? <Pill tone="plain">No stock</Pill> : null}
              </div>
              <p className="mt-1 text-sm text-muted-foreground">
                {[material.stockType, material.category, material.unit].filter(Boolean).join(' · ')}
              </p>
            </div>
            <div className="flex shrink-0 gap-2">
              {canEdit && !material.isActive ? (
                <Button type="button" variant="secondary" size="sm" disabled={reactivating} onClick={() => void reactivate()}>
                  <RotateCcw className="size-4" />
                  Reactivate
                </Button>
              ) : null}
              {canEdit ? (
                <Button type="button" size="sm" data-nav-href={editHref} onClick={() => router.push(editHref)}>
                  <Pencil className="size-4" />
                  Edit
                </Button>
              ) : null}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button type="button" variant="secondary" size="sm" aria-label="More actions">
                    <MoreHorizontal className="size-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => router.push(MATERIALS_URL)}>
                    <ArrowLeft className="size-4" />
                    Back to materials
                  </DropdownMenuItem>
                  {canDelete ? (
                    <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => setDeleteOpen(true)}>
                      <Trash2 className="size-4" />
                      Delete
                    </DropdownMenuItem>
                  ) : null}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>

          <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-5 lg:grid-cols-4">
            <Figure
              label="Stock on hand"
              value={`${formatQuantity(material.currentStock)} ${material.unit}`}
              hint={[place, reorder].filter(Boolean).join(', ')}
              tone={stockState === 'low' || stockState === 'negative' ? 'warn' : stockState === 'empty' ? 'quiet' : undefined}
            />
            {showCost ? (
              <>
                <Figure
                  label="Stock value"
                  value={formatAmount(material.stockValue ?? 0, currencyCode)}
                  hint={nonStock ? 'Non-Stock, cost is in expenses' : average != null ? `Average ${formatUnitPrice(Math.round(average * 100) / 100, currencyCode)} per ${material.unit}` : 'From stock batches'}
                  tone={material.stockValue ? undefined : 'quiet'}
                />
                <Figure
                  label="Unit cost"
                  value={material.unitCost != null ? formatUnitPrice(Number(material.unitCost), currencyCode) : 'Not set'}
                  hint={`Per ${material.unit}${lastPriceChange ? `, changed ${formatDate(lastPriceChange)}` : ''}`}
                  tone={material.unitCost != null ? undefined : 'quiet'}
                />
              </>
            ) : null}
            <Figure
              label="Sale price"
              value={nonStock ? formatUnitPrice(0, currencyCode) : material.salePrice != null ? formatUnitPrice(Number(material.salePrice), currencyCode) : 'Not set'}
              hint={nonStock ? 'Can be changed on proforma and invoice' : material.salePrice != null ? `Per ${tradeUom(material, 'selling')?.unitName ?? material.unit}, before VAT` : 'Fills proforma and invoice price'}
              tone={!nonStock && material.salePrice != null ? undefined : 'quiet'}
            />
            {nonStock || !(Number(material.minSalePrice) > 0) ? null : (
              <Figure
                label="Minimum sale price"
                value={formatUnitPrice(Number(material.minSalePrice), currencyCode)}
                hint={`Per ${tradeUom(material, 'selling')?.unitName ?? material.unit}, before VAT`}
              />
            )}
          </dl>
        </div>

        <div role="tablist" aria-label="Material sections" className="flex gap-6 overflow-x-auto border-t border-(--border-soft) px-5 sm:px-6">
          {tabs.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              data-nav-href={profileHref(materialId, item.id)}
              onClick={() => openTab(item.id)}
              className={cn(
                'shrink-0 whitespace-nowrap border-b-2 py-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                tab === item.id
                  ? 'border-teal-700 text-foreground dark:border-teal-300/80'
                  : 'border-transparent text-muted-foreground hover:text-foreground',
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {tab === 'overview' ? (
        <Overview material={material} currencyCode={currencyCode} canEdit={canEdit} editHref={editHref} onOpenMovement={() => openTab('movement')} />
      ) : null}
      {tab === 'movement' ? <MaterialMovement materialId={materialId} /> : null}
      {tab === 'suppliers' ? (
        <section className={cn(materialCard, 'p-5 sm:p-6')}>
          <MaterialSupplierLog materialId={materialId} materialName={material.name} unit={material.unit} currencyCode={currencyCode} />
        </section>
      ) : null}
      {tab === 'price' ? <MaterialPriceHistory materialId={materialId} currencyCode={currencyCode} /> : null}
      {tab === 'files' ? <MaterialFiles material={material} canEdit={canEdit} /> : null}
      {tab === 'log' ? <MaterialChangeLog materialId={materialId} /> : null}

      <MaterialDeleteModal
        material={{ id: material.id, name: material.name, isActive: material.isActive }}
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        onFinished={({ permanent }) => {
          setDeleteOpen(false);
          if (!permanent) return;
          setDeleted(true);
          router.push(MATERIALS_URL);
        }}
      />
    </div>
  );
}
