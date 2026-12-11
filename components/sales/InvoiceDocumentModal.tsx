'use client';

import { useEffect, useMemo, useState } from 'react';

import Modal from '@/components/ui/Modal';
import SearchSelect from '@/components/ui/SearchSelect';
import { Button } from '@/components/ui/shadcn/button';
import { formatMoney } from '@/lib/accounting/rules';
import { documentDateProblem, EARLIER_OR_TODAY_MESSAGE } from '@/lib/documents/documentDateLimit';
import { dubaiTodayYmd } from '@/lib/hr/payroll/calendar';
import { useVatRate } from '@/lib/accounting/useVatRate';
import { CUSTOMER_LEDGER_CHOICE, decimalToFils, lineTotalFils, proformaVatFils } from '@/lib/sales/invoicePosting';

type InvoiceLine = {
  id: string;
  item: string;
  description: string | null;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
};

export type SalesInvoiceView = {
  id: string;
  invoiceNumber: string;
  proformaNumber: string | null;
  status: 'DRAFT' | 'ISSUED' | 'VOID';
  listStatus: string;
  invoiceDate: string;
  notes: string;
  includeVat: boolean;
  subtotal: number;
  vatAmount: number;
  salesQueryId: string | null;
  purchaseOrderNumber: string | null;
  customer: { id: string; name: string };
  receivableAccountId: string | null;
  paymentJournalEntryId: string | null;
  lines: InvoiceLine[];
};

type DraftLine = {
  key: string;
  item: string;
  description: string;
  quantity: string;
  unitPrice: string;
};

type FormOptions = {
  customers: Array<{
    id: string;
    label: string;
    receivableAccountId?: string | null;
    receivableAccountName?: string | null;
    receivableInactive?: boolean;
  }>;
  cashAccounts: Array<{ id: string; label: string }>;
  bankAccounts: Array<{ id: string; label: string }>;
  receivableLedgers: Array<{ id: string; label: string; customerId: string | null }>;
};

const FIELD = 'mt-1.5 w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus-visible:border-ring disabled:cursor-not-allowed disabled:opacity-60';
const CELL = 'h-9 w-full rounded-md border border-border bg-background px-2 text-sm text-foreground outline-none focus-visible:border-ring disabled:cursor-not-allowed disabled:bg-muted/40';

function dubaiToday(): string {
  return dubaiTodayYmd();
}

function emptyLine(): DraftLine {
  return { key: crypto.randomUUID(), item: '', description: '', quantity: '', unitPrice: '' };
}

function lineStarted(line: DraftLine): boolean {
  return Boolean(line.item.trim() || line.description.trim() || line.quantity.trim() || line.unitPrice.trim());
}

function withTrailingBlank(lines: DraftLine[]): DraftLine[] {
  const last = lines[lines.length - 1];
  if (!last || lineStarted(last)) return [...lines, emptyLine()];
  return lines;
}

function formFromInvoice(invoice: SalesInvoiceView): {
  customerId: string;
  invoiceDate: string;
  notes: string;
  includeVat: boolean;
  lines: DraftLine[];
} {
  const lines = invoice.lines.map((line) => ({
    key: line.id,
    item: line.item,
    description: line.description ?? '',
    quantity: String(line.quantity),
    unitPrice: String(line.unitPrice),
  }));
  return {
    customerId: invoice.customer.id,
    invoiceDate: invoice.invoiceDate,
    notes: invoice.notes,
    includeVat: invoice.includeVat,
    lines: invoice.status === 'DRAFT' && !invoice.salesQueryId ? withTrailingBlank(lines.length ? lines : [emptyLine()]) : lines,
  };
}

async function readData<T>(response: Response): Promise<T> {
  const body = await response.json();
  if (!response.ok || !body.success) throw new Error(typeof body.error === 'string' ? body.error : 'Request failed');
  return body.data as T;
}

function moneyFromFils(fils: number): string {
  return formatMoney(fils);
}

export default function InvoiceDocumentModal({
  invoiceId,
  createMode = 'proforma',
  canManage,
  onClose,
  onChanged,
}: {
  invoiceId: string | 'new';
  createMode?: 'proforma' | 'invoice';
  canManage: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [invoice, setInvoice] = useState<SalesInvoiceView | null>(null);
  const [customerId, setCustomerId] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(dubaiToday);
  const [notes, setNotes] = useState('');
  const [includeVat, setIncludeVat] = useState(true);
  const { hundredths, reload } = useVatRate();
  const [lines, setLines] = useState<DraftLine[]>(() => withTrailingBlank([emptyLine()]));
  const [options, setOptions] = useState<FormOptions | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(invoiceId !== 'new');
  const [busy, setBusy] = useState(false);
  const [convertOpen, setConvertOpen] = useState(false);
  const [issueOpen, setIssueOpen] = useState(false);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [voidOpen, setVoidOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [timing, setTiming] = useState<'later' | 'now'>('later');
  const [postDate, setPostDate] = useState(dubaiToday);
  const [paymentAccountId, setPaymentAccountId] = useState('');
  const [payMethod, setPayMethod] = useState<'CASH' | 'CHEQUE'>('CASH');
  const [bankAccountId, setBankAccountId] = useState('');
  const [chequeNumber, setChequeNumber] = useState('');
  const [chequeDate, setChequeDate] = useState('');

  useEffect(() => {
    let cancelled = false;
    if (invoiceId === 'new') return;
    setLoading(true);
    fetch(`/api/sales/invoices/${invoiceId}`)
      .then((response) => readData<SalesInvoiceView>(response))
      .then((data) => {
        if (cancelled) return;
        const form = formFromInvoice(data);
        setInvoice(data);
        setCustomerId(form.customerId);
        setInvoiceDate(form.invoiceDate);
        setNotes(form.notes);
        setIncludeVat(form.includeVat);
        setLines(form.lines);
        setError('');
      })
      .catch((loadError: unknown) => {
        if (!cancelled) setError(loadError instanceof Error ? loadError.message : 'Could not load the invoice');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [invoiceId]);

  const editable = canManage && (!invoice || (invoice.status === 'DRAFT' && !invoice.salesQueryId));
  const purchaseOrderLocked = Boolean(invoice?.salesQueryId);
  const unpaid = invoice?.status === 'ISSUED' && Boolean(invoice.receivableAccountId) && !invoice.paymentJournalEntryId;
  const paid = invoice?.status === 'ISSUED' && Boolean(invoice.paymentJournalEntryId);

  useEffect(() => {
    if (!editable && !convertOpen && !issueOpen && !paymentOpen) return;
    let cancelled = false;
    fetch('/api/sales/invoices/options')
      .then((response) => readData<FormOptions>(response))
      .then((data) => {
        if (!cancelled) setOptions(data);
      })
      .catch(() => {
        if (!cancelled) setOptions({ customers: [], cashAccounts: [], bankAccounts: [], receivableLedgers: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [editable, convertOpen, issueOpen, paymentOpen]);

  const customerItems = useMemo(() => {
    const items = (options?.customers ?? []).map((customer) => ({
      id: customer.id,
      label: customer.label,
      searchText: customer.label,
    }));
    if (invoice && !items.some((item) => item.id === invoice.customer.id)) {
      items.unshift({ id: invoice.customer.id, label: invoice.customer.name, searchText: invoice.customer.name });
    }
    return items;
  }, [options, invoice]);

  const cashItems = useMemo(
    () => (options?.cashAccounts ?? []).map((account) => ({ id: account.id, label: account.label, searchText: account.label })),
    [options],
  );
  const bankItems = useMemo(
    () => (options?.bankAccounts ?? []).map((account) => ({ id: account.id, label: account.label, searchText: account.label })),
    [options],
  );

  function resetPaymentChoice() {
    setPayMethod('CASH');
    setPaymentAccountId('');
    setBankAccountId('');
    setChequeNumber('');
    setChequeDate('');
  }

  function chequeProblem(): string | null {
    if (payMethod !== 'CHEQUE') return null;
    if (!bankAccountId) return 'Choose a bank account.';
    if (!chequeNumber.trim()) return 'Enter the cheque number.';
    if (!chequeDate) return 'Enter the cheque date.';
    return null;
  }

  function paymentPayload(): Record<string, string> {
    if (payMethod === 'CHEQUE') {
      return { method: 'CHEQUE', bankAccountId, chequeNumber: chequeNumber.trim(), chequeDate };
    }
    return { method: 'CASH', paymentAccountId };
  }

  const convertLedger = useMemo(() => {
    const selectedId = invoice?.customer.id || customerId;
    const customer = options?.customers.find((item) => item.id === selectedId);
    const customerName = invoice?.customer.name || customer?.label || 'Customer';
    if (!customer || !customer.receivableAccountName) {
      return { name: `Accounts Receivable / ${customerName}`, pending: true, inactive: false };
    }
    return {
      name: customer.receivableInactive ? `${customer.receivableAccountName} (Inactive)` : customer.receivableAccountName,
      pending: false,
      inactive: Boolean(customer.receivableInactive),
    };
  }, [options, invoice, customerId]);

  const subtotalFils = lines.reduce((sum, line) => {
    const quantity = Number(line.quantity);
    const price = Number(line.unitPrice);
    if (!line.item.trim() || !(quantity > 0) || !(price > 0)) return sum;
    return sum + lineTotalFils(quantity, Math.round(price * 100));
  }, 0);
  const vatFils = includeVat && subtotalFils > 0 && hundredths != null ? proformaVatFils(subtotalFils, true, hundredths) : 0;
  const savedTotalFils = invoice ? decimalToFils(invoice.subtotal) + decimalToFils(invoice.vatAmount) : subtotalFils + vatFils;

  function updateLine(key: string, patch: Partial<DraftLine>) {
    setLines((current) => withTrailingBlank(current.map((line) => (line.key === key ? { ...line, ...patch } : line))));
  }

  function removeLine(key: string) {
    setLines((current) => {
      const next = current.filter((line) => line.key !== key);
      return withTrailingBlank(next.length ? next : [emptyLine()]);
    });
  }

  function applySaved(next: SalesInvoiceView) {
    const form = formFromInvoice(next);
    setInvoice(next);
    setCustomerId(form.customerId);
    setInvoiceDate(form.invoiceDate);
    setNotes(form.notes);
    setIncludeVat(form.includeVat);
    setLines(form.lines.length ? form.lines : withTrailingBlank([emptyLine()]));
    setError('');
    onChanged();
  }

  async function save() {
    if (!editable || busy) return;
    const dateProblem = documentDateProblem(invoiceDate, dubaiToday(), EARLIER_OR_TODAY_MESSAGE);
    if (dateProblem) {
      setError(dateProblem);
      return;
    }
    if ((await reload()) == null) {
      setError('Could not load the VAT rate');
      return;
    }
    setBusy(true);
    setError('');
    const payload = {
      customerId,
      invoiceDate,
      notes,
      includeVat,
      lines: lines.filter(lineStarted).map((line) => ({
        item: line.item,
        description: line.description,
        quantity: Number(line.quantity),
        unitPrice: Number(line.unitPrice),
      })),
    };
    try {
      const response = await fetch(invoice ? `/api/sales/invoices/${invoice.id}` : '/api/sales/invoices', {
        method: invoice ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      applySaved(await readData<SalesInvoiceView>(response));
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Could not save the proforma');
    } finally {
      setBusy(false);
    }
  }

  function openConvert() {
    setTiming('later');
    setPostDate(dubaiToday());
    resetPaymentChoice();
    setError('');
    setConvertOpen(true);
  }

  function openIssue() {
    setTiming('later');
    setPostDate(invoiceDate || dubaiToday());
    resetPaymentChoice();
    setError('');
    setIssueOpen(true);
  }

  async function confirmIssue() {
    if (busy || invoice) return;
    const dateProblem = documentDateProblem(postDate, dubaiToday(), EARLIER_OR_TODAY_MESSAGE);
    if (dateProblem) {
      setError(dateProblem);
      return;
    }
    if (timing === 'now') {
      const problem = chequeProblem();
      if (problem) {
        setError(problem);
        return;
      }
    }
    if ((await reload()) == null) {
      setError('Could not load the VAT rate');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/sales/invoices/issue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerId,
          notes,
          includeVat,
          lines: lines.filter(lineStarted).map((line) => ({
            item: line.item,
            description: line.description,
            quantity: Number(line.quantity),
            unitPrice: Number(line.unitPrice),
          })),
          timing,
          date: postDate,
          receivableAccountId: CUSTOMER_LEDGER_CHOICE,
          ...(timing === 'now' ? paymentPayload() : {}),
        }),
      });
      applySaved(await readData<SalesInvoiceView>(response));
      setIssueOpen(false);
    } catch (issueError) {
      setError(issueError instanceof Error ? issueError.message : 'Could not issue the invoice');
    } finally {
      setBusy(false);
    }
  }

  async function confirmConvert() {
    if (!invoice || busy) return;
    const dateProblem = documentDateProblem(postDate, dubaiToday(), EARLIER_OR_TODAY_MESSAGE);
    if (dateProblem) {
      setError(dateProblem);
      return;
    }
    if (timing === 'now') {
      const problem = chequeProblem();
      if (problem) {
        setError(problem);
        return;
      }
    }
    setBusy(true);
    setError('');
    try {
      const response = await fetch(`/api/sales/invoices/${invoice.id}/convert`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          timing,
          date: postDate,
          receivableAccountId: CUSTOMER_LEDGER_CHOICE,
          ...(timing === 'now' ? paymentPayload() : {}),
        }),
      });
      applySaved(await readData<SalesInvoiceView>(response));
      setConvertOpen(false);
    } catch (convertError) {
      setError(convertError instanceof Error ? convertError.message : 'Could not convert the proforma');
    } finally {
      setBusy(false);
    }
  }

  function openPayment() {
    setPostDate(dubaiToday());
    resetPaymentChoice();
    setError('');
    setPaymentOpen(true);
  }

  async function confirmPayment() {
    if (!invoice || busy) return;
    const problem = chequeProblem();
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError('');
    try {
      const response = await fetch(`/api/sales/invoices/${invoice.id}/payment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date: postDate, ...paymentPayload() }),
      });
      applySaved(await readData<SalesInvoiceView>(response));
      setPaymentOpen(false);
    } catch (paymentError) {
      setError(paymentError instanceof Error ? paymentError.message : 'Could not receive the payment');
    } finally {
      setBusy(false);
    }
  }

  async function confirmVoid() {
    if (!invoice || busy) return;
    setBusy(true);
    setError('');
    try {
      const response = await fetch(`/api/sales/invoices/${invoice.id}/void`, { method: 'POST' });
      applySaved(await readData<SalesInvoiceView>(response));
      setVoidOpen(false);
    } catch (voidError) {
      setError(voidError instanceof Error ? voidError.message : 'Could not void the invoice');
    } finally {
      setBusy(false);
    }
  }

  async function confirmDelete() {
    if (!invoice || busy) return;
    setBusy(true);
    setError('');
    try {
      const response = await fetch(`/api/sales/invoices/${invoice.id}`, { method: 'DELETE' });
      await readData(response);
      setDeleteOpen(false);
      onChanged();
      onClose();
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : 'Could not delete the proforma');
      setBusy(false);
    }
  }

  const creatingInvoice = createMode === 'invoice' && !invoice;
  const title = invoice
    ? invoice.status === 'DRAFT'
      ? `Pro forma ${invoice.invoiceNumber}`
      : `Invoice ${invoice.invoiceNumber}`
    : creatingInvoice
      ? 'New invoice'
      : 'New proforma';
  const childOpen = convertOpen || issueOpen || paymentOpen || voidOpen || deleteOpen;
  const showSave = editable && !creatingInvoice;
  const showIssue = Boolean(canManage && creatingInvoice);
  const showConvert = Boolean(canManage && invoice && invoice.status === 'DRAFT' && !invoice.salesQueryId);
  const showDelete = Boolean(canManage && invoice && invoice.status === 'DRAFT' && !invoice.salesQueryId && !invoice.receivableAccountId);
  const showReceive = Boolean(canManage && unpaid);
  const showVoid = Boolean(canManage && invoice?.status === 'ISSUED');

  return (
    <>
      <Modal
        isOpen
        onClose={() => {
          if (!childOpen && !busy) onClose();
        }}
        title={title}
        description={invoice?.proformaNumber && invoice.status !== 'DRAFT' ? `Pro forma ${invoice.proformaNumber}` : invoice?.listStatus}
        size="2xl"
        actions={(
          <>
            {showSave ? <Button type="button" disabled={busy || loading} onClick={() => void save()}>Save</Button> : null}
            {showIssue ? <Button type="button" disabled={busy || loading} onClick={openIssue}>Issue invoice</Button> : null}
            {showConvert ? <Button type="button" variant="outline" disabled={busy || loading} onClick={openConvert}>Convert to invoice</Button> : null}
            {showReceive ? <Button type="button" disabled={busy} onClick={openPayment}>Receive payment</Button> : null}
            {showVoid ? <Button type="button" variant="outline" disabled={busy} onClick={() => setVoidOpen(true)}>Void</Button> : null}
            {showDelete ? <Button type="button" variant="outline" disabled={busy} onClick={() => setDeleteOpen(true)}>Delete</Button> : null}
            {purchaseOrderLocked || invoice?.status === 'ISSUED' || invoice?.status === 'VOID' ? (
              <Button type="button" variant="outline" disabled={busy} onClick={onClose}>Close</Button>
            ) : null}
          </>
        )}
      >
        {loading ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
        {error && !childOpen ? <p className="mb-3 text-sm text-destructive">{error}</p> : null}
        {!loading ? (
          <div className="flex flex-col gap-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Customer</p>
                {editable ? (
                  <SearchSelect
                    items={customerItems}
                    value={customerId}
                    onChange={setCustomerId}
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
              <label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Date
                <input type="date" max={dubaiToday()} value={invoiceDate} disabled={!editable} onChange={(event) => setInvoiceDate(event.target.value)} className={FIELD} />
              </label>
            </div>
            {invoice?.purchaseOrderNumber ? (
              <p className="text-sm text-muted-foreground">Purchase order {invoice.purchaseOrderNumber}</p>
            ) : null}
            <label className="flex items-center gap-2 text-sm text-foreground">
              <input
                type="checkbox"
                checked={includeVat}
                disabled={!editable}
                onChange={(event) => setIncludeVat(event.target.checked)}
              />
              Include VAT
            </label>
            <div className="overflow-x-auto rounded-lg border border-border">
              <table className="w-full min-w-[720px] text-left text-sm">
                <thead className="bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Item</th>
                    <th className="px-3 py-2 font-semibold">Description</th>
                    <th className="px-3 py-2 font-semibold">Qty</th>
                    <th className="px-3 py-2 font-semibold">Unit price</th>
                    <th className="px-3 py-2 font-semibold">Total</th>
                    {editable ? <th className="px-3 py-2 font-semibold" /> : null}
                  </tr>
                </thead>
                <tbody>
                  {lines.map((line) => {
                    const quantity = Number(line.quantity);
                    const price = Number(line.unitPrice);
                    const total = line.item.trim() && quantity > 0 && price > 0
                      ? lineTotalFils(quantity, Math.round(price * 100))
                      : 0;
                    return (
                      <tr key={line.key} className="border-t border-border">
                        <td className="px-3 py-2">
                          <input value={line.item} disabled={!editable} onChange={(event) => updateLine(line.key, { item: event.target.value })} className={CELL} aria-label="Item" />
                        </td>
                        <td className="px-3 py-2">
                          <input value={line.description} disabled={!editable} onChange={(event) => updateLine(line.key, { description: event.target.value })} className={CELL} aria-label="Description" />
                        </td>
                        <td className="px-3 py-2">
                          <input value={line.quantity} disabled={!editable} inputMode="decimal" onChange={(event) => updateLine(line.key, { quantity: event.target.value })} className={CELL} aria-label="Qty" />
                        </td>
                        <td className="px-3 py-2">
                          <input value={line.unitPrice} disabled={!editable} inputMode="decimal" onChange={(event) => updateLine(line.key, { unitPrice: event.target.value })} className={CELL} aria-label="Unit price" />
                        </td>
                        <td className="px-3 py-2 text-foreground">{total > 0 ? moneyFromFils(total) : ''}</td>
                        {editable ? (
                          <td className="px-3 py-2">
                            {lineStarted(line) ? (
                              <button type="button" className="text-xs text-muted-foreground underline-offset-2 hover:underline" onClick={() => removeLine(line.key)}>
                                Remove
                              </button>
                            ) : null}
                          </td>
                        ) : null}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="ml-auto w-full max-w-xs text-sm">
              <div className="flex justify-between py-1"><span>Subtotal</span><span>{moneyFromFils(invoice && !editable ? decimalToFils(invoice.subtotal) : subtotalFils)}</span></div>
              <div className="flex justify-between py-1"><span>VAT</span><span>{moneyFromFils(invoice && !editable ? decimalToFils(invoice.vatAmount) : vatFils)}</span></div>
              <div className="flex justify-between border-t border-border py-2 font-semibold">
                <span>Total</span>
                <span>{moneyFromFils(invoice && !editable ? savedTotalFils : subtotalFils + vatFils)}</span>
              </div>
            </div>
            <label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Notes
              <textarea value={notes} disabled={!editable} rows={3} onChange={(event) => setNotes(event.target.value)} className={`${FIELD} resize-none`} />
            </label>
          </div>
        ) : null}
      </Modal>

      <Modal
        isOpen={convertOpen || issueOpen}
        onClose={() => {
          if (!busy) {
            setConvertOpen(false);
            setIssueOpen(false);
            setError('');
          }
        }}
        title={issueOpen ? 'Issue invoice' : 'Convert to invoice'}
        description={issueOpen ? 'This date is the invoice date. The invoice is recorded in the accounts.' : 'The saved total stays as it is. This date is the invoice date.'}
        size="md"
        actions={(
          <>
            <Button type="button" variant="outline" disabled={busy} onClick={() => { setConvertOpen(false); setIssueOpen(false); setError(''); }}>Cancel</Button>
            <Button type="button" disabled={busy} onClick={() => void (issueOpen ? confirmIssue() : confirmConvert())}>Confirm</Button>
          </>
        )}
      >
        <div className="flex flex-col gap-4">
          {error ? <p className="text-sm text-destructive">{error}</p> : null}
          <p className="text-sm text-foreground">Total {moneyFromFils(issueOpen ? subtotalFils + vatFils : savedTotalFils)}</p>
          <label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Payment
            <select value={timing} onChange={(event) => setTiming(event.target.value === 'now' ? 'now' : 'later')} className={FIELD}>
              <option value="later">Pay later</option>
              <option value="now">Paid now</option>
            </select>
          </label>
          <label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Date
            <input type="date" max={dubaiToday()} value={postDate} onChange={(event) => setPostDate(event.target.value)} className={FIELD} />
          </label>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Customer ledger</p>
            <p className="mt-1.5 text-sm text-foreground">{convertLedger.name}</p>
            <p className="mt-1 text-sm text-muted-foreground">
              {convertLedger.inactive
                ? 'This ledger is inactive. Choose an active receivable ledger on the customer before this invoice is posted.'
                : convertLedger.pending
                  ? 'A ledger with this customer’s name is created under Accounts Receivable when you confirm.'
                  : 'This invoice posts to the customer’s receivable ledger.'}
            </p>
          </div>
          {timing === 'now' ? (
            <>
              <label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Method
                <select value={payMethod} onChange={(event) => setPayMethod(event.target.value === 'CHEQUE' ? 'CHEQUE' : 'CASH')} className={FIELD}>
                  <option value="CASH">Cash</option>
                  <option value="CHEQUE">Cheque</option>
                </select>
              </label>
              {payMethod === 'CASH' ? (
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Petty cash or bank</p>
                  <SearchSelect
                    items={cashItems}
                    value={paymentAccountId}
                    onChange={setPaymentAccountId}
                    placeholder="Petty cash or bank"
                    openOnFocus
                    minCharactersToSearch={0}
                    dropdownInPortal
                    inputProps={{ className: FIELD }}
                  />
                </div>
              ) : (
                <>
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Bank</p>
                    <SearchSelect
                      items={bankItems}
                      value={bankAccountId}
                      onChange={setBankAccountId}
                      placeholder="Bank"
                      openOnFocus
                      minCharactersToSearch={0}
                      dropdownInPortal
                      inputProps={{ className: FIELD }}
                    />
                  </div>
                  <label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Cheque number
                    <input value={chequeNumber} onChange={(event) => setChequeNumber(event.target.value)} className={FIELD} />
                  </label>
                  <label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Cheque Date
                    <input type="date" value={chequeDate} onChange={(event) => setChequeDate(event.target.value)} className={FIELD} />
                  </label>
                </>
              )}
            </>
          ) : (
            <p className="text-sm text-muted-foreground">Pay later leaves the full total on the customer ledger.</p>
          )}
        </div>
      </Modal>

      <Modal
        isOpen={paymentOpen}
        onClose={() => {
          if (!busy) {
            setPaymentOpen(false);
            setError('');
          }
        }}
        title="Receive payment"
        description="This clears the full balance on the customer ledger."
        size="md"
        actions={(
          <>
            <Button type="button" variant="outline" disabled={busy} onClick={() => setPaymentOpen(false)}>Cancel</Button>
            <Button type="button" disabled={busy} onClick={() => void confirmPayment()}>Receive</Button>
          </>
        )}
      >
        <div className="flex flex-col gap-4">
          {error ? <p className="text-sm text-destructive">{error}</p> : null}
          <p className="text-sm text-foreground">Total {moneyFromFils(savedTotalFils)}</p>
          <label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Date
            <input type="date" min={invoice?.invoiceDate} value={postDate} onChange={(event) => setPostDate(event.target.value)} className={FIELD} />
          </label>
          <label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Method
            <select value={payMethod} onChange={(event) => setPayMethod(event.target.value === 'CHEQUE' ? 'CHEQUE' : 'CASH')} className={FIELD}>
              <option value="CASH">Cash</option>
              <option value="CHEQUE">Cheque</option>
            </select>
          </label>
          {payMethod === 'CASH' ? (
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Petty cash or bank</p>
              <SearchSelect
                items={cashItems}
                value={paymentAccountId}
                onChange={setPaymentAccountId}
                placeholder="Petty cash or bank"
                openOnFocus
                minCharactersToSearch={0}
                dropdownInPortal
                inputProps={{ className: FIELD }}
              />
            </div>
          ) : (
            <>
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Bank</p>
                <SearchSelect
                  items={bankItems}
                  value={bankAccountId}
                  onChange={setBankAccountId}
                  placeholder="Bank"
                  openOnFocus
                  minCharactersToSearch={0}
                  dropdownInPortal
                  inputProps={{ className: FIELD }}
                />
              </div>
              <label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Cheque number
                <input value={chequeNumber} onChange={(event) => setChequeNumber(event.target.value)} className={FIELD} />
              </label>
              <label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Cheque Date
                <input type="date" value={chequeDate} onChange={(event) => setChequeDate(event.target.value)} className={FIELD} />
              </label>
            </>
          )}
        </div>
      </Modal>

      <Modal
        isOpen={voidOpen}
        onClose={() => {
          if (!busy) setVoidOpen(false);
        }}
        title="Void this invoice?"
        size="sm"
        actions={(
          <>
            <Button type="button" variant="outline" disabled={busy} onClick={() => setVoidOpen(false)}>Cancel</Button>
            <Button type="button" variant="destructive" disabled={busy} onClick={() => void confirmVoid()}>Void</Button>
          </>
        )}
      >
        <p className="text-sm text-foreground">
          {paid
            ? 'The receipt is reversed first, then the invoice. The customer ledger, sales, and VAT go back to where they were.'
            : 'A reversal is saved. The customer ledger, sales, and VAT go back to where they were before this invoice.'}
        </p>
      </Modal>

      <Modal
        isOpen={deleteOpen}
        onClose={() => {
          if (!busy) setDeleteOpen(false);
        }}
        title="Delete this proforma?"
        size="sm"
        actions={(
          <>
            <Button type="button" variant="outline" disabled={busy} onClick={() => setDeleteOpen(false)}>Cancel</Button>
            <Button type="button" variant="destructive" disabled={busy} onClick={() => void confirmDelete()}>Delete</Button>
          </>
        )}
      >
        <p className="text-sm text-foreground">Nothing has been posted to the accounts.</p>
      </Modal>
    </>
  );
}
