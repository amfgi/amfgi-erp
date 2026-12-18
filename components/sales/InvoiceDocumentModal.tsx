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
import { dubaiTodayYmd } from '@/lib/hr/payroll/calendar';
import { formatDate } from '@/lib/utils/formatters';
import { decimalToFils } from '@/lib/sales/invoicePosting';

import { DateField } from '@/components/ui/DateField';
type InvoiceLine = {
  id: string;
  item: string;
  description: string | null;
  quantity: number;
  unitPrice: number;
  /** Share of quantity x price billed on this line; 100 unless set on the proforma sheet. */
  percent?: number;
  unit?: string | null;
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

type FormOptions = {
  cashAccounts: Array<{ id: string; label: string }>;
  bankAccounts: Array<{ id: string; label: string }>;
  paymentAccountMemory?: PaymentAccountMemory;
};

const FIELD = 'mt-1.5 w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus-visible:border-ring disabled:cursor-not-allowed disabled:opacity-60';

function dubaiToday(): string {
  return dubaiTodayYmd();
}

async function readData<T>(response: Response): Promise<T> {
  const body = await response.json();
  if (!response.ok || !body.success) throw new Error(typeof body.error === 'string' ? body.error : 'Request failed');
  return body.data as T;
}

function moneyFromFils(fils: number): string {
  return formatMoney(fils);
}

/**
 * Payments, receipt voids, invoice void and payment documents for a posted invoice.
 * The invoice itself is written and posted on its A4 sheet (ProformaForm), so here it is read only.
 */
export default function InvoiceDocumentModal({
  invoiceId,
  canManage,
  onClose,
  onChanged,
}: {
  invoiceId: string;
  canManage: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [invoice, setInvoice] = useState<SalesInvoiceView | null>(null);
  const [options, setOptions] = useState<FormOptions | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [voidOpen, setVoidOpen] = useState(false);
  const [chequeVoidId, setChequeVoidId] = useState<string | null>(null);
  const [documentsDialogOpen, setDocumentsDialogOpen] = useState(false);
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
    fetch(`/api/sales/invoices/${invoiceId}`)
      .then((response) => readData<SalesInvoiceView>(response))
      .then((data) => {
        if (cancelled) return;
        setInvoice(data);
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

  const showBalance = invoice?.status === 'ISSUED' && Boolean(invoice.receivableAccountId);
  const liveReceipt = (invoice?.receipts ?? []).some((receipt) => !receipt.voided);

  useEffect(() => {
    if (!paymentOpen) return;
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
        if (memoryMovedOn) return;
        applyRememberedAccounts(data, paymentChoiceDirty.current);
      })
      .catch(() => {
        if (!cancelled) setOptions({ cashAccounts: [], bankAccounts: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [applyRememberedAccounts, paymentOpen]);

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

  const savedTotalFils = invoice ? decimalToFils(invoice.subtotal) + decimalToFils(invoice.vatAmount) : 0;

  function applySaved(next: SalesInvoiceView) {
    setInvoice(next);
    setError('');
    onChanged();
  }

  function openPayment() {
    setPostDate(dubaiToday());
    resetPaymentChoice();
    setPayAmount(invoice ? filsToDecimalString(invoice.openFils) : '');
    setError('');
    setPaymentOpen(true);
  }

  async function voidReceipt(receiptId: string, confirmed = false) {
    if (!invoice || busy) return;
    const receipt = invoice.receipts.find((row) => row.id === receiptId);
    if (!confirmed && receipt?.batchCheque && receipt.method === 'CHEQUE') {
      setChequeVoidId(receiptId);
      return;
    }
    setChequeVoidId(null);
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

  const childOpen = paymentOpen || voidOpen || documentsDialogOpen;
  const showReceive = Boolean(canManage && showBalance && (invoice?.openFils ?? 0) > 0);
  const showVoid = Boolean(canManage && invoice?.status === 'ISSUED');

  return (
    <>
      <Modal
        isOpen
        onClose={() => {
          if (!childOpen && !busy) onClose();
        }}
        title={invoice ? `Invoice ${invoice.invoiceNumber}` : 'Invoice'}
        description={invoice?.listStatus}
        size="lg"
        actions={(
          <>
            {showReceive ? <Button type="button" disabled={busy} onClick={openPayment}>Receive payment</Button> : null}
            {showVoid ? <Button type="button" variant="outline" disabled={busy} onClick={() => setVoidOpen(true)}>Void</Button> : null}
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>Close</Button>
          </>
        )}
      >
        {loading ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
        {error && !childOpen ? <p className="mb-3 text-sm text-destructive">{error}</p> : null}
        {!loading && invoice ? (
          <div className="flex flex-col gap-4">
            <div className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
              <p><span className="text-muted-foreground">Customer </span>{invoice.customer.name}</p>
              <p><span className="text-muted-foreground">Invoice date </span>{formatDate(invoice.invoiceDate)}</p>
            </div>
            <div className="ml-auto w-full max-w-xs text-sm">
              <div className="flex justify-between py-1"><span>Subtotal</span><span>{moneyFromFils(decimalToFils(invoice.subtotal))}</span></div>
              <div className="flex justify-between py-1"><span>VAT</span><span>{moneyFromFils(decimalToFils(invoice.vatAmount))}</span></div>
              <div className="flex justify-between border-t border-border py-2 font-semibold">
                <span>Total</span>
                <span>{moneyFromFils(savedTotalFils)}</span>
              </div>
              {showBalance ? (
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
            <PaymentDocuments
              kind="INVOICE"
              targetKey={invoice.id}
              canManage={canManage}
              onDialogChange={setDocumentsDialogOpen}
            />
          </div>
        ) : null}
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
          <p className="text-sm text-foreground">Open {moneyFromFils(invoice?.openFils ?? 0)}</p>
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
        isOpen={Boolean(chequeVoidId)}
        onClose={() => {
          if (!busy) setChequeVoidId(null);
        }}
        title="Void this cheque?"
        size="sm"
        actions={(
          <>
            <Button type="button" variant="outline" disabled={busy} onClick={() => setChequeVoidId(null)}>Cancel</Button>
            <Button type="button" variant="destructive" disabled={busy} onClick={() => chequeVoidId && void voidReceipt(chequeVoidId, true)}>Void cheque</Button>
          </>
        )}
      >
        <p className="text-sm text-foreground">This cheque covers every document in this payment. Voiding it voids all of them.</p>
      </Modal>

    </>
  );
}
