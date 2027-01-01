'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Download, PackagePlus, Save, Send } from 'lucide-react';
import { useSession } from 'next-auth/react';
import toast from 'react-hot-toast';

import DocumentCurrencyButton from '@/components/money/DocumentCurrencyButton';
import ScheduleSearchSelect from '@/components/hr/ScheduleSearchSelect';
import { LpoSheet, type LpoSheetMaterialTools } from '@/components/stock/LpoSheet';
import LpoSubmitDialog from '@/components/stock/LpoSubmitDialog';
import QuickCreateMaterialModal from '@/components/stock/QuickCreateMaterialModal';
import Spinner from '@/components/ui/Spinner';
import { Button } from '@/components/ui/shadcn/button';
import { useVatRate } from '@/lib/accounting/useVatRate';
import { dubaiTodayYmd } from '@/lib/hr/payroll/calendar';
import { FALLBACK_CURRENCY } from '@/lib/money/currencies';
import { defaultDocumentCurrency } from '@/lib/money/documentCurrency';
import { useCompanyCurrency } from '@/lib/money/useCompanyCurrency';
import { downloadQuotationPdf } from '@/lib/sales/downloadQuotationPdf';
import {
  emptyLpoDocument,
  linkLpoMaterial,
  lpoAutosaveKey,
  lpoFileName,
  lpoSheetOf,
  lpoSheetProblem,
  lpoTotals,
  supplierBox,
  syncLpoWords,
  withLpoCurrency,
  type LpoDocument,
} from '@/lib/stock/lpoDocument';
import { defaultDisplayUnitCost } from '@/lib/stock/uomLineDisplay';
import { usePagedMaterialSearch, usePagedSupplierSearch, type SupplierSelectItem } from '@/lib/stock/pagedSelectSearch';
import {
  useCreateLocalPurchaseOrderMutation,
  useGetLocalPurchaseOrderQuery,
  useGetNextLocalPurchaseOrderNumberQuery,
  useGetWarehousesQuery,
  useUpdateLocalPurchaseOrderMutation,
  type LocalPurchaseOrderDetail,
  type Material,
} from '@/store/hooks';

const LABEL = 'text-xs font-semibold uppercase tracking-wide text-muted-foreground';
const FIELD = 'mt-1.5 h-9 w-full rounded-md border border-border bg-background px-2 text-sm text-foreground outline-none focus-visible:border-ring disabled:cursor-not-allowed disabled:opacity-60';

function errorMessage(error: unknown, fallback: string) {
  if (typeof error === 'object' && error && 'data' in error) {
    const data = (error as { data?: { error?: string } }).data;
    if (data?.error) return data.error;
  }
  return fallback;
}

function sheetOf(order: LocalPurchaseOrderDetail) {
  return lpoSheetOf({ ...order, supplier: order.supplier ?? null });
}

/**
 * The A4 sheet editor for a local purchase order, in the same style as the proforma sheet.
 * Nothing is saved until the user presses Save (or Ctrl+S). Each item row stays
 * linked to a material and warehouse, so receiving goods against the LPO works as before.
 * A draft is saved as it is, finished or not. Its Save button (next to Save draft) checks it, gives it its number and makes it final.
 * Once some goods are received, the supplier and LPO number stay as they are. Once all are received,
 * the LPO is locked and the sheet is read only.
 */
export default function LpoForm() {
  const searchParams = useSearchParams();
  const { data: session } = useSession();
  const canPost = Boolean(session?.user?.isSuperAdmin || session?.user?.permissions?.includes('transaction.stock_in'));
  const { hundredths } = useVatRate();
  const companyCurrency = useCompanyCurrency();
  const [id, setId] = useState(searchParams.get('edit') ?? '');
  const { data: existing, error: loadError } = useGetLocalPurchaseOrderQuery({ id }, { skip: !id });
  const { data: nextNumber } = useGetNextLocalPurchaseOrderNumberQuery(undefined, { skip: Boolean(searchParams.get('edit')) });
  const { search: searchMaterials, resolveById: resolveMaterialById } = usePagedMaterialSearch();
  const { search: searchSuppliers, resolveById: resolveSupplierById } = usePagedSupplierSearch();
  const { data: warehouseRows = [] } = useGetWarehousesQuery();
  const [createOrder] = useCreateLocalPurchaseOrderMutation();
  const [updateOrder] = useUpdateLocalPurchaseOrderMutation();

  const [document, setDocument] = useState<LpoDocument | null>(null);
  const [lpoNumber, setLpoNumber] = useState('');
  const [supplierId, setSupplierId] = useState('');
  const [supplierKnownItem, setSupplierKnownItem] = useState<SupplierSelectItem | null>(null);
  const [materialsById, setMaterialsById] = useState<Record<string, Material>>({});
  const [createMaterialContext, setCreateMaterialContext] = useState<{ rowId: string; name: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [submitOpen, setSubmitOpen] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  /** The PDF is taken from the read-only sheet, the same one that prints, so no edit boxes end up in it. */
  const [capturing, setCapturing] = useState(false);
  const sheetBox = useRef<HTMLDivElement>(null);
  const loaded = useRef(false);
  /** The supplier whose details are on the sheet, so loading the page does not overwrite them. */
  const supplierOnSheet = useRef('');
  const savedKey = useRef<string | null>(null);

  const company = existing?.company ?? nextNumber?.company ?? null;
  const editable = canPost && (!existing || existing.editable);
  const hasReceipt = Boolean(existing?.hasReceipt);
  const isDraft = Boolean(existing?.isDraft) && !submitted;
  const warehouses = useMemo(() => warehouseRows.map((warehouse) => ({ id: warehouse.id, name: warehouse.name })), [warehouseRows]);

  // An LPO opens once; later refetches only change whether it can still be edited.
  useEffect(() => {
    if (!existing || loaded.current) return;
    loaded.current = true;
    const sheet = sheetOf(existing);
    setDocument(sheet);
    setLpoNumber(existing.lpoNumber);
    setSupplierId(existing.supplierId);
    supplierOnSheet.current = existing.supplierId;
    setSupplierKnownItem({
      id: existing.supplierId,
      label: existing.supplierName,
      searchText: existing.supplierName,
      supplier: { id: existing.supplierId, name: existing.supplierName } as SupplierSelectItem['supplier'],
    });
    savedKey.current = lpoAutosaveKey({ supplierId: existing.supplierId, lpoNumber: existing.lpoNumber }, sheet);
  }, [existing]);

  useEffect(() => {
    if (id || loaded.current || !nextNumber) return;
    loaded.current = true;
    setLpoNumber(nextNumber.lpoNumber);
    setDocument(emptyLpoDocument({ date: dubaiTodayYmd(), company: nextNumber.company }));
  }, [id, nextNumber]);

  // A new sheet is in the company's default currency until the user picks another.
  const blankCurrency = !id && document !== null && !document.currency && companyCurrency !== FALLBACK_CURRENCY;
  useEffect(() => {
    if (!blankCurrency) return;
    setDocument((current) => (current && !current.currency ? withLpoCurrency(current, defaultDocumentCurrency(companyCurrency)) : current));
  }, [blankCurrency, companyCurrency]);

  // With a single warehouse there is nothing to choose.
  useEffect(() => {
    if (!editable || warehouses.length !== 1) return;
    setDocument((current) => (current && !current.warehouseId ? { ...current, warehouseId: warehouses[0].id } : current));
  }, [editable, warehouses, document?.warehouseId]);

  /** A new supplier fills the supplier box; the user can still change any of it on the sheet. */
  const supplierResolved = useCallback((item: SupplierSelectItem | null) => {
    if (!item) return;
    setSupplierKnownItem(item);
    if (supplierOnSheet.current === item.id) return;
    supplierOnSheet.current = item.id;
    setDocument((current) => current && { ...current, supplier: supplierBox(item.supplier) });
  }, []);

  const rememberMaterial = useCallback((material: Material) => {
    setMaterialsById((current) => (current[material.id] === material ? current : { ...current, [material.id]: material }));
  }, []);

  const tools = useMemo<LpoSheetMaterialTools>(() => ({
    materials: materialsById,
    searchMaterials,
    resolveMaterialById,
    onMaterialSeen: rememberMaterial,
    canCreateMaterial: canPost,
    onRequestCreateMaterial: (rowId, name) => setCreateMaterialContext({ rowId, name }),
  }), [canPost, materialsById, rememberMaterial, resolveMaterialById, searchMaterials]);

  const currentKey = useMemo(() => lpoAutosaveKey({ supplierId, lpoNumber: lpoNumber.trim() }, document), [document, lpoNumber, supplierId]);
  const dirty = editable && Boolean(document) && currentKey !== savedKey.current;

  function reportMissing(missing: string | null, prefix = 'Not saved') {
    if (!missing) return false;
    setSaveError(`${prefix}: ${missing}`);
    toast.error(missing);
    return true;
  }

  /** Asks for the number once nothing is missing on the draft. */
  function openSubmit() {
    if (!document || saving) return;
    if (reportMissing(!supplierId ? 'Choose a supplier' : lpoSheetProblem(document), 'Cannot submit yet')) return;
    setSaveError('');
    setSubmitOpen(true);
  }

  async function submit(number: string) {
    if (!document || saving) return;
    setSaving(true);
    setSaveError('');
    try {
      const saved = await updateOrder({
        id,
        body: {
          lpoNumber: number,
          supplierId,
          orderDate: document.date,
          expectedDate: document.expectedDate || undefined,
          includeTax: document.includeVat,
          lines: [],
          document,
          submit: true,
        },
      }).unwrap();
      setSubmitted(true);
      setLpoNumber(saved.lpoNumber);
      savedKey.current = lpoAutosaveKey({ supplierId, lpoNumber: saved.lpoNumber }, document);
      setSubmitOpen(false);
      toast.success(`LPO ${saved.lpoNumber} saved`);
    } catch (error) {
      setSaveError(`Not saved: ${errorMessage(error, 'Could not save the LPO')}`);
    } finally {
      setSaving(false);
    }
  }

  /** Saves when the user presses Save. Says what is missing instead of saving half an LPO, except on a draft. */
  async function save() {
    if (!document || saving || !editable || submitOpen) return;
    const missing = !supplierId
      ? 'Choose a supplier'
      : isDraft
        ? null
        : !lpoNumber.trim()
          ? 'Enter the LPO number'
          : lpoSheetProblem(document);
    if (reportMissing(missing)) return;
    const key = currentKey;
    const body = {
      lpoNumber: lpoNumber.trim(),
      supplierId,
      orderDate: document.date,
      expectedDate: document.expectedDate || undefined,
      includeTax: document.includeVat,
      lines: [],
      document,
    };
    setSaving(true);
    setSaveError('');
    try {
      const saved = id ? await updateOrder({ id, body }).unwrap() : await createOrder(body).unwrap();
      if (!id) {
        setId(saved.id);
        window.history.replaceState(null, '', `/stock/local-purchase-orders/form?edit=${encodeURIComponent(saved.id)}`);
      }
      savedKey.current = key;
      toast.success(isDraft ? 'Draft saved' : id ? 'LPO saved' : `LPO ${saved.lpoNumber} created`);
    } catch (error) {
      const message = errorMessage(error, 'Could not save the local purchase order');
      setSaveError(`Not saved: ${message}`);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  }

  // Ctrl+S saves, as in the other document editors people are used to.
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        void saveRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  /** Leaving with unsaved changes would lose them; the browser asks first. */
  useEffect(() => {
    if (!dirty && !saving) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty, saving]);

  async function downloadPdf() {
    if (!document || !sheetBox.current || pdfBusy) return;
    setPdfBusy(true);
    setCapturing(true);
    try {
      await new Promise((resolve) => window.setTimeout(resolve, 400));
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      if (!sheetBox.current) return;
      const result = await downloadQuotationPdf(sheetBox.current, lpoFileName(document, lpoNumber.trim()));
      if (result === 'saved') toast.success('PDF downloaded');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not download the PDF');
    } finally {
      setCapturing(false);
      setPdfBusy(false);
    }
  }

  if (id && loadError && !existing) {
    return (
      <div className="flex flex-col gap-3">
        <Link href="/stock/local-purchase-orders" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" /> Local purchase orders</Link>
        <p className="text-sm text-destructive">{errorMessage(loadError, 'Could not load the local purchase order')}</p>
      </div>
    );
  }
  // Only the first load waits; after the first save the sheet stays on screen while the order refetches.
  if (!document) return <div className="flex h-64 items-center justify-center"><Spinner size="lg" /></div>;

  const received = Boolean(existing && !existing.editable);
  const statusText = received
    ? 'All goods have been received against this LPO, so it is locked.'
    : !canPost
      ? 'Read only'
      : saving
        ? 'Saving…'
        : saveError
          ? saveError
          : dirty
            ? id ? 'Unsaved changes. Press Save (Ctrl+S).' : 'Not saved yet. Press Save (Ctrl+S) when it is ready.'
            : isDraft
              ? 'Draft saved. Press Save when it is ready; it gets its LPO number then.'
              : hasReceipt
                ? 'Part received. The supplier and LPO number cannot change, and a quantity cannot go below what was received.'
                : 'Saved';
  const badge = isDraft ? 'Draft' : existing?.status === 'processed' ? 'Received' : existing?.partReceived ? 'Part received' : id ? 'Unprocessed' : 'Draft';

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href="/stock/local-purchase-orders" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" /> Local purchase orders</Link>
          <h1 className="mt-1 text-xl font-semibold text-foreground">
            {isDraft ? `LPO for ${supplierKnownItem?.label ?? existing?.supplierName ?? 'supplier'}` : id ? `LPO ${lpoNumber}` : 'New local purchase order'}
            <span className={`ml-2 inline-flex rounded-full px-2 py-0.5 align-middle text-xs font-semibold text-white ${received ? 'bg-emerald-600' : 'bg-amber-500'}`}>{badge}</span>
          </h1>
          <p className={`mt-1 text-sm ${saveError && editable ? 'text-destructive' : dirty ? 'text-amber-600' : 'text-muted-foreground'}`} role="status">{statusText}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {id && !isDraft ? (
            <Link href={`/stock/local-purchase-orders?view=${encodeURIComponent(id)}`} className="inline-flex h-8 items-center rounded-md border border-border px-3 text-sm font-medium text-foreground hover:bg-muted">
              View order
            </Link>
          ) : null}
          {isDraft ? null : (
            <Button type="button" variant="outline" size="sm" className="h-8 gap-1.5" disabled={pdfBusy} onClick={() => void downloadPdf()}>
              <Download className="size-4" /> {pdfBusy ? 'Preparing…' : 'PDF'}
            </Button>
          )}
          {id && !isDraft && canPost && existing && !existing.filled ? (
            dirty ? (
              <Button type="button" variant="outline" size="icon" className="size-8" disabled title="Save the changes first, then receive goods" aria-label="Goods receipt">
                <PackagePlus className="size-4" />
              </Button>
            ) : (
              <Link
                href={`/stock/goods-receipt/receive?lpo=${encodeURIComponent(id)}`}
                title="Goods receipt: receive goods against this LPO"
                aria-label="Goods receipt"
                className="inline-flex size-8 items-center justify-center rounded-md border border-border text-foreground hover:bg-muted"
              >
                <PackagePlus className="size-4" />
              </Link>
            )
          ) : null}
          {editable ? (
            <Button type="button" variant={isDraft ? 'outline' : 'default'} size="sm" className="h-8 gap-1.5" disabled={saving || !dirty} onClick={() => void save()}>
              <Save className="size-4" /> {saving ? 'Saving…' : isDraft ? 'Save draft' : 'Save'}
            </Button>
          ) : null}
          {editable && isDraft ? (
            <Button type="button" size="sm" className="h-8 gap-1.5" disabled={saving} onClick={openSubmit}>
              <Send className="size-4" /> Save
            </Button>
          ) : null}
        </div>
      </div>

      <div className="grid gap-4 rounded-lg border border-border bg-background p-3 md:grid-cols-[2fr_1fr_1fr_minmax(14rem,1fr)]">
        <div>
          <span className={LABEL}>Supplier</span>
          {editable && !hasReceipt ? (
            <ScheduleSearchSelect<SupplierSelectItem>
              value={supplierId}
              knownItem={supplierKnownItem}
              onChange={(nextId) => {
                setSupplierId(nextId);
                if (!nextId) setSupplierKnownItem(null);
              }}
              onResolved={supplierResolved}
              search={searchSuppliers}
              resolveById={resolveSupplierById}
              placeholder="Type to search supplier…"
              minCharactersToSearch={0}
              openOnFocus
              dropdownInPortal
              inputProps={{ className: FIELD }}
            />
          ) : (
            <p className="mt-1.5 text-sm text-foreground">{existing?.supplierName}</p>
          )}
        </div>
        <label className={LABEL}>
          Receive into warehouse
          <select
            value={document.warehouseId}
            disabled={!editable}
            onChange={(event) => {
              const warehouseId = event.target.value;
              setDocument((current) => current && { ...current, warehouseId });
            }}
            className={FIELD}
          >
            <option value="">Choose warehouse…</option>
            {warehouses.map((warehouse) => <option key={warehouse.id} value={warehouse.id}>{warehouse.name}</option>)}
          </select>
        </label>
        <label className={LABEL}>
          LPO number
          <input value={lpoNumber} disabled={!editable || hasReceipt || isDraft} placeholder={isDraft ? 'Given at Save' : undefined} onChange={(event) => setLpoNumber(event.target.value)} className={FIELD} />
        </label>
        <div>
          <span className={`block ${LABEL}`}>Currency</span>
          <DocumentCurrencyButton
            value={document.currency}
            base={companyCurrency}
            disabled={!editable}
            totalMinor={(currency) => lpoTotals(withLpoCurrency(document, currency), hundredths).totalFils}
            onApply={(currency) => setDocument((current) => current && syncLpoWords(withLpoCurrency(current, currency), hundredths))}
          />
        </div>
      </div>

      <div ref={sheetBox} className="min-w-0">
        <LpoSheet
          document={document}
          onChange={setDocument}
          readOnly={!editable || capturing}
          lpoNumber={lpoNumber.trim() || (isDraft ? 'Given at Save' : 'Given when saved')}
          letterheadUrl={company?.letterheadUrl}
          vatHundredths={hundredths}
          tools={tools}
        />
      </div>

      {submitOpen ? (
        <LpoSubmitDialog busy={saving} error={saveError} onCancel={() => setSubmitOpen(false)} onSubmit={(number) => void submit(number)} />
      ) : null}

      {createMaterialContext ? (
        <QuickCreateMaterialModal
          isOpen
          defaultName={createMaterialContext.name}
          warehouses={warehouses}
          onClose={() => setCreateMaterialContext(null)}
          onCreated={(material) => {
            rememberMaterial(material);
            const rowId = createMaterialContext.rowId;
            setDocument((current) => current && syncLpoWords(linkLpoMaterial(current, rowId, {
              id: material.id,
              name: material.name,
              unit: material.unit,
              warehouseId: material.warehouseId,
              unitPrice: defaultDisplayUnitCost(material, ''),
            }), hundredths));
            setCreateMaterialContext(null);
          }}
        />
      ) : null}
    </div>
  );
}
