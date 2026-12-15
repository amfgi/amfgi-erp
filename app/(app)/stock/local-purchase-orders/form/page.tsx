'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useSession } from 'next-auth/react';
import toast from 'react-hot-toast';

import ScheduleSearchSelect from '@/components/hr/ScheduleSearchSelect';
import GoodsReceiptLineGrid from '@/components/stock/GoodsReceiptLineGrid';
import LpoPdfHost, { waitForLpoPrintRoot } from '@/components/stock/LpoPdfHost';
import QuickCreateMaterialModal from '@/components/stock/QuickCreateMaterialModal';
import { buttonVariants } from '@/components/ui/shadcn/button';
import { usePagedMaterialSearch, usePagedSupplierSearch, type SupplierSelectItem } from '@/lib/stock/pagedSelectSearch';
import { defaultDisplayUnitCost } from '@/lib/stock/uomLineDisplay';
import { useVatRate } from '@/lib/accounting/useVatRate';
import { epsilonToFils, formatVatPercent, hundredthsToDecimalString, vatFils } from '@/lib/accounting/vatRate';
import { downloadQuotationPdf } from '@/lib/sales/downloadQuotationPdf';
import { cn } from '@/lib/utils';
import {
  useCreateLocalPurchaseOrderMutation,
  useGetLocalPurchaseOrderQuery,
  useGetNextLocalPurchaseOrderNumberQuery,
  useGetWarehousesQuery,
  useUpdateLocalPurchaseOrderMutation,
  type LocalPurchaseOrderDetail,
  type Material,
} from '@/store/hooks';

import { DateField } from '@/components/ui/DateField';
type LineItem = {
  id: string;
  materialId: string;
  quantity: string;
  billQuantity?: string;
  quantityUomId: string;
  unitCost: string;
  warehouseId: string;
};

function uid() {
  return Math.random().toString(36).slice(2, 9);
}

function emptyLine(): LineItem {
  return { id: uid(), materialId: '', quantity: '', quantityUomId: '', unitCost: '', warehouseId: '' };
}

function isLineBlank(line: LineItem) {
  return !line.materialId && !line.quantity.trim() && !line.unitCost.trim() && !line.warehouseId;
}

function ensureNextLine(lines: LineItem[]) {
  const kept = lines.filter((line, index) => !isLineBlank(line) || index === lines.length - 1);
  const last = kept[kept.length - 1];
  if (!last || !isLineBlank(last)) return [...kept, emptyLine()];
  return kept.length > 0 ? kept : [emptyLine()];
}

function errorMessage(error: unknown, fallback: string) {
  if (typeof error === 'object' && error && 'data' in error) {
    const data = (error as { data?: { error?: string } }).data;
    if (data?.error) return data.error;
  }
  return fallback;
}

export default function LocalPurchaseOrderFormPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const editId = searchParams.get('edit');
  const { data: session } = useSession();
  const canPost = Boolean(session?.user?.isSuperAdmin || session?.user?.permissions?.includes('transaction.stock_in'));
  const { data: existing, isLoading } = useGetLocalPurchaseOrderQuery({ id: editId ?? '' }, { skip: !editId });
  const { data: nextNumber } = useGetNextLocalPurchaseOrderNumberQuery(undefined, { skip: Boolean(editId) });
  const { search: searchMaterials, resolveById: resolveMaterialById } = usePagedMaterialSearch();
  const { search: searchSuppliers, resolveById: resolveSupplierById } = usePagedSupplierSearch();
  const { data: warehouses = [] } = useGetWarehousesQuery();
  const [createOrder, createState] = useCreateLocalPurchaseOrderMutation();
  const [updateOrder, updateState] = useUpdateLocalPurchaseOrderMutation();

  const [lpoNumber, setLpoNumber] = useState('');
  const [supplierId, setSupplierId] = useState('');
  const [supplierKnownItem, setSupplierKnownItem] = useState<SupplierSelectItem | null>(null);
  const [orderDate, setOrderDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [expectedDate, setExpectedDate] = useState('');
  const [notes, setNotes] = useState('');
  const [includeTax, setIncludeTax] = useState(false);
  const { hundredths, reload } = useVatRate();
  const [lines, setLines] = useState<LineItem[]>([emptyLine()]);
  const [materialsById, setMaterialsById] = useState<Record<string, Material>>({});
  const [createMaterialContext, setCreateMaterialContext] = useState<{ lineId: string; name: string } | null>(null);
  const [printOrder, setPrintOrder] = useState<LocalPurchaseOrderDetail | null>(null);
  const [printing, setPrinting] = useState(false);

  useEffect(() => {
    if (!existing) return;
    setLpoNumber(existing.lpoNumber);
    setSupplierId(existing.supplierId);
    setSupplierKnownItem({
      id: existing.supplierId,
      label: existing.supplierName,
      searchText: existing.supplierName,
      supplier: { id: existing.supplierId, name: existing.supplierName } as SupplierSelectItem['supplier'],
    });
    setOrderDate(existing.orderDate.slice(0, 10));
    setExpectedDate(existing.expectedDate?.slice(0, 10) ?? '');
    setNotes(existing.notes ?? '');
    setIncludeTax(existing.includeTax);
    setLines(ensureNextLine(existing.lines.map((line) => ({
      id: line.id,
      materialId: line.materialId,
      quantity: String(line.quantity),
      quantityUomId: line.quantityUomId ?? '',
      unitCost: String(line.unitCost),
      warehouseId: line.warehouseId,
    }))));
  }, [existing]);

  useEffect(() => {
    if (!editId && nextNumber?.lpoNumber && !lpoNumber) setLpoNumber(nextNumber.lpoNumber);
  }, [editId, nextNumber, lpoNumber]);

  const rememberMaterial = useCallback((material: Material) => {
    setMaterialsById((current) => ({ ...current, [material.id]: material }));
  }, []);

  const updateLine = (id: string, field: keyof LineItem, value: string) => {
    setLines((current) => ensureNextLine(current.map((line) => {
      if (line.id !== id) return line;
      const next = { ...line, [field]: value };
      if (field === 'materialId' && !value) {
        next.quantity = '';
        next.quantityUomId = '';
        next.unitCost = '';
        next.warehouseId = '';
      }
      if (field === 'materialId' && value) {
        const material = materialsById[value];
        if (material && !next.unitCost) next.unitCost = defaultDisplayUnitCost(material, next.quantityUomId);
        if (material?.warehouseId && !next.warehouseId) next.warehouseId = material.warehouseId;
      }
      return next;
    })));
  };

  const validLines = useMemo(
    () => lines.filter((line) => line.materialId && Number(line.quantity) > 0),
    [lines],
  );
  const taxPreview = useMemo(() => {
    if (!includeTax || hundredths == null) return null;
    const subtotalFils = epsilonToFils(validLines.reduce((sum, line) => sum + Number(line.quantity) * (Number(line.unitCost) || 0), 0));
    return hundredthsToDecimalString(vatFils(subtotalFils, hundredths));
  }, [hundredths, includeTax, validLines]);

  const download = async () => {
    const company = existing?.company ?? nextNumber?.company;
    if (!company?.name) {
      toast.error('Company details are still loading');
      return;
    }
    if (!lpoNumber.trim() || !supplierId || validLines.length === 0) {
      toast.error('Add the LPO number, supplier, and at least one item before downloading');
      return;
    }
    const previewLines = validLines.map((line, index) => {
      const material = materialsById[line.materialId];
      const savedLine = existing?.lines.find((item) => item.materialId === line.materialId);
      const quantity = Number(line.quantity);
      const unitCost = Number(line.unitCost) || 0;
      const unit = material?.materialUoms?.find((item) => item.id === line.quantityUomId)?.unitName
        || savedLine?.unit
        || material?.unit
        || '';
      return {
        id: line.id,
        lineNo: index + 1,
        materialId: line.materialId,
        materialName: material?.name || savedLine?.materialName || 'Material',
        unit,
        quantity,
        quantityUomId: line.quantityUomId || null,
        unitCost,
        warehouseId: line.warehouseId,
        warehouseName: warehouses.find((warehouse) => warehouse.id === line.warehouseId)?.name ?? '',
        orderedQty: quantity,
        receivedQty: 0,
        billedQty: savedLine?.billedQty ?? 0,
        openQty: quantity,
      };
    });
    const latestRate = await reload();
    if (latestRate == null) {
      toast.error('Could not load the VAT rate');
      return;
    }
    const subtotal = previewLines.reduce((sum, line) => sum + line.quantity * line.unitCost, 0);
    const subtotalFils = epsilonToFils(subtotal);
    const tax = includeTax ? Number(hundredthsToDecimalString(vatFils(subtotalFils, latestRate))) : 0;
    setPrintOrder({
      id: editId || 'draft',
      lpoNumber: lpoNumber.trim(),
      supplierId,
      supplierName: supplierKnownItem?.label || existing?.supplierName || '',
      orderDate,
      expectedDate: expectedDate || null,
      notes: notes.trim() || null,
      includeTax,
      taxAmount: includeTax ? tax : null,
      subtotal,
      total: subtotal + tax,
      lineCount: previewLines.length,
      filled: false,
      status: 'unprocessed',
      partReceived: false,
      editable: true,
      company,
      lines: previewLines,
    });
    setPrinting(true);
    try {
      const root = await waitForLpoPrintRoot('lpo-form-print-root');
      await downloadQuotationPdf(root, lpoNumber.trim(), '.lpo-page');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not download the PDF');
    } finally {
      setPrinting(false);
      setPrintOrder(null);
    }
  };

  const save = async () => {
    if (!canPost) {
      toast.error('You do not have permission to save a local purchase order');
      return;
    }
    if (!supplierId) {
      toast.error('Supplier is required');
      return;
    }
    if (!lpoNumber.trim()) {
      toast.error('LPO number is required');
      return;
    }
    if (validLines.length === 0) {
      toast.error('Add at least one item with material and quantity');
      return;
    }
    if (validLines.some((line) => !line.warehouseId)) {
      toast.error('Select a warehouse for each item');
      return;
    }
    if (validLines.some((line) => line.unitCost.trim() === '' || Number(line.unitCost) < 0)) {
      toast.error('Each item needs a unit cost');
      return;
    }
    const latestRate = await reload();
    if (latestRate == null) {
      toast.error('Could not load the VAT rate');
      return;
    }
    const body = {
      lpoNumber: lpoNumber.trim(),
      supplierId,
      orderDate,
      expectedDate: expectedDate || undefined,
      notes: notes.trim() || undefined,
      includeTax,
      lines: validLines.map((line) => ({
        materialId: line.materialId,
        quantity: Number(line.quantity),
        quantityUomId: line.quantityUomId || undefined,
        unitCost: Number(line.unitCost),
        warehouseId: line.warehouseId,
      })),
    };
    try {
      const saved = editId
        ? await updateOrder({ id: editId, body }).unwrap()
        : await createOrder(body).unwrap();
      toast.success(editId ? 'Local purchase order updated' : 'Local purchase order created');
      router.push(`/stock/local-purchase-orders?view=${encodeURIComponent(saved.id)}`);
    } catch (error) {
      toast.error(errorMessage(error, 'Could not save the local purchase order'));
    }
  };

  if (editId && isLoading) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (editId && existing && !existing.editable) {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-sm text-muted-foreground">This LPO has already been received. Open the view to see what arrived.</p>
        <Link href={`/stock/local-purchase-orders?view=${encodeURIComponent(existing.id)}`} className={cn(buttonVariants({ variant: 'secondary', size: 'sm' }), 'w-fit')}>
          View order
        </Link>
      </div>
    );
  }

  const busy = createState.isLoading || updateState.isLoading;

  return (
    <div className="flex w-full min-w-0 flex-col gap-5">
      <header className="flex items-start justify-between gap-4 border-b border-border pb-4">
        <div>
          <Link href="/stock/local-purchase-orders" className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            Local purchase orders
          </Link>
          <h1 className="text-xl font-semibold">{editId ? 'Edit local purchase order' : 'New local purchase order'}</h1>
        </div>
        <div className="flex gap-2">
          <button type="button" className={cn(buttonVariants({ variant: 'secondary', size: 'sm' }))} disabled={printing} onClick={() => void download()}>
            {printing ? 'Preparing…' : 'Download PDF'}
          </button>
          <button type="button" className={cn(buttonVariants({ size: 'sm' }))} disabled={busy} onClick={() => void save()}>
            {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
      </header>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <label className="block text-xs font-medium uppercase tracking-wide text-muted-foreground">
          Supplier
          <ScheduleSearchSelect<SupplierSelectItem>
            value={supplierId}
            knownItem={supplierKnownItem}
            onChange={(id) => {
              setSupplierId(id);
              if (!id) setSupplierKnownItem(null);
            }}
            onResolved={(item) => {
              if (item) setSupplierKnownItem(item);
            }}
            search={searchSuppliers}
            resolveById={resolveSupplierById}
            placeholder="Type to search supplier…"
            minCharactersToSearch={0}
            openOnFocus
            dropdownInPortal
          />
        </label>
        <label className="block text-xs font-medium uppercase tracking-wide text-muted-foreground">
          LPO number
          <input value={lpoNumber} onChange={(event) => setLpoNumber(event.target.value)} className="mt-1.5 w-full rounded-md border border-border bg-background px-3 py-2.5 text-sm" />
        </label>
        <label className="block text-xs font-medium uppercase tracking-wide text-muted-foreground">
          Order date
          <DateField required value={orderDate} onChange={(event) => setOrderDate(event.target.value)} className="mt-1.5 w-full rounded-md border border-border bg-background px-3 py-2.5 text-sm" />
        </label>
        <label className="block text-xs font-medium uppercase tracking-wide text-muted-foreground">
          Expected date
          <DateField value={expectedDate} onChange={(event) => setExpectedDate(event.target.value)} className="mt-1.5 w-full rounded-md border border-border bg-background px-3 py-2.5 text-sm" />
        </label>
        <label className="flex items-center gap-2 self-end text-sm">
          <input type="checkbox" checked={includeTax} onChange={(event) => setIncludeTax(event.target.checked)} />
          Include VAT
        </label>
        {includeTax ? (
          <p className="self-end text-sm text-muted-foreground">
            VAT {taxPreview == null ? '…' : `${formatVatPercent(hundredths ?? 0)}% · ${taxPreview}`}
          </p>
        ) : null}
      </div>
      <label className="block text-xs font-medium uppercase tracking-wide text-muted-foreground">
        Notes
        <textarea value={notes} onChange={(event) => setNotes(event.target.value)} rows={3} className="mt-1.5 w-full rounded-md border border-border bg-background px-3 py-2.5 text-sm" />
      </label>
      <GoodsReceiptLineGrid
        lines={lines}
        getMaterial={(id) => materialsById[id]}
        searchMaterials={searchMaterials}
        resolveMaterialById={resolveMaterialById}
        onMaterialResolved={(lineId, material) => {
          rememberMaterial(material);
          setLines((current) => ensureNextLine(current.map((line) => {
            if (line.id !== lineId) return line;
            return {
              ...line,
              materialId: material.id,
              unitCost: line.unitCost || defaultDisplayUnitCost(material, line.quantityUomId),
              warehouseId: line.warehouseId || material.warehouseId || '',
            };
          })));
        }}
        warehouses={warehouses.map((warehouse) => ({ id: warehouse.id, name: warehouse.name }))}
        emptyMessage="Add a material item"
        onUpdateLine={updateLine}
        canCreateMaterial={canPost}
        onRequestCreateMaterial={(lineId, name) => setCreateMaterialContext({ lineId, name })}
      />
      {createMaterialContext ? (
        <QuickCreateMaterialModal
          isOpen
          defaultName={createMaterialContext.name}
          warehouses={warehouses.map((warehouse) => ({ id: warehouse.id, name: warehouse.name }))}
          onClose={() => setCreateMaterialContext(null)}
          onCreated={(material) => {
            rememberMaterial(material);
            updateLine(createMaterialContext.lineId, 'materialId', material.id);
            setCreateMaterialContext(null);
          }}
        />
      ) : null}
      <LpoPdfHost order={printOrder} rootId="lpo-form-print-root" />
    </div>
  );
}
