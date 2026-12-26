'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/shadcn/alert';
import { Button, buttonVariants } from '@/components/ui/shadcn/button';
import ScheduleSearchSelect from '@/components/hr/ScheduleSearchSelect';
import GoodsReceiptLineGrid from '@/components/stock/GoodsReceiptLineGrid';
import SearchSelect from '@/components/ui/SearchSelect';
import QuickCreateMaterialModal from '@/components/stock/QuickCreateMaterialModal';
import Modal from '@/components/ui/Modal';
import { ReceiptCorrectionHistoryPanel } from '@/components/stock/ReceiptCorrectionHistoryPanel';
import {
  usePagedMaterialSearch,
  usePagedSupplierSearch,
  type SupplierSelectItem,
} from '@/lib/stock/pagedSelectSearch';
import { useSession } from 'next-auth/react';
import toast from 'react-hot-toast';
import { initialBillQty, markReceiptLineAgainstLpo, raisedBillQty } from '@/lib/stock/lpoBalance';
import {
  useAddBatchTransactionMutation,
  useCorrectReceiptLinesMutation,
  useDeleteReceiptEntryMutation,
  useGetLocalPurchaseOrderQuery,
  useGetOpenLocalPurchaseOrdersQuery,
  useGetReceiptEntryQuery,
  useGetWarehousesQuery,
  type LocalPurchaseOrderDetail,
  type Material,
} from '@/store/hooks';
import type { ReceiptEntry } from '@/store/api/endpoints/receipts';
import {
  convertLineQuantity,
  convertLineUnitCost,
  defaultDisplayUnitCost,
} from '@/lib/stock/uomLineDisplay';
import { tradeUom } from '@/lib/materials/materialUnits';
import { filsToDecimalString } from '@/lib/accounting/rules';
import { useVatRate } from '@/lib/accounting/useVatRate';
import { formatVatPercent, pricedSubtotalFils, vatFils } from '@/lib/accounting/vatRate';
import { documentDateProblem, EARLIER_OR_TODAY_MESSAGE } from '@/lib/documents/documentDateLimit';
import { dubaiTodayYmd } from '@/lib/hr/payroll/calendar';
import { cn } from '@/lib/utils';
import { formatDate } from '@/lib/utils/formatters';

import { DateField } from '@/components/ui/DateField';
interface LineItem {
  id: string;
  batchId: string;
  materialId: string;
  quantity: string;
  billQuantity: string;
  quantityUomId: string;
  unitCost: string;
  warehouseId: string;
  originalQuantity: string;
  originalUnitCost: string;
  quantityConsumed: number;
}

const MIN_VISIBLE_ROWS = 5;
const MIN_EMPTY_ROWS = 3;

function formatReceiptDate(value: Date | string | null | undefined) {
  return formatDate(value);
}

function ReceiptReadOnlyView({ entry, showCancelled }: { entry: ReceiptEntry; showCancelled: boolean }) {
  const billAmount = entry.billAmount ?? entry.totalValue;

  return (
    <div className="flex w-full min-w-0 flex-col gap-5">
      <header className="flex w-full min-w-0 flex-col gap-4 border-b border-border pb-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Receiving ledger</p>
          <h1 className="text-xl font-semibold tracking-tight text-foreground">{entry.receiptNumber}</h1>
          <p className="text-sm text-muted-foreground">
            {entry.supplier || 'No supplier linked'}
            {entry.receivedDate ? ` · ${formatReceiptDate(entry.receivedDate)}` : ''}
          </p>
        </div>
        <Link href="/stock/goods-receipt" className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }), 'w-fit')}>
          Back to history
        </Link>
      </header>

      {showCancelled ? (
        <Alert>
          <AlertTitle>Receipt cancelled</AlertTitle>
          <AlertDescription>
            This receipt was cancelled
            {entry.cancelledAt ? ` on ${formatReceiptDate(entry.cancelledAt)}` : ''} and can no longer be edited.
            {entry.cancellationReason ? ` Reason: ${entry.cancellationReason}` : ''}
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="grid gap-3 text-sm sm:grid-cols-3">
        <div className="rounded-xl border border-border bg-muted/40 px-4 py-3">
          <p className="text-xs uppercase tracking-wide text-muted-foreground">LPO</p>
          <p className="mt-1 font-medium text-foreground">{entry.lpoNumber || '—'}</p>
        </div>
        <div className="rounded-xl border border-border bg-muted/40 px-4 py-3">
          <p className="text-xs uppercase tracking-wide text-muted-foreground">Invoice</p>
          <p className="mt-1 font-medium text-foreground">{entry.supplierInvoiceNumber || '—'}</p>
        </div>
        <div className="rounded-xl border border-border bg-muted/40 px-4 py-3">
          <p className="text-xs uppercase tracking-wide text-muted-foreground">Bill amount</p>
          <p className="mt-1 font-medium text-foreground">AED {billAmount.toFixed(2)}</p>
        </div>
      </div>

      {entry.notes ? (
        <div className="rounded-xl border border-border bg-muted/40 px-4 py-3">
          <p className="text-xs uppercase tracking-wide text-muted-foreground">Notes</p>
          <p className="mt-1 text-sm text-foreground">{entry.notes}</p>
        </div>
      ) : null}

      <div className="space-y-2">
        <p className="text-sm font-medium text-foreground">Line items</p>
        {entry.materials.map((material, index) => (
          <div
            key={`${material.materialId}-${material.batchId ?? index}`}
            className="rounded-xl border border-border bg-card px-4 py-3"
          >
            <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <p className="font-medium text-foreground">{material.materialName}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Batch {material.batchNumber || '—'}
                  {material.warehouseName ? ` · ${material.warehouseName}` : ''}
                </p>
              </div>
              <div className="text-left sm:text-right">
                <p className="font-mono text-sm font-semibold text-foreground">
                  {material.displayQuantity ?? material.quantityReceived} {material.displayUnit || material.unit}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  AED {(material.displayUnitCost ?? material.unitCost).toFixed(2)} / {material.displayUnit || material.unit}
                </p>
              </div>
            </div>
            <div className="mt-3 flex items-center justify-between border-t border-border pt-3 text-xs">
              <span className="text-muted-foreground">
                Available after receipt: {material.quantityAvailable.toFixed(3)}
              </span>
              <span className="font-medium text-foreground">AED {material.totalCost.toFixed(2)}</span>
            </div>
          </div>
        ))}
      </div>

      <ReceiptCorrectionHistoryPanel receiptNumber={entry.receiptNumber} />
    </div>
  );
}

function uid() {
  return Math.random().toString(36).slice(2, 9);
}

function buildDraftReceiptNumber() {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const rand = Math.floor(Math.random() * 900 + 100);
  return `GRN-${yyyy}${mm}${dd}-${rand}`;
}

function emptyLine(): LineItem {
  return {
    id: uid(),
    batchId: '',
    materialId: '',
    quantity: '',
    billQuantity: '',
    quantityUomId: '',
    unitCost: '',
    warehouseId: '',
    originalQuantity: '',
    originalUnitCost: '',
    quantityConsumed: 0,
  };
}

function isLineEmpty(line: LineItem) {
  return !line.materialId && !line.quantity && !line.billQuantity && !line.quantityUomId && !line.unitCost;
}

function normalizeLines(lines: LineItem[], keepFixedRows = false) {
  const nonEmptyLines = lines.filter((line) => !isLineEmpty(line));
  if (keepFixedRows) return nonEmptyLines;
  const requiredEmptyRows = Math.max(MIN_EMPTY_ROWS, MIN_VISIBLE_ROWS - nonEmptyLines.length);
  return [...nonEmptyLines, ...Array.from({ length: requiredEmptyRows }, () => emptyLine())];
}

function extractErrorMessage(error: unknown, fallback: string) {
  if (
    typeof error === 'object' &&
    error !== null &&
    'data' in error &&
    typeof (error as { data?: unknown }).data === 'object' &&
    (error as { data?: { error?: unknown } }).data?.error &&
    typeof (error as { data?: { error?: unknown } }).data?.error === 'string'
  ) {
    return (error as { data: { error: string } }).data.error;
  }

  return fallback;
}

function sectionHeadingClassName() {
  return 'text-sm font-semibold uppercase tracking-wide text-muted-foreground';
}

function ReceiptEditor({
  initialReceiptNumber,
  initialSupplierName,
  initialLpoNumber,
  initialLocalPurchaseOrderId = '',
  initialSupplierInvoiceNumber,
  initialDate,
  initialNotes,
  initialLines,
  isEditMode,
  editReceiptNumber,
  isCorrectionMode = false,
}: {
  initialReceiptNumber: string;
  initialSupplierName: string;
  initialLpoNumber: string;
  initialLocalPurchaseOrderId?: string;
  initialSupplierInvoiceNumber: string;
  initialDate: string;
  initialNotes: string;
  initialLines: LineItem[];
  isEditMode: boolean;
  editReceiptNumber: string | null;
  isCorrectionMode?: boolean;
}) {
  const router = useRouter();
  const { data: session } = useSession();
  const { search: searchMaterials, resolveById: resolveMaterialById } = usePagedMaterialSearch();
  const { search: searchSuppliers, resolveById: resolveSupplierById, resolveByName: resolveSupplierByName } =
    usePagedSupplierSearch();
  const { data: warehouses = [] } = useGetWarehousesQuery();
  const [addBatchTransaction] = useAddBatchTransactionMutation();
  const [deleteReceiptEntry] = useDeleteReceiptEntryMutation();
  const [correctReceiptLines] = useCorrectReceiptLinesMutation();

  const [lines, setLines] = useState<LineItem[]>(() =>
    isCorrectionMode
      ? initialLines
      : normalizeLines(initialLines.length > 0 ? initialLines : [emptyLine()])
  );
  const [receiptNumber] = useState(initialReceiptNumber);
  const [supplierId, setSupplierId] = useState('');
  const [supplierKnownItem, setSupplierKnownItem] = useState<SupplierSelectItem | null>(null);
  const [lpoNumber, setLpoNumber] = useState(initialLpoNumber);
  const [localPurchaseOrderId, setLocalPurchaseOrderId] = useState(initialLocalPurchaseOrderId);
  /** An LPO picked while items are already on the receipt waits here until the user confirms. */
  const [pendingLpoId, setPendingLpoId] = useState<string | null>(null);
  const [lpoPickVersion, setLpoPickVersion] = useState(0);
  const pickLpo = (id: string) => {
    setLocalPurchaseOrderId(id);
    setLpoPickVersion((version) => version + 1);
    if (!id) setLpoNumber('');
  };
  const [filledLpoNotice, setFilledLpoNotice] = useState(false);
  const appliedLpoKey = useRef<string | null>(null);
  const [supplierInvoiceNumber, setSupplierInvoiceNumber] = useState(initialSupplierInvoiceNumber);
  const [date, setDate] = useState(initialDate);
  const [notes, setNotes] = useState(initialNotes);
  const [correctionReason, setCorrectionReason] = useState('');
  const [includeTax, setIncludeTax] = useState(true);
  const { hundredths, reload } = useVatRate();
  const [submitting, setSubmitting] = useState(false);
  const { data: openPurchaseOrders = [] } = useGetOpenLocalPurchaseOrdersQuery(undefined, { skip: isCorrectionMode });
  const { data: selectedPurchaseOrder } = useGetLocalPurchaseOrderQuery(
    { id: localPurchaseOrderId, excludeReceipt: editReceiptNumber ?? undefined },
    { skip: !localPurchaseOrderId || isCorrectionMode },
  );
  const [materialsById, setMaterialsById] = useState<Record<string, Material>>({});
  const [createMaterialContext, setCreateMaterialContext] = useState<{ lineId: string; name: string } | null>(
    null
  );

  const perms = (session?.user?.permissions ?? []) as string[];
  const isSA = session?.user?.isSuperAdmin ?? false;
  const canPost = isSA || perms.includes('transaction.stock_in');
  const canCreateMaterial = isSA || perms.includes('material.create');
  const showWarehouseColumn = true;

  const getMaterial = useCallback((id: string) => materialsById[id], [materialsById]);

  const rememberMaterial = useCallback((material: Material) => {
    setMaterialsById((prev) => (prev[material.id] === material ? prev : { ...prev, [material.id]: material }));
  }, []);

  const applyPurchaseOrder = useCallback((order: LocalPurchaseOrderDetail) => {
    setLpoNumber(order.lpoNumber);
    setSupplierId(order.supplierId);
    setSupplierKnownItem({
      id: order.supplierId,
      label: order.supplierName,
      searchText: order.supplierName,
      supplier: { id: order.supplierId, name: order.supplierName } as SupplierSelectItem['supplier'],
    });
    const openLines = order.lines.filter((line) => line.openQty > 0.0005);
    setLines(normalizeLines(openLines.map((line) => ({
      id: uid(),
      batchId: '',
      materialId: line.materialId,
      quantity: String(line.openQty),
      billQuantity: String(initialBillQty(line.orderedQty, line.billedQty ?? 0)),
      quantityUomId: line.quantityUomId ?? '',
      unitCost: String(line.unitCost),
      warehouseId: line.warehouseId,
      originalQuantity: String(line.openQty),
      originalUnitCost: String(line.unitCost),
      quantityConsumed: 0,
    }))));
  }, []);

  useEffect(() => {
    if (!selectedPurchaseOrder || isCorrectionMode) return;
    const key = `${selectedPurchaseOrder.id}:${lpoPickVersion}`;
    if (appliedLpoKey.current === key) return;
    appliedLpoKey.current = key;
    if (isEditMode && lpoPickVersion === 0) {
      setLpoNumber(selectedPurchaseOrder.lpoNumber);
      setSupplierId(selectedPurchaseOrder.supplierId);
      setSupplierKnownItem({
        id: selectedPurchaseOrder.supplierId,
        label: selectedPurchaseOrder.supplierName,
        searchText: selectedPurchaseOrder.supplierName,
        supplier: { id: selectedPurchaseOrder.supplierId, name: selectedPurchaseOrder.supplierName } as SupplierSelectItem['supplier'],
      });
      return;
    }
    if (selectedPurchaseOrder.filled) {
      toast.error('Nothing is left to receive on this LPO');
      setFilledLpoNotice(true);
      setLocalPurchaseOrderId('');
      setLpoNumber('');
      return;
    }
    applyPurchaseOrder(selectedPurchaseOrder);
  }, [applyPurchaseOrder, isCorrectionMode, isEditMode, lpoPickVersion, selectedPurchaseOrder]);

  useEffect(() => {
    const ids = [...new Set(initialLines.map((line) => line.materialId).filter(Boolean))];
    if (ids.length === 0) return;

    let cancelled = false;
    void Promise.all(ids.map((id) => resolveMaterialById(id))).then((items) => {
      if (cancelled) return;
      const next: Record<string, Material> = {};
      for (const item of items) {
        if (item) next[item.material.id] = item.material;
      }
      if (Object.keys(next).length > 0) {
        setMaterialsById((prev) => ({ ...prev, ...next }));
      }
    });

    return () => {
      cancelled = true;
    };
  }, [initialLines, resolveMaterialById]);

  useEffect(() => {
    if (!initialSupplierName.trim()) return;

    let cancelled = false;
    void resolveSupplierByName(initialSupplierName).then((item) => {
      if (cancelled || !item) return;
      setSupplierId(item.id);
      setSupplierKnownItem(item);
    });

    return () => {
      cancelled = true;
    };
  }, [initialSupplierName, resolveSupplierByName]);

  const getSupplierName = () => supplierKnownItem?.label ?? '';

  const applyMaterialDefaults = (line: LineItem, material: Material): LineItem => {
    // A unit already chosen for this material stays; a new material starts in the unit it is bought in.
    const quantityUomId = material.materialUoms?.some((uom) => uom.id === line.quantityUomId)
      ? line.quantityUomId
      : tradeUom(material, 'buying')?.id ?? '';
    return {
      ...line,
      materialId: material.id,
      quantityUomId,
      unitCost: line.unitCost || defaultDisplayUnitCost(material, quantityUomId),
      warehouseId:
        material.warehouseId && warehouses.some((warehouse) => warehouse.id === material.warehouseId)
          ? material.warehouseId
          : line.warehouseId,
    };
  };

  const handleMaterialResolved = useCallback(
    (lineId: string, material: Material) => {
      rememberMaterial(material);
      setLines((prev) =>
        normalizeLines(
          prev.map((line) => (line.id === lineId ? applyMaterialDefaults(line, material) : line))
        )
      );
    },
    [rememberMaterial, warehouses]
  );

  const handleRequestCreateMaterial = useCallback((lineId: string, suggestedName: string) => {
    setCreateMaterialContext({ lineId, name: suggestedName });
  }, []);

  const handleQuickCreateMaterial = useCallback(
    (material: Material) => {
      if (!createMaterialContext) return;
      handleMaterialResolved(createMaterialContext.lineId, material);
      setCreateMaterialContext(null);
    },
    [createMaterialContext, handleMaterialResolved]
  );

  const updateLine = (id: string, field: keyof LineItem, value: string) => {
    if (isCorrectionMode && field !== 'quantity' && field !== 'unitCost') return;
    setLines((prev) =>
      normalizeLines(
        prev.map((line) => {
          if (line.id !== id) return line;
          const updated = { ...line, [field]: value };

          if (field === 'materialId') {
            if (!value) {
              updated.quantity = '';
              updated.billQuantity = '';
              updated.quantityUomId = '';
              updated.unitCost = '';
              updated.warehouseId = '';
            } else {
              const material = getMaterial(value);
              if (material) {
                return applyMaterialDefaults(updated, material);
              }
            }
          }

          if (field === 'quantityUomId') {
            const material = getMaterial(line.materialId);
            if (material) {
              updated.unitCost = convertLineUnitCost(
                line.unitCost,
                material,
                line.quantityUomId,
                value
              );
              updated.quantity = convertLineQuantity(
                line.quantity,
                material,
                line.quantityUomId,
                value
              );
              updated.billQuantity = convertLineQuantity(
                line.billQuantity,
                material,
                line.quantityUomId,
                value
              );
            }
          }

          if (field === 'quantity') {
            const orderLine = selectedPurchaseOrder?.lines.find((item) => item.materialId === line.materialId);
            updated.billQuantity = String(raisedBillQty({
              previouslyReceived: orderLine?.receivedQty ?? 0,
              previouslyBilled: orderLine?.billedQty ?? 0,
              receivedQty: parseFloat(value) || 0,
            }));
          }

          return updated;
        }),
        isCorrectionMode
      )
    );
  };

  const lineTotal = (line: LineItem) => {
    const quantity = parseFloat(line.billQuantity) || 0;
    const unitCost = parseFloat(line.unitCost) || 0;
    return quantity * unitCost;
  };

  const validLines = useMemo(
    () => lines.filter((line) => line.materialId && ((parseFloat(line.quantity) || 0) > 0 || (parseFloat(line.billQuantity) || 0) > 0)),
    [lines]
  );

  const duplicateMaterials = useMemo(
    () =>
      validLines
        .map((line) => line.materialId)
        .filter((id, index, array) => array.indexOf(id) !== index),
    [validLines]
  );

  const lineMarks = useMemo(() => {
    if (!localPurchaseOrderId || !selectedPurchaseOrder || selectedPurchaseOrder.id !== localPurchaseOrderId) return {};
    const marks: Record<string, { qty?: boolean; short?: boolean; unitCost?: boolean; uom?: boolean; extra?: boolean; hint?: string }> = {};
    for (const line of validLines) {
      const orderLine = selectedPurchaseOrder.lines.find((item) => item.materialId === line.materialId);
      const mark = markReceiptLineAgainstLpo({
        materialId: line.materialId,
        quantity: Number(line.quantity),
        unitCost: Number(line.unitCost),
        quantityUomId: line.quantityUomId,
        orderLine: orderLine
          ? { openQty: orderLine.openQty, unitCost: orderLine.unitCost, quantityUomId: orderLine.quantityUomId }
          : null,
      });
      marks[line.id] = {
        ...mark,
        hint: orderLine
          ? `Ordered ${orderLine.orderedQty} · received ${orderLine.receivedQty} · billed ${orderLine.billedQty ?? orderLine.receivedQty} · open ${orderLine.openQty}`
          : 'Not on this LPO',
      };
    }
    return marks;
  }, [localPurchaseOrderId, selectedPurchaseOrder, validLines]);

  const missingPurchaseOrderLines = useMemo(() => {
    if (!localPurchaseOrderId || !selectedPurchaseOrder || selectedPurchaseOrder.id !== localPurchaseOrderId) return [];
    return selectedPurchaseOrder.lines.filter(
      (line) => line.openQty > 0.0005 && !validLines.some((item) => item.materialId === line.materialId),
    );
  }, [localPurchaseOrderId, selectedPurchaseOrder, validLines]);

  const subtotalFils = useMemo(
    () => pricedSubtotalFils(lines.map((line) => lineTotal(line))),
    [lines]
  );
  const taxFils = includeTax && hundredths != null ? vatFils(subtotalFils, hundredths) : 0;
  const taxAmount = Number(filsToDecimalString(taxFils));
  const billAmount = Number(filsToDecimalString(subtotalFils + taxFils));
  const totalQtyLines = validLines.length;
  const totalUnits = useMemo(
    () => validLines.reduce((sum, line) => sum + (parseFloat(line.quantity) || 0), 0),
    [validLines]
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (isCorrectionMode) {
      await handleCorrectionSubmit();
      return;
    }

    if (!canPost) {
      toast.error('You do not have permission to post receipts');
      return;
    }
    const dateProblem = documentDateProblem(date, dubaiTodayYmd(), EARLIER_OR_TODAY_MESSAGE);
    if (dateProblem) {
      toast.error(dateProblem);
      return;
    }

    if (validLines.length === 0) {
      toast.error('Add at least one item with a received or billed quantity');
      return;
    }

    const normalizedReceiptNumber = receiptNumber.trim();
    if (!normalizedReceiptNumber) {
      toast.error('Receipt number is required');
      return;
    }

    const normalizedSupplierInvoiceNumber = supplierInvoiceNumber.trim();
    const hasSupplier = Boolean(supplierId.trim());
    if (!hasSupplier && !normalizedSupplierInvoiceNumber) {
      toast.error('Supplier and supplier invoice number are required before posting.');
      return;
    }
    if (!hasSupplier) {
      toast.error('Supplier is required. Search and select a supplier before posting.');
      return;
    }
    if (!normalizedSupplierInvoiceNumber) {
      toast.error('Supplier invoice number is required. Enter the vendor invoice reference.');
      return;
    }

    if (duplicateMaterials.length > 0) {
      toast.error('Duplicate materials found. Merge them into one row.');
      return;
    }
    if (validLines.some((line) => (parseFloat(line.quantity) || 0) > 0 && !line.warehouseId)) {
      toast.error('Select a warehouse for each item');
      return;
    }
    if (validLines.some((line) => (parseFloat(line.billQuantity) || 0) > 0 && !(parseFloat(line.unitCost) > 0))) {
      toast.error('Enter a unit cost for each billed quantity');
      return;
    }

    setSubmitting(true);

    try {
      const latestRate = await reload();
      if (latestRate == null) {
        toast.error('Could not load the VAT rate');
        return;
      }
      if (isEditMode && editReceiptNumber) {
        await deleteReceiptEntry(editReceiptNumber).unwrap();
      }

      await addBatchTransaction({
        type: 'STOCK_IN',
        receiptNumber: normalizedReceiptNumber,
        supplier: getSupplierName() || undefined,
        supplierId: supplierId || undefined,
        lpoNumber: lpoNumber.trim() || undefined,
        localPurchaseOrderId: localPurchaseOrderId || undefined,
        supplierInvoiceNumber: normalizedSupplierInvoiceNumber,
        notes: notes || undefined,
        date,
        billAmount,
        includeTax,
        taxAmount,
        lines: validLines.map((line) => ({
          materialId: line.materialId,
          quantity: parseFloat(line.quantity) || 0,
          billQuantity: parseFloat(line.billQuantity) || 0,
          quantityUomId: line.quantityUomId.trim() || undefined,
          unitCost: line.unitCost ? parseFloat(line.unitCost) : undefined,
          warehouseId: line.warehouseId || undefined,
        })),
        materialUpdates: validLines
          .filter((line) => line.unitCost)
          .map((line) => ({
            materialId: line.materialId,
            unitCost: parseFloat(line.unitCost),
            quantityUomId: line.quantityUomId.trim() || undefined,
          })),
      }).unwrap();

      toast.success(
        isEditMode
          ? `Receipt updated. ${validLines.length} item(s) processed`
          : `Receipt posted. ${validLines.length} item(s) received`
      );
      router.push('/stock/goods-receipt');
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, 'Submission failed'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleCorrectionSubmit = async () => {
    if (!editReceiptNumber) return;

    const reason = correctionReason.trim();
    if (reason.length < 3) {
      toast.error('Correction reason is required');
      return;
    }

    const changedLines = validLines
      .filter((line) => line.batchId)
      .filter((line) => {
        const quantity = parseFloat(line.quantity);
        const unitCost = parseFloat(line.unitCost);
        const originalQuantity = parseFloat(line.originalQuantity);
        const originalUnitCost = parseFloat(line.originalUnitCost);
        return (
          Math.abs(quantity - originalQuantity) > 0.0005 ||
          Math.abs(unitCost - originalUnitCost) > 0.0005
        );
      })
      .map((line) => ({
        batchId: line.batchId,
        quantityReceived: parseFloat(line.quantity),
        unitCost: parseFloat(line.unitCost),
        displayQuantity: parseFloat(line.quantity),
        displayUnitCost: parseFloat(line.unitCost),
      }));

    if (changedLines.length === 0) {
      toast.error('Change at least one item quantity or unit cost');
      return;
    }

    setSubmitting(true);
    try {
      await correctReceiptLines({
        receiptNumber: editReceiptNumber,
        reason,
        lines: changedLines,
      }).unwrap();
      toast.success('Correction request submitted for approval. Stock will update after approval.');
      router.push('/stock/goods-receipt');
    } catch (error: unknown) {
      toast.error(extractErrorMessage(error, 'Failed to submit correction request'));
    } finally {
      setSubmitting(false);
    }
  };

  if (filledLpoNotice) {
    return (
      <div className="flex flex-col gap-3">
        <Alert>
          <AlertTitle>This LPO is already filled</AlertTitle>
          <AlertDescription>Every line has been received. Open a receipt that already used it to reprint the order.</AlertDescription>
        </Alert>
        <Link href="/stock/goods-receipt" className={cn(buttonVariants({ variant: 'secondary', size: 'sm' }), 'w-fit')}>
          Back to goods receipt
        </Link>
      </div>
    );
  }

  return (
    <div className="flex w-full min-w-0 flex-col gap-5">
      {isCorrectionMode ? (
        <Alert>
          <AlertTitle>Request receipt item correction</AlertTitle>
          <AlertDescription>
            Material from this bill has already been consumed. Update quantity or unit cost in the item table, then
            submit a correction request. Stock and job costs change only after an approver accepts the request.
          </AlertDescription>
        </Alert>
      ) : null}

      <header className="flex w-full min-w-0 flex-col gap-4 border-b border-border pb-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          <Link
            href="/stock/goods-receipt"
            className={cn(buttonVariants({ variant: 'link', size: 'sm' }), 'h-auto p-0 text-xs font-medium uppercase tracking-wide')}
          >
            Receiving ledger
          </Link>
          <h1 className="text-xl font-semibold tracking-tight text-foreground">
            {isCorrectionMode ? 'Request correction' : isEditMode ? 'Edit goods receipt' : 'Receive stock'}
          </h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            {isCorrectionMode
              ? 'Submit qty/unit-cost changes for approval. Nothing hits stock until an approver confirms.'
              : isEditMode
                ? 'Adjust the receipt header, quantities, and costs before reposting inventory.'
                : 'Build one receipt with all incoming items, then post stock and cost updates together.'}
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap gap-2">
          <Link href="/stock/goods-receipt" className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }))}>
            Back to history
          </Link>
          {!isCorrectionMode ? (
            <Button type="submit" form="goods-receipt-receive-form" size="sm" disabled={submitting}>
              {submitting ? 'Posting…' : isEditMode ? 'Update receipt' : 'Post receipt'}
            </Button>
          ) : (
            <Button type="submit" form="goods-receipt-receive-form" size="sm" disabled={submitting}>
              {submitting ? 'Submitting…' : 'Submit for approval'}
            </Button>
          )}
        </div>
      </header>

      <form
        id="goods-receipt-receive-form"
        onSubmit={handleSubmit}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.defaultPrevented) {
            const target = e.target as HTMLElement;
            if (target.tagName !== 'TEXTAREA') {
              e.preventDefault();
            }
          }
        }}
        className="flex flex-col gap-0 overflow-x-auto rounded-lg border border-border bg-card pb-8 shadow-sm sm:pb-10"
      >
        <fieldset disabled={isCorrectionMode} className="min-w-0 border-0 p-0 m-0">
        <div className="border-b border-border p-4 sm:p-5">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
            <div>
              <label className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Supplier / vendor <span className="text-destructive">*</span>
              </label>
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
                minCharactersToSearch={1}
                dropdownInPortal
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-muted-foreground">
                LPO number
              </label>
              <SearchSelect
                items={[
                  ...openPurchaseOrders.map((order) => ({
                    id: order.id,
                    label: order.lpoNumber,
                    searchText: `${order.lpoNumber} ${order.supplierName}`,
                  })),
                  ...(selectedPurchaseOrder && !openPurchaseOrders.some((order) => order.id === selectedPurchaseOrder.id)
                    ? [{
                        id: selectedPurchaseOrder.id,
                        label: selectedPurchaseOrder.lpoNumber,
                        searchText: `${selectedPurchaseOrder.lpoNumber} ${selectedPurchaseOrder.supplierName}`,
                      }]
                    : []),
                ]}
                value={localPurchaseOrderId}
                onChange={(id) => {
                  if (id === localPurchaseOrderId) return;
                  const hasLines = lines.some((line) => line.materialId);
                  if (hasLines && id) {
                    setPendingLpoId(id);
                    return;
                  }
                  pickLpo(id);
                }}
                placeholder="Search LPO number or supplier"
                openOnFocus
                minCharactersToSearch={0}
                dropdownInPortal
                allowClearButton
              />
              {!localPurchaseOrderId && lpoNumber ? (
                <p className="mt-1 text-xs text-muted-foreground">Saved reference: {lpoNumber}</p>
              ) : null}
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Supplier invoice number <span className="text-destructive">*</span>
              </label>
              <input
                value={supplierInvoiceNumber}
                onChange={(e) => setSupplierInvoiceNumber(e.target.value)}
                required
                placeholder="Vendor invoice reference"
                className="w-full rounded-md border border-border bg-background px-3 py-2.5 text-sm text-foreground shadow-sm focus:outline-none focus:ring-2 focus:ring-ring"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Receipt date
              </label>
              <DateField
                required
                max={dubaiTodayYmd()}
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full rounded-md border border-border bg-background px-3 py-2.5 text-sm text-foreground shadow-sm focus:outline-none focus:ring-2 focus:ring-ring"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Receipt No.
              </label>
              <input
                value={receiptNumber}
                readOnly
                disabled
                className="w-full rounded-md border border-border bg-muted/40 px-3 py-2.5 font-mono text-sm text-foreground shadow-sm disabled:cursor-not-allowed disabled:opacity-100"
              />
            </div>

            <div className="sm:col-span-2 xl:col-span-3">
              <label className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Notes / remarks
              </label>
              <input
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Optional comments, bill reference, or receiving note"
                className="w-full rounded-md border border-border bg-background px-3 py-2.5 text-sm text-foreground shadow-sm focus:outline-none focus:ring-2 focus:ring-ring"
              />
            </div>
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            {totalQtyLines} active item{totalQtyLines === 1 ? '' : 's'} · {totalUnits.toFixed(2)} total quantity · draft
            rows stay ready while you work
          </p>
        </div>
        </fieldset>

        {missingPurchaseOrderLines.length > 0 ? (
          <div className="border-b border-amber-300 bg-amber-500/10 px-5 py-3 text-sm">
            <p className="font-medium">Not included from the LPO this time</p>
            <ul className="mt-1 list-disc pl-5">
              {missingPurchaseOrderLines.map((line) => (
                <li key={line.id} className="underline decoration-amber-600">
                  {line.materialName}: ordered {line.orderedQty}, already received {line.receivedQty}, still open {line.openQty}
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <GoodsReceiptLineGrid
          lines={lines}
          getMaterial={getMaterial}
          searchMaterials={searchMaterials}
          resolveMaterialById={resolveMaterialById}
          onMaterialResolved={handleMaterialResolved}
          warehouses={warehouses}
          showWarehouseColumn={showWarehouseColumn}
          showBillQuantity
          quantityLabel="Received QTY"
          emptyMessage="No receipt items yet. Search for a material on the first row to start."
          duplicateMaterialIds={duplicateMaterials}
          lineMarks={lineMarks}
          onUpdateLine={updateLine}
          canCreateMaterial={canCreateMaterial && !isCorrectionMode}
          onRequestCreateMaterial={handleRequestCreateMaterial}
          correctionMode={isCorrectionMode}
        />

        {isCorrectionMode ? (
          <div className="border-t border-border px-5 py-4">
            <label className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Correction reason
            </label>
            <textarea
              value={correctionReason}
              onChange={(event) => setCorrectionReason(event.target.value)}
              rows={3}
              placeholder="Required reason for correcting this receipt"
              className="w-full rounded-md border border-border bg-background px-3 py-2.5 text-sm text-foreground shadow-sm focus:outline-none focus:ring-2 focus:ring-ring"
            />
          </div>
        ) : null}

        <QuickCreateMaterialModal
          isOpen={createMaterialContext !== null}
          defaultName={createMaterialContext?.name ?? ''}
          warehouses={warehouses}
          onClose={() => setCreateMaterialContext(null)}
          onCreated={handleQuickCreateMaterial}
        />

        <div className="border-t border-border">
          <div className="border-b border-border px-5 py-3">
            <h2 className={sectionHeadingClassName()}>Posting summary</h2>
          </div>

          <fieldset disabled={isCorrectionMode} className="min-w-0 border-0 p-0 m-0">
          <div className="grid gap-3 p-4 md:grid-cols-[1fr_auto] md:items-start">
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-lg border border-border bg-muted/30 px-3 py-2.5">
                  <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Subtotal</p>
                  <p className="mt-1 text-sm font-medium text-foreground">AED {filsToDecimalString(subtotalFils)}</p>
                </div>

                <label className="flex items-start gap-3 rounded-lg border border-border bg-muted/30 px-3 py-2.5">
                  <input
                    type="checkbox"
                    checked={includeTax}
                    onChange={(e) => setIncludeTax(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-border text-primary focus:ring-ring"
                  />
                  <span>
                    <span className="block text-sm font-medium text-foreground">Include VAT</span>
                    <span className="mt-1 block text-xs text-muted-foreground">
                      {hundredths == null
                        ? 'Loading the VAT rate.'
                        : includeTax
                          ? `Added at ${formatVatPercent(hundredths)}%.`
                          : 'Left off this bill.'}
                    </span>
                  </span>
                </label>

                <div className="rounded-lg border border-primary/30 bg-primary/5 px-4 py-2.5">
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-muted-foreground">Tax</span>
                    <span className="font-mono text-foreground">AED {filsToDecimalString(taxFils)}</span>
                  </div>
                  <div className="mt-2 flex items-center justify-between border-t border-border pt-2">
                    <span className="font-medium text-foreground">Bill amount</span>
                    <span className="font-mono text-lg font-semibold text-primary">AED {filsToDecimalString(subtotalFils + taxFils)}</span>
                  </div>
                </div>
              </div>

              <div className="flex flex-col gap-2 md:min-w-40">
                {!isCorrectionMode ? (
                  <Button type="submit" size="sm" disabled={submitting || !canPost || hundredths == null}>
                    {submitting ? 'Posting…' : isEditMode ? 'Update receipt' : 'Post receipt'}
                  </Button>
                ) : (
                  <Button type="submit" size="sm" disabled={submitting}>
                    {submitting ? 'Submitting…' : 'Submit for approval'}
                  </Button>
                )}
                <Link
                  href="/stock/goods-receipt"
                  className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'w-full justify-center')}
                >
                  Cancel
                </Link>
              </div>
            </div>
          </fieldset>
        </div>
      </form>
      {isEditMode && editReceiptNumber ? (
        <ReceiptCorrectionHistoryPanel receiptNumber={editReceiptNumber} />
      ) : null}
      <Modal
        isOpen={Boolean(pendingLpoId)}
        onClose={() => setPendingLpoId(null)}
        title="Replace the items with this LPO?"
        size="sm"
        actions={(
          <>
            <Button type="button" variant="outline" onClick={() => setPendingLpoId(null)}>Cancel</Button>
            <Button
              type="button"
              onClick={() => {
                const id = pendingLpoId;
                setPendingLpoId(null);
                if (id) pickLpo(id);
              }}
            >
              Replace
            </Button>
          </>
        )}
      >
        <p className="text-sm text-foreground">The items already on this receipt will be replaced.</p>
      </Modal>
    </div>
  );
}

export default function ReceiveStockPage() {
  const searchParams = useSearchParams();

  const viewReceiptNumber = searchParams.get('view')?.trim() || '';
  const editReceiptNumber = viewReceiptNumber ? '' : searchParams.get('edit')?.trim() || '';
  const loadedReceiptNumber = viewReceiptNumber || editReceiptNumber;
  const isViewMode = Boolean(viewReceiptNumber);
  const isEditMode = Boolean(editReceiptNumber);
  const { data: receiptEntry, isLoading } = useGetReceiptEntryQuery(loadedReceiptNumber, {
    skip: !loadedReceiptNumber,
  });

  const initialLines = useMemo<LineItem[]>(() => {
    if (!receiptEntry?.materials?.length) return [emptyLine()];
    return receiptEntry.materials.map((line) => {
      const quantity = String(line.displayQuantity ?? line.quantityReceived ?? '');
      const unitCost = String(line.displayUnitCost ?? line.unitCost ?? '');
      const billQuantity = String(line.billQuantity ?? line.displayQuantity ?? line.quantityReceived ?? '');
      return {
        id: line.batchId || uid(),
        batchId: line.batchId || '',
        materialId: line.materialId || '',
        quantity,
        billQuantity,
        quantityUomId: line.quantityUomId ?? '',
        unitCost,
        warehouseId: line.warehouseId || '',
        originalQuantity: quantity,
        originalUnitCost: unitCost,
        quantityConsumed: line.quantityConsumed ?? Math.max(0, line.quantityReceived - line.quantityAvailable),
      };
    });
  }, [receiptEntry]);

  if ((isViewMode || isEditMode) && isLoading) {
    return (
      <div className="flex w-full min-w-0 flex-col gap-5">
        <p className="text-sm text-muted-foreground">Loading receipt…</p>
      </div>
    );
  }

  if ((isViewMode || isEditMode) && loadedReceiptNumber && !receiptEntry) {
    return (
      <div className="flex w-full min-w-0 flex-col gap-5">
        <Alert variant="destructive">
          <AlertDescription>Receipt not found.</AlertDescription>
        </Alert>
        <Link href="/stock/goods-receipt" className={cn(buttonVariants({ variant: 'secondary', size: 'sm' }), 'w-fit')}>
          Back to history
        </Link>
      </div>
    );
  }

  if (isViewMode && receiptEntry) {
    return <ReceiptReadOnlyView entry={receiptEntry} showCancelled={receiptEntry.status === 'cancelled'} />;
  }

  if (isEditMode && receiptEntry?.isWarehouseTransfer) {
    return (
      <div className="flex w-full min-w-0 flex-col gap-5">
        <Alert>
          <AlertDescription>
            This stock came from a warehouse transfer, so it cannot be changed as a receipt.
          </AlertDescription>
        </Alert>
        {receiptEntry.warehouseTransfer ? (
          <Link
            href={`/stock/warehouse-transfers/${receiptEntry.warehouseTransfer.id}`}
            className={cn(buttonVariants({ size: 'sm' }), 'w-fit')}
          >
            Open transfer {receiptEntry.warehouseTransfer.transferNumber}
          </Link>
        ) : null}
        <ReceiptReadOnlyView entry={receiptEntry} showCancelled={receiptEntry.status === 'cancelled'} />
      </div>
    );
  }

  if (isEditMode && receiptEntry?.status === 'cancelled') {
    return <ReceiptReadOnlyView entry={receiptEntry} showCancelled />;
  }

  const hasConsumedLines =
    receiptEntry?.materials?.some(
      (material) => material.quantityAvailable < material.quantityReceived - 0.0005
    ) ?? false;

  const linkedLpoId = (isEditMode ? receiptEntry?.localPurchaseOrderId : searchParams.get('lpo')) || '';

  return (
    <ReceiptEditor
      key={`${editReceiptNumber ?? 'new'}:${linkedLpoId}`}
      initialReceiptNumber={receiptEntry?.receiptNumber || buildDraftReceiptNumber()}
      initialSupplierName={receiptEntry?.supplier ?? ''}
      initialLpoNumber={receiptEntry?.lpoNumber ?? ''}
      initialLocalPurchaseOrderId={linkedLpoId}
      initialSupplierInvoiceNumber={receiptEntry?.supplierInvoiceNumber ?? ''}
      initialDate={receiptEntry ? new Date(receiptEntry.receivedDate).toISOString().split('T')[0] : dubaiTodayYmd()}
      initialNotes={receiptEntry?.notes || ''}
      initialLines={initialLines}
      isEditMode={isEditMode}
      editReceiptNumber={editReceiptNumber}
      isCorrectionMode={isEditMode && hasConsumedLines}
    />
  );
}
