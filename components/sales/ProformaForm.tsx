'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Download, Paperclip, X } from 'lucide-react';
import { useSession } from 'next-auth/react';
import toast from 'react-hot-toast';

import PaymentDocuments from '@/components/accounting/PaymentDocuments';
import DocumentCurrencyButton from '@/components/money/DocumentCurrencyButton';
import InvoiceDocumentModal from '@/components/sales/InvoiceDocumentModal';
import { rowsTakingStock } from '@/components/sales/InvoiceStockPanel';
import { ProformaSheet } from '@/components/sales/ProformaSheet';
import Modal from '@/components/ui/Modal';
import SearchSelect from '@/components/ui/SearchSelect';
import Spinner from '@/components/ui/Spinner';
import { Button } from '@/components/ui/shadcn/button';
import { useVatRate } from '@/lib/accounting/useVatRate';
import { dubaiTodayYmd } from '@/lib/hr/payroll/calendar';
import { defaultDocumentCurrency, type DocumentCurrency } from '@/lib/money/documentCurrency';
import { FALLBACK_CURRENCY } from '@/lib/money/currencies';
import { useCompanyCurrency } from '@/lib/money/useCompanyCurrency';
import { salesAccess } from '@/lib/sales/access';
import { downloadQuotationPdf } from '@/lib/sales/downloadQuotationPdf';
import { DEFAULT_TRN } from '@/lib/sales/quotationDocument';
import type { ProformaJobSource, ProformaSheetSource, SalesInvoiceView } from '@/lib/sales/invoiceService';
import {
  appendJobItems,
  contactWithPhone,
  emptyProformaDocument,
  INVOICE_TITLE,
  linesFromDocument,
  prefillFromJob,
  proformaAutosaveKey,
  proformaFileName,
  proformaSheetOf,
  proformaTotals,
  syncJobPayments,
  syncJobReferences,
  syncProformaWords,
  withCurrency,
  withProformaTitle,
  type ProformaDocument,
} from '@/lib/sales/proformaDocument';
import { usePagedMaterialSearch } from '@/lib/stock/pagedSelectSearch';
import { useGetUnitsQuery } from '@/store/hooks';

type SaveState = 'idle' | 'saving' | 'saved' | 'error';

const LABEL = 'text-xs font-semibold uppercase tracking-wide text-muted-foreground';
const FIELD = 'mt-1.5 h-9 w-full rounded-md border border-border bg-background px-2 text-sm text-foreground outline-none focus-visible:border-ring disabled:cursor-not-allowed disabled:opacity-60';

async function readData<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.success) {
    const error = new Error(typeof body.error === 'string' ? body.error : 'Request failed') as Error & { status?: number };
    error.status = response.status;
    throw error;
  }
  return body.data as T;
}

function escapeHtml(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>');
}

type Confirm = 'convert' | 'post' | 'delete' | 'correct' | null;

function jobKeyFields(customerId: string, jobIds: string[]) {
  return { customerId, jobIds: jobIds.join(',') };
}

/**
 * The A4 sheet editor for a proforma, and for an invoice (mode "invoice"). Both use the same sheet and
 * are saved with the Save button. An invoice stays a draft (nothing in the books) until Post invoice gives it its number
 * and posts it to the customer's account. A posted invoice with no payments can be corrected with Edit invoice:
 * its posting is reversed and it is posted again under the same number. Converting a proforma opens its invoice
 * draft here; the proforma shows Invoiced, still opens on the proforma page and can still be corrected.
 */
export default function ProformaForm({ mode = 'proforma' }: { mode?: 'proforma' | 'invoice' }) {
  const isInvoice = mode === 'invoice';
  const base = isInvoice ? '/sales/invoices' : '/sales/proformas';
  const listLabel = isInvoice ? 'Invoices' : 'Proformas';
  const router = useRouter();
  const searchParams = useSearchParams();
  const { data: session } = useSession();
  const access = salesAccess({ isSuperAdmin: session?.user?.isSuperAdmin, permissions: session?.user?.permissions });
  const { hundredths } = useVatRate();
  const companyCurrency = useCompanyCurrency();
  const [id, setId] = useState(searchParams.get('id') ?? '');
  const [invoice, setInvoice] = useState<SalesInvoiceView | null>(null);
  const [document, setDocument] = useState<ProformaDocument | null>(null);
  const [customerId, setCustomerId] = useState('');
  const [jobIds, setJobIds] = useState<string[]>([]);
  const [customers, setCustomers] = useState<Array<{ id: string; label: string }>>([]);
  const [source, setSource] = useState<ProformaSheetSource | null>(null);
  const [jobSources, setJobSources] = useState<Record<string, ProformaJobSource>>({});
  /** Jobs the user just added, so their details fill the sheet once they arrive. */
  const prefillJobs = useRef<Set<string>>(new Set());
  /** The jobs whose W.O and LPO are on the sheet now, to keep those lines in step when one is added or removed. */
  const shownJobs = useRef<ProformaJobSource['job'][]>([]);
  /** Set when a saved sheet loads: its W.O and LPO lines are kept as saved. */
  const keepJobLines = useRef(false);
  /** A posted invoice open for correction. Nothing saves until Save correction. */
  const [correcting, setCorrecting] = useState(false);
  const { search: searchMaterials, resolveById: resolveMaterialById } = usePagedMaterialSearch('product');
  const { data: unitRows } = useGetUnitsQuery();
  const unitNames = useMemo(() => (unitRows ? unitRows.map((unit) => unit.name) : undefined), [unitRows]);
  const [loadError, setLoadError] = useState('');
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [saveError, setSaveError] = useState('');
  const [actionsOpen, setActionsOpen] = useState(false);
  /** Signed copies and acknowledgments, kept in Drive under Sales documents. */
  const [attachmentsOpen, setAttachmentsOpen] = useState(false);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [busy, setBusy] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  /** The PDF is taken from the read-only sheet, the same one that prints, so no edit boxes end up in it. */
  const [capturing, setCapturing] = useState(false);
  const sheetBox = useRef<HTMLDivElement>(null);
  const savedKey = useRef<string | null>(null);
  const latest = useRef<{ customerId: string; jobIds: string[]; document: ProformaDocument | null }>({ customerId: '', jobIds: [], document: null });
  const idRef = useRef(id);
  const saveBusy = useRef(false);
  idRef.current = id;

  /** An older proforma that was converted in place is the invoice itself; on the proforma page it shows as the proforma. */
  const legacyProforma = !isInvoice && invoice?.kind === 'INVOICE';
  /** A posted invoice with no payments on it can be corrected. */
  const canCorrect = isInvoice
    && access.purchaseOrdersManage
    && invoice?.kind === 'INVOICE'
    && invoice.status === 'ISSUED'
    && !invoice.salesQueryId
    && !invoice.paymentJournalEntryId;
  const hasPayments = Boolean(invoice && invoice.paidFils > 0);
  // A draft can be changed, and so can a proforma that has an invoice. A posted invoice only while it is being corrected.
  const editable = access.purchaseOrdersManage && (!invoice || (
    invoice.status === 'DRAFT'
    && invoice.kind === (isInvoice ? 'INVOICE' : 'PROFORMA')
    && !invoice.salesQueryId
  ) || (correcting && canCorrect && !hasPayments));
  /** A draft (or a proforma) is saved with the Save button. A posted invoice under correction has its own Save correction. */
  const draftEditable = editable && !correcting;
  latest.current = { customerId, jobIds, document };

  const loadInvoice = useCallback(async (invoiceId: string) => {
    const data = await readData<SalesInvoiceView>(await fetch(`/api/sales/invoices/${invoiceId}`));
    // A proforma opens on the proforma page, also once it is invoiced. An invoice opens on the invoice page,
    // except an older proforma converted in place, which also opens as its proforma from the proforma list.
    if (isInvoice && data.kind === 'PROFORMA') {
      router.replace(`/sales/proformas/form?id=${encodeURIComponent(data.id)}`);
    } else if (!isInvoice && data.kind === 'INVOICE' && !data.proformaNumber) {
      router.replace(`/sales/invoices/form?id=${encodeURIComponent(data.id)}`);
    }
    const sheet = !isInvoice && data.kind === 'INVOICE' ? withProformaTitle(proformaSheetOf(data)) : proformaSheetOf(data);
    const ids = data.jobs.map((job) => job.id);
    keepJobLines.current = true;
    setInvoice(data);
    setCustomerId(data.customer.id);
    setJobIds(ids);
    setDocument(sheet);
    savedKey.current = proformaAutosaveKey(jobKeyFields(data.customer.id, ids), sheet);
    return data;
  }, [isInvoice, router]);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/sales/invoices/options')
      .then((response) => readData<{ customers: Array<{ id: string; label: string }> }>(response))
      .then((data) => {
        if (!cancelled) setCustomers(data.customers.map((customer) => ({ id: customer.id, label: customer.label })));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const startId = searchParams.get('id') ?? '';
    if (!startId) {
      const fresh = emptyProformaDocument({ date: dubaiTodayYmd() });
      setDocument(isInvoice ? { ...fresh, title: INVOICE_TITLE } : fresh);
      savedKey.current = null;
      // The customer page opens a new sheet with its customer picked.
      const startCustomerId = searchParams.get('customerId') ?? '';
      if (startCustomerId) void chooseCustomer(startCustomerId, true);
      return;
    }
    loadInvoice(startId).catch((error: unknown) => {
      if (!cancelled) setLoadError(error instanceof Error ? error.message : `Could not load the ${isInvoice ? 'invoice' : 'proforma'}`);
    });
    return () => {
      cancelled = true;
    };
    // The page loads once; later saves keep their own state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/sales/invoices/sheet-source?customerId=${encodeURIComponent(customerId)}`)
      .then((response) => readData<ProformaSheetSource>(response))
      .then((data) => {
        if (cancelled) return;
        setSource(data);
        // A new sheet starts with the default TRN; the company's own replaces it unless the user typed one.
        const companyTrn = data.companyTrn;
        if (idRef.current || companyTrn === null) return;
        setDocument((current) => (current && current.trn === DEFAULT_TRN ? { ...current, trn: companyTrn } : current));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [customerId]);

  /** A new customer fills the customer box; the user can still change any of it on the sheet. */
  // A new sheet is in the company's default currency until the user picks another.
  const blankCurrency = !id && document !== null && !document.currency && companyCurrency !== FALLBACK_CURRENCY;
  useEffect(() => {
    if (!blankCurrency) return;
    setDocument((current) => (current && !current.currency ? withCurrency(current, defaultDocumentCurrency(companyCurrency)) : current));
  }, [blankCurrency, companyCurrency]);

  async function chooseCustomer(nextId: string, onNewSheet = false) {
    setCustomerId(nextId);
    setJobIds([]);
    if (!nextId || (!document && !onNewSheet)) return;
    try {
      const data = await readData<ProformaSheetSource>(await fetch(`/api/sales/invoices/sheet-source?customerId=${encodeURIComponent(nextId)}`));
      setSource(data);
      const customer = data.customer;
      if (!customer) return;
      setDocument((current) => current && syncProformaWords({
        ...current,
        customer: {
          name: escapeHtml(customer.name),
          address: escapeHtml(customer.address),
          trn: escapeHtml(customer.trn),
          contact: escapeHtml(contactWithPhone(customer.contact, customer.phone)),
          phone: '',
        },
        woNumber: '',
      }, hundredths));
    } catch {
      /* The customer box stays as it was; the user can type it. */
    }
  }

  function addJob(nextId: string) {
    if (!nextId || jobIds.includes(nextId)) return;
    prefillJobs.current.add(nextId);
    setJobIds([...jobIds, nextId]);
  }

  function removeJob(jobId: string) {
    prefillJobs.current.delete(jobId);
    setJobIds(jobIds.filter((entry) => entry !== jobId));
  }

  /**
   * The chosen jobs' details, quoted items and recorded payments. The first job added fills the sheet;
   * each further job adds its W.O, LPO and quoted items. Payments follow the jobs: new ones come onto
   * the sheet, voided ones go, and a sheet with no job keeps only typed rows.
   */
  const jobKey = jobIds.join(',');
  useEffect(() => {
    let cancelled = false;
    const apply = (list: ProformaJobSource[]) => {
      if (cancelled) return;
      setJobSources(Object.fromEntries(list.map((entry) => [entry.job.id, entry])));
      const before = shownJobs.current;
      const after = list.map((entry) => entry.job);
      shownJobs.current = after;
      const keepLines = keepJobLines.current;
      keepJobLines.current = false;
      if (!editable) return;
      const pending = prefillJobs.current;
      prefillJobs.current = new Set();
      const payments = [...new Map(list.flatMap((entry) => entry.payments).map((payment) => [payment.key, payment])).values()];
      setDocument((current) => {
        if (!current) return current;
        let next = current;
        const first = list[0];
        if (first && pending.has(first.job.id)) {
          next = prefillFromJob(next, { ...first.job, items: first.items });
          next = syncJobReferences({ ...next, woNumber: '', lpoNumber: first.job.lpoNumber ? '' : next.lpoNumber }, [], after);
        } else if (!keepLines && before.map((job) => job.id).join(',') !== after.map((job) => job.id).join(',')) {
          next = syncJobReferences(next, before, after);
        }
        for (const entry of list.slice(1)) {
          if (pending.has(entry.job.id)) next = appendJobItems(next, entry.items);
        }
        if (next !== current) next = syncProformaWords(next, hundredths);
        return syncJobPayments(next, payments);
      });
    };
    if (!jobIds.length) {
      apply([]);
    } else {
      Promise.all(jobIds.map((jobId) => fetch(`/api/sales/invoices/job-source?jobId=${encodeURIComponent(jobId)}&exclude=${encodeURIComponent(id)}`)
        .then((response) => readData<ProformaJobSource>(response))))
        .then(apply)
        .catch(() => undefined);
    }
    return () => {
      cancelled = true;
    };
    // Runs when the jobs change; the sheet is read through the setter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobKey, editable]);

  const autosaveKey = useMemo(() => proformaAutosaveKey(jobKeyFields(customerId, jobIds), document), [customerId, document, jobIds]);

  function payloadKey(payload: { customerId: string; jobIds: string[]; document: ProformaDocument | null }) {
    return payload.document ? proformaAutosaveKey(jobKeyFields(payload.customerId, payload.jobIds), payload.document) : '';
  }

  function saveBody(payload: { customerId: string; jobIds: string[]; document: ProformaDocument }) {
    return {
      customerId: payload.customerId,
      invoiceDate: payload.document.date,
      notes: '',
      includeVat: payload.document.includeVat,
      lines: [],
      jobIds: payload.jobIds,
      document: payload.document,
      ...(isInvoice ? { kind: 'invoice' } : {}),
    };
  }

  /** Saves the sheet when the user presses Save. One save at a time. */
  function saveSheet() {
    if (saveBusy.current || !draftEditable) return;
    const payload = latest.current;
    if (!payload.document) return;
    const what = isInvoice ? 'invoice' : 'proforma';
    if (!payload.customerId) {
      setSaveState('error');
      setSaveError(`Choose a customer to save this ${what}.`);
      return;
    }
    const requestId = idRef.current;
    if (!requestId && linesFromDocument(payload.document).length === 0) {
      setSaveState('error');
      setSaveError(`Add an item with a quantity and unit price to save this ${what}.`);
      return;
    }
    const key = payloadKey(payload);
    if (!key || key === savedKey.current) return;
    saveBusy.current = true;
    setSaveState('saving');
    const body = saveBody({ ...payload, document: payload.document });
    const request = requestId
      ? fetch(`/api/sales/invoices/${requestId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      : fetch('/api/sales/invoices', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    request
      .then((response) => readData<SalesInvoiceView>(response))
      .then((saved) => {
        if (!requestId) {
          idRef.current = saved.id;
          setId(saved.id);
          router.replace(`${base}/form?id=${saved.id}`, { scroll: false });
        }
        setInvoice(saved);
        savedKey.current = key;
        setSaveError('');
        setSaveState('saved');
        toast.success(isInvoice ? 'Invoice saved' : 'Proforma saved');
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : `Could not save the ${what}`;
        setSaveState('error');
        setSaveError(message);
        toast.error(message);
      })
      .finally(() => {
        saveBusy.current = false;
      });
  }

  /** Changes on the sheet that are not saved yet. */
  const dirty = editable && autosaveKey !== savedKey.current;
  const pendingSave = dirty && Boolean(customerId);
  /** On a proforma: the invoice made from it. An older proforma converted in place is that invoice itself. */
  const madeInvoice = invoice?.invoicedBy ?? (legacyProforma && invoice ? { id: invoice.id, invoiceNumber: invoice.invoiceNumber, status: invoice.status } : null);
  /** Closing the tab with unsaved changes would lose them; the browser asks first. */
  useEffect(() => {
    if (!pendingSave && saveState !== 'saving') return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [pendingSave, saveState]);

  const number = invoice ? invoice.proformaNumber ?? invoice.invoiceNumber : '';
  const invoiceNumber = invoice && invoice.status !== 'DRAFT' ? invoice.invoiceNumber : '';
  /** On an invoice, the proforma it came from; a direct invoice has none. */
  const sourceProforma = invoice?.sourceProforma?.number ?? (invoice?.proformaNumber && invoice.proformaNumber !== invoice.invoiceNumber ? invoice.proformaNumber : '');
  const isDraft = invoice?.status === 'DRAFT';
  const stockCount = isInvoice && document ? rowsTakingStock(document, jobIds.length > 0).length : 0;
  const stockNote = stockCount ? `${stockCount} item${stockCount === 1 ? '' : 's'} will leave stock.` : 'No item leaves stock.';
  const settled = !pendingSave && saveState !== 'saving' && !saveError;

  async function post(url: string, body: unknown = {}) {
    return readData<SalesInvoiceView>(await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
  }

  async function runConfirmed() {
    if (!confirm || busy || !invoice) return;
    setBusy(true);
    try {
      if (confirm === 'correct') {
        const payload = latest.current;
        if (!payload.document || !payload.customerId) throw new Error('Choose a customer.');
        const corrected = await post(`/api/sales/invoices/${invoice.id}/correct`, saveBody({ ...payload, document: payload.document }));
        toast.success(`Invoice ${corrected.invoiceNumber} corrected`);
        setConfirm(null);
        setCorrecting(false);
        await loadInvoice(corrected.id);
        return;
      }
      if (confirm === 'delete') {
        await readData<unknown>(await fetch(`/api/sales/invoices/${invoice.id}`, { method: 'DELETE' }));
        toast.success(isInvoice ? 'Invoice draft deleted' : 'Proforma deleted');
        router.push(base);
        return;
      }
      if (confirm === 'convert') {
        const made = await post(`/api/sales/invoices/${invoice.id}/convert`, { date: dubaiTodayYmd() });
        toast.success('Invoice draft ready');
        router.push(`/sales/invoices/form?id=${encodeURIComponent(made.id)}`);
        return;
      }
      const posted = await post(`/api/sales/invoices/${invoice.id}/post`);
      toast.success(`Invoice ${posted.invoiceNumber} posted`);
      setConfirm(null);
      await loadInvoice(posted.id);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  }

  async function downloadPdf() {
    if (!document || !sheetBox.current || pdfBusy) return;
    setPdfBusy(true);
    setCapturing(true);
    try {
      await new Promise((resolve) => window.setTimeout(resolve, 400));
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      if (!sheetBox.current) return;
      const result = await downloadQuotationPdf(sheetBox.current, proformaFileName(document, invoiceNumber || number));
      if (result === 'saved') toast.success('PDF downloaded');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not download the PDF');
    } finally {
      setCapturing(false);
      setPdfBusy(false);
    }
  }

  const customerItems = useMemo(() => {
    if (customerId && invoice?.customer.id === customerId && !customers.some((customer) => customer.id === customerId)) {
      return [{ id: invoice.customer.id, label: invoice.customer.name }, ...customers];
    }
    return customers;
  }, [customerId, customers, invoice]);
  const jobItems = (source?.jobs ?? []).map((job) => ({ id: job.id, label: job.lpoNumber ? `${job.jobNumber} · LPO ${job.lpoNumber}` : job.jobNumber }));
  const chosenJobSources = jobIds.flatMap((jobId) => (jobSources[jobId] ? [jobSources[jobId]] : []));
  const jobPayments = [...new Map(chosenJobSources.flatMap((entry) => entry.payments).map((payment) => [payment.key, payment])).values()];

  function changeCurrency(currency: DocumentCurrency | undefined) {
    setDocument((current) => {
      if (!current) return current;
      return syncProformaWords(syncJobPayments(withCurrency(current, currency), jobPayments), hundredths);
    });
  }
  function jobLabel(jobId: string) {
    return jobSources[jobId]?.job.jobNumber
      ?? invoice?.jobs.find((job) => job.id === jobId)?.jobNumber
      ?? (source?.jobs ?? []).find((job) => job.id === jobId)?.jobNumber
      ?? 'Job';
  }

  if (loadError) {
    return (
      <div className="flex flex-col gap-3">
        <Link href={base} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" /> {listLabel}</Link>
        <p className="text-sm text-destructive">{loadError}</p>
      </div>
    );
  }
  if (!document) return <div className="flex h-64 items-center justify-center"><Spinner size="lg" /></div>;

  const statusText = legacyProforma
    ? 'Invoiced. Open the invoice to see or correct it.'
    : correcting
      ? 'Editing the posted invoice. Nothing changes until you save the correction; then it is posted again under the same number.'
      : invoice && !isDraft
    ? invoice.status === 'VOID' ? 'Void' : `Posted \u00b7 ${invoice.listStatus}`
      : !editable
        ? 'Read only'
        : saveState === 'saving'
      ? 'Saving…'
      : saveError
        ? saveError
        : dirty
          ? 'Unsaved changes. Press Save.'
          : id ? 'Saved' : 'Not saved yet';

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href={base} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" /> {listLabel}</Link>
          <h1 className="mt-1 text-xl font-semibold text-foreground">
            {isInvoice
              ? invoiceNumber ? `Invoice ${invoiceNumber}` : invoice ? 'Invoice draft' : 'New invoice'
              : number ? `Proforma ${number}` : 'New proforma'}
            {madeInvoice ? <span className="ml-2 inline-flex rounded-full bg-emerald-600 px-2 py-0.5 align-middle text-xs font-semibold text-white">Invoiced</span> : null}
            {isInvoice && isDraft ? <span className="ml-2 inline-flex rounded-full bg-amber-500 px-2 py-0.5 align-middle text-xs font-semibold text-white">Draft</span> : null}
          </h1>
          <p className={`mt-1 text-sm ${saveError && editable ? 'text-destructive' : 'text-muted-foreground'}`} role="status">
            {statusText}
            {isInvoice && isDraft && editable && !saveError && !dirty ? ' \u00b7 Nothing is in the books until you post it.' : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {invoice ? (
            <Button type="button" variant="outline" size="sm" className="h-8 gap-1.5" disabled={pdfBusy || !source} title={source ? undefined : 'The letterhead is still loading.'} onClick={() => void downloadPdf()}>
              <Download className="size-4" /> PDF
            </Button>
          ) : null}
          {invoice && !(invoice.kind === 'INVOICE' && invoice.status === 'DRAFT') ? (
            <Button type="button" variant="outline" size="sm" className="h-8 gap-1.5" onClick={() => setAttachmentsOpen(true)}>
              <Paperclip className="size-4" /> Attachments
            </Button>
          ) : null}
          {madeInvoice ? (
            <Link
              href={`/sales/invoices/form?id=${encodeURIComponent(madeInvoice.id)}`}
              className="inline-flex h-8 items-center rounded-md border border-border px-3 text-sm font-medium text-foreground hover:bg-muted"
            >
              {madeInvoice.status === 'DRAFT' ? 'Open invoice draft' : `Open invoice ${madeInvoice.invoiceNumber}`}
            </Link>
          ) : null}
          {draftEditable ? (
            <Button type="button" size="sm" className="h-8" disabled={saveState === 'saving' || !dirty} onClick={saveSheet}>
              {saveState === 'saving' ? 'Saving…' : 'Save'}
            </Button>
          ) : null}
          {invoice && editable && isDraft && !invoice.invoicedBy ? (
            <Button type="button" variant="outline" size="sm" className="h-8" onClick={() => setConfirm('delete')}>Delete</Button>
          ) : null}
          {!isInvoice && invoice && editable && !invoice.invoicedBy ? (
            <Button type="button" size="sm" className="h-8" disabled={!settled} title={settled ? undefined : 'Save the changes first.'} onClick={() => setConfirm('convert')}>Convert to Invoice</Button>
          ) : null}
          {isInvoice && invoice && editable && isDraft ? (
            <Button type="button" size="sm" className="h-8" disabled={!settled} title={settled ? undefined : 'Save the changes first.'} onClick={() => setConfirm('post')}>Post invoice</Button>
          ) : null}
          {canCorrect && !correcting ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8"
              disabled={hasPayments}
              title={hasPayments ? 'This invoice has payments. Void its payments first, then edit it.' : undefined}
              onClick={() => setCorrecting(true)}
            >
              Edit invoice
            </Button>
          ) : null}
          {correcting ? (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8"
                disabled={busy}
                onClick={() => {
                  setCorrecting(false);
                  if (invoice) loadInvoice(invoice.id).catch(() => undefined);
                }}
              >
                Cancel
              </Button>
              <Button type="button" size="sm" className="h-8" disabled={busy || !customerId} onClick={() => setConfirm('correct')}>Save correction</Button>
            </>
          ) : null}
          {isInvoice && invoice && !isDraft && !correcting ? (
            <Button type="button" variant="outline" size="sm" className="h-8" onClick={() => setActionsOpen(true)}>Payments and void</Button>
          ) : null}
        </div>
      </div>

      <div className="grid gap-4 rounded-lg border border-border bg-background p-3 md:grid-cols-[2fr_2fr_minmax(14rem,1fr)]">
        <div>
          <span className={LABEL}>Customer</span>
          {editable ? (
            <SearchSelect
              items={customerItems}
              value={customerId}
              onChange={(value) => void chooseCustomer(value)}
              placeholder="Search customer"
              openOnFocus
              minCharactersToSearch={0}
              dropdownInPortal
              inputProps={{ className: FIELD }}
            />
          ) : (
            <p className="mt-1.5 text-sm text-foreground">{invoice?.customer.name}</p>
          )}
        </div>
        <div>
          <span className={LABEL}>Jobs (W.O)</span>
          {editable ? (
            <select value="" disabled={!customerId} aria-label="Add job" onChange={(event) => addJob(event.target.value)} className={FIELD}>
              <option value="">{jobIds.length ? 'Add another job' : 'Add job'}</option>
              {jobItems.filter((job) => !jobIds.includes(job.id)).map((job) => <option key={job.id} value={job.id}>{job.label}</option>)}
            </select>
          ) : null}
          <div className="mt-2 flex flex-wrap gap-1.5">
            {jobIds.map((jobId) => {
              const label = jobLabel(jobId);
              return (
                <span key={jobId} className="inline-flex h-7 items-center gap-1 rounded-full border border-border bg-muted/40 pl-2.5 pr-1 text-xs font-medium text-foreground">
                  {label}
                  {editable ? (
                    <button
                      type="button"
                      aria-label={`Remove job ${label}`}
                      title="Remove job"
                      className="inline-flex size-5 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
                      onClick={() => removeJob(jobId)}
                    >
                      <X className="size-3.5" />
                    </button>
                  ) : <span className="w-1" />}
                </span>
              );
            })}
            {jobIds.length === 0 ? <span className="text-sm text-muted-foreground">No job</span> : null}
          </div>
        </div>
        <div>
          <span className={LABEL}>Currency</span>
          <DocumentCurrencyButton
            value={document.currency}
            base={companyCurrency}
            disabled={!editable}
            totalMinor={(currency) => proformaTotals(withCurrency(document, currency), hundredths).grossFils}
            onApply={changeCurrency}
          />
        </div>
      </div>

      <div ref={sheetBox} className="min-w-0">
      <ProformaSheet
        document={document}
        onChange={setDocument}
        readOnly={!editable || capturing}
        paper={capturing}
        proformaNumber={isInvoice ? sourceProforma : number || 'Given when saved'}
        invoiceNumber={isInvoice ? invoiceNumber || 'Given when posted' : undefined}
        letterheadUrl={source?.letterheadUrl}
        vatHundredths={hundredths}
        companyName={source?.companyName || session?.user?.activeCompanyName || ''}
        jobPayments={jobPayments}
        jobItems={chosenJobSources.flatMap((entry) => entry.items)}
        searchMaterials={searchMaterials}
        resolveMaterialById={resolveMaterialById}
        units={unitNames}
        stock={isInvoice ? { jobIds, invoiceId: invoice?.id } : undefined}
      />
      </div>

      {attachmentsOpen && invoice ? (
        <Modal isOpen onClose={() => setAttachmentsOpen(false)} title="Attachments" size="lg">
          <PaymentDocuments
            kind="INVOICE"
            targetKey={invoice.id}
            canManage={access.purchaseOrdersManage}
            title="Signed copies and acknowledgments"
            description="Upload as many files as you need. They are kept in Google Drive under Sales documents."
            className="border-0 pt-0"
          />
        </Modal>
      ) : null}

      {actionsOpen && invoice ? (
        <InvoiceDocumentModal
          invoiceId={invoice.id}
          canManage={access.purchaseOrdersManage}
          onClose={() => setActionsOpen(false)}
          onChanged={() => {
            loadInvoice(invoice.id).catch((error: Error & { status?: number }) => {
              if (error.status === 404) router.push(base);
            });
          }}
        />
      ) : null}

      <Modal
        isOpen={Boolean(confirm)}
        onClose={() => (busy ? undefined : setConfirm(null))}
        title={confirm === 'delete' ? (isInvoice ? 'Delete this invoice draft?' : 'Delete this proforma?') : confirm === 'convert' ? 'Convert to invoice?' : confirm === 'correct' ? 'Save this correction?' : 'Post this invoice?'}
        size="sm"
        actions={
          <>
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => setConfirm(null)}>Cancel</Button>
            <Button type="button" variant={confirm === 'delete' ? 'destructive' : 'default'} size="sm" disabled={busy} onClick={() => void runConfirmed()}>
              {busy ? 'Working…' : confirm === 'delete' ? 'Delete' : confirm === 'convert' ? 'Convert' : confirm === 'correct' ? 'Save correction' : 'Post'}
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted-foreground">
          {confirm === 'delete'
            ? `${isInvoice ? 'This draft' : number || 'This proforma'} will be removed. This cannot be undone.`
            : confirm === 'convert'
              ? 'An invoice draft is made from this proforma and opens for final changes. Nothing is posted yet. The proforma stays as it is, marked Invoiced.'
              : confirm === 'correct'
                ? `The posting of ${invoiceNumber || 'this invoice'} is reversed and the corrected invoice is posted to ${customerItems.find((customer) => customer.id === customerId)?.label ?? 'the customer'}\u2019s account, under the same number, dated ${document.date}. ${stockNote}`
                : `It gets the next invoice number and is posted to ${invoice?.customer.name ?? 'the customer'}\u2019s account as unpaid, for the full total with VAT, dated ${document.date}. After this you can correct it with Edit invoice until it has a payment, or void it. ${stockNote}`}
        </p>
      </Modal>
    </div>
  );
}
