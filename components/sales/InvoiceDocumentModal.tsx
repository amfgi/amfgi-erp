'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import PaymentDocuments from '@/components/accounting/PaymentDocuments';
import Modal from '@/components/ui/Modal';
import SearchSelect from '@/components/ui/SearchSelect';
import { Button } from '@/components/ui/shadcn/button';
import {
  nextPaymentAccountMemory,
  selectionFromPaymentAccountMemory,
  type PaymentAccountMemory,
} from '@/lib/accounting/paymentAccountMemory';
import { filsToDecimalString, formatMoney } from '@/lib/accounting/rules';
import { documentDateProblem, EARLIER_OR_TODAY_MESSAGE } from '@/lib/documents/documentDateLimit';
import { dubaiTodayYmd } from '@/lib/hr/payroll/calendar';
import { formatDate } from '@/lib/utils/formatters';
import { useVatRate } from '@/lib/accounting/useVatRate';
import { CUSTOMER_LEDGER_CHOICE, decimalToFils, lineTotalFils, proformaVatFils } from '@/lib/sales/invoicePosting';

import { DateField } from '@/components/ui/DateField';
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
  paidFils: number;
  openFils: number;
  salesQueryId: string | null;
  purchaseOrderNumber: string | null;
  customer: { id: string; name: string };
  receivableAccountId: string | null;
  paymentJournalEntryId: string | null;
  lines: InvoiceLine[];
  receipts: Array<{
    id: string;
    date: string;
    amountFils: number;
    method: 'CASH' | 'CHEQUE';
    voided: boolean;
    cheque: { number: string; status: 'PENDING' | 'CLEARED' | 'VOID' | 'BOUNCED' } | null;
    batchCheque?: boolean;
  }>;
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
  paymentAccountMemory?: PaymentAccountMemory;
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
  const [documentsDialogOpen, setDocumentsDialogOpen] = useState(false);
  const [timing, setTiming] = useState<'later' | 'now'>('later');
  const [postDate, setPostDate] = useState(dubaiToday);
  const [paymentAccountId, setPaymentAccountId] = useState('');
  const [payMethod, setPayMethod] = useState<'CASH' | 'CHEQUE'>('CASH');
  const [bankAccountId, setBankAccountId] = useState('');
  const [chequeNumber, setChequeNumber] = useState('');
  const [chequeDate, setChequeDate] = useState('');
  const [payAmount, setPayAmount] = useState('');
  const paymentChoiceDirty = useRef(false);
  const memoryRevision = useRef(0);

  const applyRememberedAccounts = useCallback((source: FormOptions | null, keepUserEdits: boolean) => {
    const selection = selectionFromPaymentAccountMemory(
      source?.paymentAccountMemory,
      (source?.cashAccounts ?? []).map((account) => account.id),
      (source?.bankAccounts ?? []).map((account) => account.id),
    );
    if (!keepUserEdits) {
      setPayMethod(selection.method);
      setPaymentAccountId(selection.cashAccountId);
      setBankAccountId(selection.bankAccountId);
      return;
    }
    setPaymentAccountId((current) => current || selection.cashAccountId);
    setBankAccountId((current) => current || selection.bankAccountId);
  }, []);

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
  const showBalance = invoice?.status === 'ISSUED' && Boolean(invoice.receivableAccountId);
  const liveReceipt = (invoice?.receipts ?? []).some((receipt) => !receipt.voided);

  useEffect(() => {
    if (!editable && !convertOpen && !issueOpen && !paymentOpen) return;
    let cancelled = false;
    const revisionAtStart = memoryRevision.current;
    fetch('/api/sales/invoices/options')
      .then((response) => readData<FormOptions>(response))
      .then((data) => {
        if (cancelled) return;
        const memoryMovedOn = memoryRevision.current !== revisionAtStart;
        setOptions((current) => (
          memoryMovedOn && current
            ? { ...data, paymentAccountMemory: current.paymentAccountMemory }
            : data
        ));
        if (memoryMovedOn || (!convertOpen && !issueOpen && !paymentOpen)) return;
        applyRememberedAccounts(data, paymentChoiceDirty.current);
      })
      .catch(() => {
        if (!cancelled) setOptions({ customers: [], cashAccounts: [], bankAccounts: [], receivableLedgers: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [applyRememberedAccounts, editable, convertOpen, issueOpen, paymentOpen]);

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
    paymentChoiceDirty.current = false;
    applyRememberedAccounts(options, false);
    setChequeNumber('');
    setChequeDate('');
  }

  function choosePayMethod(value: string) {
    paymentChoiceDirty.current = true;
    setPayMethod(value === 'CHEQUE' ? 'CHEQUE' : 'CASH');
  }

  function chooseCashAccount(id: string) {
    paymentChoiceDirty.current = true;
    setPaymentAccountId(id);
  }

  function chooseBankAccount(id: string) {
    paymentChoiceDirty.current = true;
    setBankAccountId(id);
  }

  function noteUsedPaymentAccount() {
    memoryRevision.current += 1;
    const accountId = payMethod === 'CHEQUE' ? bankAccountId : paymentAccountId;
    setOptions((current) => {
      if (!current) return current;
      return {
        ...current,
        paymentAccountMemory: nextPaymentAccountMemory(current.paymentAccountMemory, payMethod, accountId),
      };
    });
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
      return { method: 'CHEQUE', bankAccountId, chequeNumber: chequeNumber.trim(), chequeDate, amount: payAmount };
    }
    return { method: 'CASH', paymentAccountId, amount: payAmount };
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
      if (timing === 'now') noteUsedPaymentAccount();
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
      if (timing === 'now') noteUsedPaymentAccount();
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
    setPayAmount(invoice ? filsToDecimalString(invoice.openFils) : '');
    setError('');
    setPaymentOpen(true);
  }

  async function voidReceipt(receiptId: string) {
    if (!invoice || busy) return;
    const receipt = invoice.receipts.find((row) => row.id === receiptId);
    if (receipt?.batchCheque && receipt.method === 'CHEQUE') {
      const confirmed = window.confirm('This cheque covers every document in this payment. Voiding it voids all of them.');
      if (!confirmed) return;
    }
    setBusy(true);
    setError('');
    try {
      const response = await fetch(`/api/sales/invoices/${invoice.id}/receipts/${receiptId}/void`, { method: 'POST' });
      applySaved(await readData<SalesInvoiceView>(response));
    } catch (voidError) {
      setError(voidError instanceof Error ? voidError.message : 'Could not void the receipt');
    } finally {
      setBusy(false);
    }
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
      noteUsedPaymentAccount();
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
  const childOpen = convertOpen || issueOpen || paymentOpen || voidOpen || deleteOpen || documentsDialogOpen;
  const showSave = editable && !creatingInvoice;
  const showIssue = Boolean(canManage && creatingInvoice);
  const showConvert = Boolean(canManage && invoice && invoice.status === 'DRAFT' && !invoice.salesQueryId);
  const showDelete = Boolean(canManage && invoice && invoice.status === 'DRAFT' && !invoice.salesQueryId && !invoice.receivableAccountId);
  const showReceive = Boolean(canManage && showBalance && (invoice?.openFils ?? 0) > 0);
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
                <DateField max={dubaiToday()} value={invoiceDate} disabled={!editable} onChange={(event) => setInvoiceDate(event.target.value)} className={FIELD} />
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
              {showBalance && invoice ? (
                <>
                  <div className="flex justify-between py-1"><span>Paid</span><span>{moneyFromFils(invoice.paidFils)}</span></div>
                  <div className="flex justify-between py-1 font-semibold"><span>Open</span><span>{moneyFromFils(invoice.openFils)}</span></div>
                </>
              ) : null}
            </div>
            {invoice && invoice.receipts.length > 0 ? (
              <div className="overflow-x-auto rounded-lg border border-border">
                <table className="w-full text-left text-sm">
                  <thead className="bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2 font-semibold">Date</th>
                      <th className="px-3 py-2 font-semibold">Method</th>
                      <th className="px-3 py-2 font-semibold">Amount</th>
                      <th className="px-3 py-2 font-semibold" />
                    </tr>
                  </thead>
                  <tbody>
                    {invoice.receipts.map((receipt) => {
                      const chequeStatus = receipt.cheque?.status === 'PENDING'
                        ? 'Pending'
                        : receipt.cheque?.status === 'CLEARED'
                          ? 'Cleared'
                          : receipt.cheque?.status === 'BOUNCED'
                            ? 'Bounced'
                            : '';
                      const methodLabel = receipt.method === 'CASH'
                        ? 'Cash'
                        : ['Cheque', receipt.cheque?.number, chequeStatus].filter(Boolean).join(' · ');
                      const canVoid = canManage && !receipt.voided && receipt.cheque?.status !== 'CLEARED';
                      return (
                        <tr key={receipt.id} className="border-t border-border">
                          <td className="px-3 py-2">{formatDate(receipt.date)}</td>
                          <td className="px-3 py-2">{methodLabel}</td>
                          <td className="px-3 py-2 tabular-nums">{moneyFromFils(receipt.amountFils)}</td>
                          <td className="px-3 py-2 text-right">
                            {receipt.voided ? <span className="text-muted-foreground">Void</span> : canVoid ? (
                              <button type="button" className="text-xs text-muted-foreground underline-offset-2 hover:underline" disabled={busy} onClick={() => void voidReceipt(receipt.id)}>
                                Void
                              </button>
                            ) : null}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : null}
            <label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Notes
              <textarea value={notes} disabled={!editable} rows={3} onChange={(event) => setNotes(event.target.value)} className={`${FIELD} resize-none`} />
            </label>
            {invoice?.id ? (
              <PaymentDocuments
                kind="INVOICE"
                targetKey={invoice.id}
                canManage={canManage}
                onDialogChange={setDocumentsDialogOpen}
              />
            ) : null}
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
            <select
              value={timing}
              onChange={(event) => {
                const now = event.target.value === 'now';
                setTiming(now ? 'now' : 'later');
                if (now) setPayAmount(filsToDecimalString(issueOpen ? subtotalFils + vatFils : savedTotalFils));
              }}
              className={FIELD}
            >
              <option value="later">Pay later</option>
              <option value="now">Paid now</option>
            </select>
          </label>
          <label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Date
            <DateField max={dubaiToday()} value={postDate} onChange={(event) => setPostDate(event.target.value)} className={FIELD} />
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
                Amount
                <input value={payAmount} inputMode="decimal" onChange={(event) => setPayAmount(event.target.value)} className={FIELD} />
              </label>
              <label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Method
                <select value={payMethod} onChange={(event) => choosePayMethod(event.target.value)} className={FIELD}>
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
                    onChange={chooseCashAccount}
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
                      onChange={chooseBankAccount}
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
                  <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Issue date
                    <p className="mt-1.5 text-sm font-normal normal-case text-foreground">{formatDate(dubaiToday())}</p>
                  </div>
                  <label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Cheque date
                    <DateField value={chequeDate} onChange={(event) => setChequeDate(event.target.value)} className={FIELD} />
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
        description="Amount defaults to the open balance."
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
          <p className="text-sm text-foreground">Open {moneyFromFils(invoice?.openFils ?? savedTotalFils)}</p>
          <label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Amount
            <input value={payAmount} inputMode="decimal" onChange={(event) => setPayAmount(event.target.value)} className={FIELD} />
          </label>
          {payMethod === 'CHEQUE' ? (
            <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Issue date
              <p className="mt-1.5 text-sm font-normal normal-case text-foreground">{formatDate(dubaiToday())}</p>
            </div>
          ) : (
            <label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Date
              <DateField min={invoice?.invoiceDate} max={dubaiToday()} value={postDate} onChange={(event) => setPostDate(event.target.value)} className={FIELD} />
            </label>
          )}
          <label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Method
            <select value={payMethod} onChange={(event) => choosePayMethod(event.target.value)} className={FIELD}>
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
                onChange={chooseCashAccount}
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
                  onChange={chooseBankAccount}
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
                Cheque date
                <DateField value={chequeDate} onChange={(event) => setChequeDate(event.target.value)} className={FIELD} />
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
          {(invoice?.receipts ?? []).some((receipt) => !receipt.voided && receipt.batchCheque)
            ? 'This cheque covers every document in this payment. Voiding it voids all of them. This invoice is voided after that. The other invoices stay.'
            : liveReceipt || invoice?.paymentJournalEntryId
              ? 'The receipts are reversed first, then the invoice. The customer ledger, sales, and VAT go back to where they were.'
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
