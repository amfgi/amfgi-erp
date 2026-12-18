'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Download } from 'lucide-react';
import { useSession } from 'next-auth/react';
import toast from 'react-hot-toast';

import InvoiceDocumentModal from '@/components/sales/InvoiceDocumentModal';
import { ProformaSheet } from '@/components/sales/ProformaSheet';
import Modal from '@/components/ui/Modal';
import SearchSelect from '@/components/ui/SearchSelect';
import Spinner from '@/components/ui/Spinner';
import { Button } from '@/components/ui/shadcn/button';
import { useVatRate } from '@/lib/accounting/useVatRate';
import { dubaiTodayYmd } from '@/lib/hr/payroll/calendar';
import { salesAccess } from '@/lib/sales/access';
import { downloadQuotationPdf } from '@/lib/sales/downloadQuotationPdf';
import type { ProformaJobSource, ProformaSheetSource, SalesInvoiceView } from '@/lib/sales/invoiceService';
import {
  contactWithPhone,
  emptyProformaDocument,
  INVOICE_TITLE,
  linesFromDocument,
  prefillFromJob,
  proformaAutosaveKey,
  proformaFileName,
  proformaSheetOf,
  syncJobPayments,
  syncProformaWords,
  type ProformaDocument,
} from '@/lib/sales/proformaDocument';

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

type Confirm = 'convert' | 'post' | 'delete' | null;

/**
 * The A4 sheet editor for a proforma, and for an invoice (mode "invoice"). Both use the same sheet and
 * save as you type. An invoice stays a draft (nothing in the books) until Post invoice gives it its number
 * and posts it to the customer's account; then it is locked. Converting a proforma opens its invoice draft
 * here, and the proforma stays as it was, marked Invoiced.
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
  const [id, setId] = useState(searchParams.get('id') ?? '');
  const [invoice, setInvoice] = useState<SalesInvoiceView | null>(null);
  const [document, setDocument] = useState<ProformaDocument | null>(null);
  const [customerId, setCustomerId] = useState('');
  const [jobId, setJobId] = useState('');
  const [customers, setCustomers] = useState<Array<{ id: string; label: string }>>([]);
  const [source, setSource] = useState<ProformaSheetSource | null>(null);
  const [jobSource, setJobSource] = useState<ProformaJobSource | null>(null);
  /** Set when the user picks a job, so its details fill the sheet once they arrive. */
  const prefillJob = useRef('');
  const [loadError, setLoadError] = useState('');
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [saveError, setSaveError] = useState('');
  const [actionsOpen, setActionsOpen] = useState(false);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [busy, setBusy] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  /** The PDF is taken from the read-only sheet, the same one that prints, so no edit boxes end up in it. */
  const [capturing, setCapturing] = useState(false);
  const sheetBox = useRef<HTMLDivElement>(null);
  const savedKey = useRef<string | null>(null);
  const latest = useRef<{ customerId: string; jobId: string; document: ProformaDocument | null }>({ customerId: '', jobId: '', document: null });
  const idRef = useRef(id);
  const saveBusy = useRef(false);
  /** Last payload that the server rejected. Stops a failed save from retrying until the sheet changes. */
  const failedKey = useRef<string | null>(null);
  const flushRef = useRef<() => void>(() => {});
  idRef.current = id;

  // A draft can be changed. A posted invoice, and a proforma that has an invoice, cannot.
  const editable = access.purchaseOrdersManage && (!invoice || (
    invoice.status === 'DRAFT'
    && invoice.kind === (isInvoice ? 'INVOICE' : 'PROFORMA')
    && !invoice.salesQueryId
    && !invoice.invoicedBy
  ));
  latest.current = { customerId, jobId, document };

  const loadInvoice = useCallback(async (invoiceId: string) => {
    const data = await readData<SalesInvoiceView>(await fetch(`/api/sales/invoices/${invoiceId}`));
    // Each opens on its own page: an invoice (and an older proforma converted in place) on the invoice page.
    if ((data.kind === 'INVOICE') !== isInvoice) {
      router.replace(`${data.kind === 'INVOICE' ? '/sales/invoices' : '/sales/proformas'}/form?id=${encodeURIComponent(data.id)}`);
    }
    const sheet = proformaSheetOf(data);
    setInvoice(data);
    setCustomerId(data.customer.id);
    setJobId(data.job?.id ?? '');
    setDocument(sheet);
    savedKey.current = proformaAutosaveKey({ customerId: data.customer.id, jobId: data.job?.id ?? '' }, sheet);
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
        if (!cancelled) setSource(data);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [customerId]);

  /** A new customer fills the customer box; the user can still change any of it on the sheet. */
  async function chooseCustomer(nextId: string) {
    setCustomerId(nextId);
    setJobId('');
    if (!nextId || !document) return;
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

  function chooseJob(nextId: string) {
    prefillJob.current = nextId;
    setJobId(nextId);
  }

  /**
   * The chosen job's details, quoted items and recorded payments. Payments follow the job:
   * new ones come onto the sheet, voided ones go, and a sheet with no job keeps only typed rows.
   */
  useEffect(() => {
    let cancelled = false;
    const apply = (data: ProformaJobSource | null) => {
      if (cancelled) return;
      setJobSource(data);
      if (!editable) return;
      const fill = data && prefillJob.current === data.job.id;
      prefillJob.current = '';
      setDocument((current) => {
        if (!current) return current;
        const filled = fill && data ? syncProformaWords(prefillFromJob(current, { ...data.job, items: data.items }), hundredths) : current;
        return syncJobPayments(filled, data?.payments ?? []);
      });
    };
    if (!jobId) {
      apply(null);
    } else {
      fetch(`/api/sales/invoices/job-source?jobId=${encodeURIComponent(jobId)}&exclude=${encodeURIComponent(id)}`)
        .then((response) => readData<ProformaJobSource>(response))
        .then(apply)
        .catch(() => undefined);
    }
    return () => {
      cancelled = true;
    };
    // Runs when the job changes; the sheet is read through the setter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobId, editable]);

  const autosaveKey = useMemo(() => proformaAutosaveKey({ customerId, jobId }, document), [customerId, document, jobId]);

  function payloadKey(payload: { customerId: string; jobId: string; document: ProformaDocument | null }) {
    return payload.document ? proformaAutosaveKey({ customerId: payload.customerId, jobId: payload.jobId }, payload.document) : '';
  }

  // One save at a time. A later edit waits, then writes the sheet as it is now, so an older request cannot land last.
  flushRef.current = () => {
    if (saveBusy.current || !editable) return;
    const payload = latest.current;
    if (!payload.document || !payload.customerId) return;
    const key = payloadKey(payload);
    if (!key || key === savedKey.current || key === failedKey.current) return;
    const requestId = idRef.current;
    if (!requestId && linesFromDocument(payload.document).length === 0) return;
    saveBusy.current = true;
    setSaveState('saving');
    const body = {
      customerId: payload.customerId,
      invoiceDate: payload.document.date,
      notes: '',
      includeVat: payload.document.includeVat,
      lines: [],
      jobId: payload.jobId || null,
      document: payload.document,
      ...(isInvoice ? { kind: 'invoice' } : {}),
    };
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
        if (payloadKey(latest.current) !== key) return;
        savedKey.current = key;
        failedKey.current = null;
        setSaveError('');
        setSaveState('saved');
      })
      .catch((error: unknown) => {
        if (payloadKey(latest.current) !== key) return;
        failedKey.current = key;
        setSaveState('error');
        setSaveError(error instanceof Error ? error.message : `Could not save the ${isInvoice ? 'invoice' : 'proforma'}`);
      })
      .finally(() => {
        saveBusy.current = false;
        const nowKey = payloadKey(latest.current);
        if (nowKey && nowKey !== savedKey.current && nowKey !== failedKey.current) flushRef.current();
      });
  };

  useEffect(() => {
    if (!editable || !document) return;
    if (autosaveKey === savedKey.current) return;
    if (!customerId) {
      setSaveState('idle');
      setSaveError(`Choose a customer to save this ${isInvoice ? 'invoice' : 'proforma'}.`);
      return;
    }
    if (!id && linesFromDocument(document).length === 0) {
      setSaveState('idle');
      setSaveError(`Add an item with a quantity and unit price to save this ${isInvoice ? 'invoice' : 'proforma'}.`);
      return;
    }
    const timer = window.setTimeout(() => flushRef.current(), 700);
    return () => window.clearTimeout(timer);
  }, [autosaveKey, customerId, document, editable, id, isInvoice]);

  const pendingSave = editable && Boolean(customerId) && autosaveKey !== savedKey.current;
  /** Closing the tab inside the short save wait would lose the last change; the browser asks first. */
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
  const settled = !pendingSave && saveState !== 'saving' && !saveError;

  async function post(url: string, body: unknown = {}) {
    return readData<SalesInvoiceView>(await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
  }

  async function runConfirmed() {
    if (!confirm || busy || !invoice) return;
    setBusy(true);
    try {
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

  if (loadError) {
    return (
      <div className="flex flex-col gap-3">
        <Link href={base} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" /> {listLabel}</Link>
        <p className="text-sm text-destructive">{loadError}</p>
      </div>
    );
  }
  if (!document) return <div className="flex h-64 items-center justify-center"><Spinner size="lg" /></div>;

  const statusText = invoice && !isDraft
    ? invoice.status === 'VOID' ? 'Void' : `Posted \u00b7 ${invoice.listStatus}`
    : invoice?.invoicedBy
      ? 'Invoiced. This proforma is kept as it was.'
      : !editable
        ? 'Read only'
        : saveState === 'saving'
      ? 'Saving…'
      : saveError
        ? saveError
        : saveState === 'saved'
          ? 'Saved'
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
            {invoice?.invoicedBy ? <span className="ml-2 inline-flex rounded-full bg-emerald-600 px-2 py-0.5 align-middle text-xs font-semibold text-white">Invoiced</span> : null}
            {isInvoice && isDraft ? <span className="ml-2 inline-flex rounded-full bg-amber-500 px-2 py-0.5 align-middle text-xs font-semibold text-white">Draft</span> : null}
          </h1>
          <p className={`mt-1 text-sm ${saveError && editable ? 'text-destructive' : 'text-muted-foreground'}`} role="status">
            {statusText}
            {isInvoice && isDraft && editable && !saveError ? ' \u00b7 Nothing is in the books until you post it.' : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {invoice ? (
            <Button type="button" variant="outline" size="sm" className="h-8 gap-1.5" disabled={pdfBusy} onClick={() => void downloadPdf()}>
              <Download className="size-4" /> PDF
            </Button>
          ) : null}
          {invoice?.invoicedBy ? (
            <Link
              href={`/sales/invoices/form?id=${encodeURIComponent(invoice.invoicedBy.id)}`}
              className="inline-flex h-8 items-center rounded-md border border-border px-3 text-sm font-medium text-foreground hover:bg-muted"
            >
              {invoice.invoicedBy.status === 'DRAFT' ? 'Open invoice draft' : `Open invoice ${invoice.invoicedBy.invoiceNumber}`}
            </Link>
          ) : null}
          {invoice && editable ? (
            <Button type="button" variant="outline" size="sm" className="h-8" onClick={() => setConfirm('delete')}>Delete</Button>
          ) : null}
          {!isInvoice && invoice && editable ? (
            <Button type="button" size="sm" className="h-8" disabled={!settled} onClick={() => setConfirm('convert')}>Convert to Invoice</Button>
          ) : null}
          {isInvoice && invoice && editable ? (
            <Button type="button" size="sm" className="h-8" disabled={!settled} onClick={() => setConfirm('post')}>Post invoice</Button>
          ) : null}
          {isInvoice && invoice && !isDraft ? (
            <Button type="button" variant="outline" size="sm" className="h-8" onClick={() => setActionsOpen(true)}>Payments and void</Button>
          ) : null}
        </div>
      </div>

      <div className="grid gap-4 rounded-lg border border-border bg-background p-3 md:grid-cols-2">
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
        <label className={LABEL}>
          Job (W.O)
          <select value={jobId} disabled={!editable || !customerId} onChange={(event) => chooseJob(event.target.value)} className={FIELD}>
            <option value="">No job</option>
            {jobItems.map((job) => <option key={job.id} value={job.id}>{job.label}</option>)}
            {jobId && !jobItems.some((job) => job.id === jobId) && invoice?.job ? <option value={invoice.job.id}>{invoice.job.jobNumber}</option> : null}
          </select>
        </label>
      </div>

      <div ref={sheetBox} className="min-w-0">
      <ProformaSheet
        document={document}
        onChange={setDocument}
        readOnly={!editable || capturing}
        proformaNumber={isInvoice ? sourceProforma : number || 'Given when saved'}
        invoiceNumber={isInvoice ? invoiceNumber || 'Given when posted' : undefined}
        letterheadUrl={source?.letterheadUrl}
        vatHundredths={hundredths}
        companyName={source?.companyName || session?.user?.activeCompanyName || ''}
        jobPayments={jobId && jobSource?.job.id === jobId ? jobSource.payments : []}
        jobItems={jobId && jobSource?.job.id === jobId ? jobSource.items : []}
      />
      </div>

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
        title={confirm === 'delete' ? (isInvoice ? 'Delete this invoice draft?' : 'Delete this proforma?') : confirm === 'convert' ? 'Convert to invoice?' : 'Post this invoice?'}
        size="sm"
        actions={
          <>
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => setConfirm(null)}>Cancel</Button>
            <Button type="button" variant={confirm === 'delete' ? 'destructive' : 'default'} size="sm" disabled={busy} onClick={() => void runConfirmed()}>
              {busy ? 'Working…' : confirm === 'delete' ? 'Delete' : confirm === 'convert' ? 'Convert' : 'Post'}
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted-foreground">
          {confirm === 'delete'
            ? `${isInvoice ? 'This draft' : number || 'This proforma'} will be removed. This cannot be undone.`
            : confirm === 'convert'
              ? 'An invoice draft is made from this proforma and opens for final changes. Nothing is posted yet. The proforma stays as it is, marked Invoiced.'
              : `It gets the next invoice number and is posted to ${invoice?.customer.name ?? 'the customer'}\u2019s account as unpaid, for the full total with VAT, dated ${document.date}. After this it cannot be changed; take payments on it, or void it.`}
        </p>
      </Modal>
    </div>
  );
}
