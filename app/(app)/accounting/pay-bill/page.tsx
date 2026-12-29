'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Ban, Eye, Layers } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import toast from 'react-hot-toast';

import BatchPaymentModal from '@/components/accounting/BatchPaymentModal';
import MoneyDirectionBadge from '@/components/accounting/MoneyDirectionBadge';
import PaymentAccountSelect from '@/components/accounting/PaymentAccountSelect';
import PaymentDocuments from '@/components/accounting/PaymentDocuments';
import { Badge } from '@/components/ui/shadcn/badge';
import { Button } from '@/components/ui/shadcn/button';
import { Card, CardContent } from '@/components/ui/shadcn/card';
import { Input } from '@/components/ui/shadcn/input';
import { selectionFromPaymentAccountMemory } from '@/lib/accounting/paymentAccountMemory';
import type { PaymentAccountOption } from '@/lib/accounting/paymentAccountOptions';
import { paymentMethodLabel, readPaymentMethod, type PaymentMethod } from '@/lib/accounting/paymentMethod';
import { filsToDecimalString, formatMoney } from '@/lib/accounting/rules';
import { EARLIER_OR_TODAY_MESSAGE, documentDateProblem } from '@/lib/documents/documentDateLimit';
import { dubaiTodayYmd } from '@/lib/hr/payroll/calendar';
import { formatDate } from '@/lib/utils/formatters';
import type { SupplierPayable } from '@/lib/suppliers/supplierLedger';
import { cn } from '@/lib/utils';

import { DateField } from '@/components/ui/DateField';
import { openOnDoubleClick, RowActionsCell, RowActionsHead } from '@/components/ui/RowActions';
import { ListTable, TuckedCells } from '@/components/ui/ListTable';
type ReceiptOption = {
  id: string;
  label: string;
  searchText: string;
  supplierName: string;
  invoice: string;
  billDate: string;
  subtotalFils: number;
  taxFils: number;
  totalFils: number;
  paidFils: number;
  openFils: number;
  supplierId: string | null;
};
type PaymentRow = {
  id: string;
  date: string;
  amountFils: number;
  method: PaymentMethod;
  voided: boolean;
  cheque: { id: string; number: string; status: string; bankName: string } | null;
  batchCheque?: boolean;
};
type Preview = {
  receiptNumber: string;
  supplierName: string;
  supplierInvoiceNumber: string | null;
  billDate: string | null;
  subtotalFils: number;
  taxFils: number;
  totalFils: number;
  paidFils: number;
  openFils: number;
  cancelled: boolean;
  supplierPayable: SupplierPayable | null;
  payments: PaymentRow[];
};

const PICKER = 'h-9 w-full';
const CONTROL = 'flex h-9 w-full rounded-md border border-border bg-background px-3 text-sm text-foreground';

function PayField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex min-w-0 flex-col gap-1.5 text-sm text-muted-foreground">
      <span>{label}</span>
      {children}
    </label>
  );
}

function MethodPane({ show, children }: { show: boolean; children: ReactNode }) {
  return (
    <div
      className={
        show
          ? 'relative opacity-100 transition-opacity duration-300 ease-out motion-reduce:transition-none'
          : 'pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-300 ease-out motion-reduce:transition-none'
      }
      inert={show ? undefined : true}
      aria-hidden={show ? undefined : true}
    >
      {children}
    </div>
  );
}

function MethodReveal({ open, children }: { open: boolean; children: ReactNode }) {
  return (
    <div
      className={
        open
          ? 'grid grid-rows-[1fr] opacity-100 transition-[grid-template-rows,opacity] duration-300 ease-out motion-reduce:transition-none'
          : 'pointer-events-none grid grid-rows-[0fr] opacity-0 transition-[grid-template-rows,opacity] duration-300 ease-out motion-reduce:transition-none'
      }
      inert={open ? undefined : true}
      aria-hidden={open ? undefined : true}
    >
      <div className="overflow-hidden">
        <div className="grid gap-3 pt-3 sm:grid-cols-2">{children}</div>
      </div>
    </div>
  );
}

export default function PayBillPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const receipt = searchParams.get('receipt') ?? '';
  const [options, setOptions] = useState<ReceiptOption[]>([]);
  const [receiptsReady, setReceiptsReady] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [cashAccounts, setCashAccounts] = useState<PaymentAccountOption[]>([]);
  const [bankAccounts, setBankAccounts] = useState<PaymentAccountOption[]>([]);
  const [method, setMethod] = useState<PaymentMethod>('CASH');
  const [date, setDate] = useState(() => dubaiTodayYmd());
  const [amount, setAmount] = useState('');
  const [cashAccountId, setCashAccountId] = useState('');
  const [bankAccountId, setBankAccountId] = useState('');
  const [chequeNumber, setChequeNumber] = useState('');
  const [chequeDate, setChequeDate] = useState('');
  const [saving, setSaving] = useState(false);
  const [listQuery, setListQuery] = useState('');
  const [billFilter, setBillFilter] = useState<'unpaid' | 'paid' | 'all'>('unpaid');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [batchOpen, setBatchOpen] = useState(false);
  const paymentChoiceDirty = useRef(false);
  const accountsMemoryApplied = useRef(false);

  const loadPreview = useCallback(async (receiptNumber: string) => {
    const res = await fetch(`/api/accounting/pay-bills/${encodeURIComponent(receiptNumber)}`, { cache: 'no-store' });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(json.error ?? 'Could not load this bill');
      setPreview(null);
      return;
    }
    const next = json.data as Preview;
    setPreview(next);
    setAmount(next.openFils > 0 ? filsToDecimalString(next.openFils) : '');
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void (async () => {
        const res = await fetch('/api/accounting/pay-bills/accounts', { cache: 'no-store' });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) return;
        const cash = (json.data?.cashAccounts ?? []) as PaymentAccountOption[];
        const banks = (json.data?.bankAccounts ?? []) as PaymentAccountOption[];
        setCashAccounts(cash);
        setBankAccounts(banks);
        const selection = selectionFromPaymentAccountMemory(
          json.data?.paymentAccountMemory,
          cash.map((account) => account.id),
          banks.map((account) => account.id),
        );
        if (accountsMemoryApplied.current) return;
        accountsMemoryApplied.current = true;
        if (paymentChoiceDirty.current) {
          setCashAccountId((current) => current || selection.cashAccountId);
          setBankAccountId((current) => current || selection.bankAccountId);
          return;
        }
        setMethod(selection.method);
        setCashAccountId(selection.cashAccountId);
        setBankAccountId(selection.bankAccountId);
      })();
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!receipt) {
      setPreview(null);
      return;
    }
    const timer = window.setTimeout(() => {
      void loadPreview(receipt);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [receipt, loadPreview]);

  const searchReceipts = useCallback(async (query: string) => {
    try {
      const res = await fetch(`/api/accounting/pay-bills?q=${encodeURIComponent(query)}`, { cache: 'no-store' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) return;
      setOptions(json.data ?? []);
    } finally {
      setReceiptsReady(true);
    }
  }, []);

  useEffect(() => {
    if (receipt) return;
    const timer = window.setTimeout(() => {
      void searchReceipts('');
    }, 0);
    return () => window.clearTimeout(timer);
  }, [receipt, searchReceipts]);

  const visibleReceipts = useMemo(() => {
    const needle = listQuery.trim().toLowerCase();
    return options.filter((row) => {
      const paid = row.openFils <= 0;
      if (billFilter === 'unpaid' && paid) return false;
      if (billFilter === 'paid' && !paid) return false;
      return !needle || row.searchText.includes(needle);
    });
  }, [billFilter, listQuery, options]);

  useEffect(() => {
    setSelectedIds([]);
    setBatchOpen(false);
  }, [listQuery, billFilter]);

  const picked = useMemo(
    () => options.filter((row) => selectedIds.includes(row.id)),
    [options, selectedIds],
  );
  const oneSupplier = picked.length >= 2 && new Set(picked.map((row) => row.supplierId).filter(Boolean)).size === 1;
  const mixedSuppliers = picked.length >= 2 && !oneSupplier;

  async function submit() {
    if (!preview || preview.cancelled || preview.openFils <= 0) return;
    const paymentDate = date;
    const dateProblem = documentDateProblem(paymentDate, dubaiTodayYmd(), EARLIER_OR_TODAY_MESSAGE);
    if (dateProblem) {
      toast.error(dateProblem);
      return;
    }
    if (method === 'CHEQUE' && !chequeDate.trim()) {
      toast.error('Enter the cheque date.');
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(`/api/accounting/pay-bills/${encodeURIComponent(preview.receiptNumber)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          method,
          date: paymentDate,
          amount,
          openBefore: filsToDecimalString(preview.openFils),
          cashAccountId: method === 'CASH' ? cashAccountId : undefined,
          bankAccountId: method === 'CASH' ? undefined : bankAccountId,
          chequeNumber: method === 'CHEQUE' ? chequeNumber : undefined,
          chequeDate: method === 'CHEQUE' ? chequeDate : undefined,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json.error ?? 'Could not save the payment');
        return;
      }
      toast.success(method === 'CHEQUE' ? 'Cheque issued' : 'Payment saved');
      setChequeNumber('');
      setChequeDate('');
      await loadPreview(preview.receiptNumber);
    } finally {
      setSaving(false);
    }
  }

  async function voidPayment(payment: PaymentRow) {
    if (payment.batchCheque && payment.method === 'CHEQUE') {
      const confirmed = window.confirm('This cheque covers every document in this payment. Voiding it voids all of them.');
      if (!confirmed) return;
    }
    const res = await fetch(`/api/accounting/payments/${payment.id}/void`, { method: 'POST' });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(json.error ?? 'Could not void the payment');
      return;
    }
    toast.success('Payment voided');
    if (preview) await loadPreview(preview.receiptNumber);
    await searchReceipts('');
  }

  return (
    <div className="flex flex-col gap-3">
      <div>
        <h1 className="text-xl font-semibold text-foreground">Pay bill</h1>
        <p className="text-sm text-muted-foreground">
          Pay the open supplier balance. Cash leaves petty cash. A deposit leaves the bank you choose. A cheque stays in Cheques payable until it clears.
        </p>
      </div>

      {!receipt ? (
        <Card>
          <CardContent className="p-0">
            <div className="flex flex-wrap items-end gap-3 border-b border-border p-4">
              <label className="block text-sm text-muted-foreground">Status
                <select
                  className="mt-1 flex h-9 w-36 rounded-md border border-border bg-background px-3 text-sm text-foreground"
                  value={billFilter}
                  onChange={(event) => setBillFilter(event.target.value === 'paid' ? 'paid' : event.target.value === 'all' ? 'all' : 'unpaid')}
                >
                  <option value="unpaid">Unpaid</option>
                  <option value="paid">Paid</option>
                  <option value="all">All</option>
                </select>
              </label>
              <label className="block text-sm text-muted-foreground">Search
                <Input
                  className="mt-1 w-64 max-w-full"
                  value={listQuery}
                  placeholder="Receipt, supplier, or invoice"
                  onChange={(event) => setListQuery(event.target.value)}
                />
              </label>
              {oneSupplier || mixedSuppliers ? (
                <div className="ml-auto flex h-9 items-center">
                  {oneSupplier ? (
                    <Button
                      type="button"
                      className="h-9 gap-2 rounded-lg px-3.5 shadow-[0_1px_0_rgba(255,255,255,0.12)_inset,0_8px_18px_rgba(0,0,0,0.28)]"
                      onClick={() => setBatchOpen(true)}
                    >
                      <Layers className="size-4" />
                      Open Bills
                      <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary-foreground/15 px-1.5 text-xs font-semibold tabular-nums">
                        {picked.length}
                      </span>
                    </Button>
                  ) : (
                    <p className="text-sm text-muted-foreground">Select bills for one supplier.</p>
                  )}
                </div>
              ) : null}
            </div>
            <ListTable>
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-muted-foreground">
                    <th data-list-aside="" className="w-10 px-3 py-2" />
                    <th className="px-3 py-2 font-medium">Receipt</th>
                    <th className="px-3 py-2 font-medium">Supplier</th>
                    <th className="px-3 py-2 font-medium">Invoice</th>
                    <th className="list-tuck px-3 py-2 font-medium">Bill date</th>
                    <th className="px-3 py-2 text-right font-medium">Bill total</th>
                    <th className="px-3 py-2 text-right font-medium">Paid</th>
                    <th className="px-3 py-2 text-right font-medium">Open</th>
                    <th className="px-3 py-2 font-medium">Status</th>
                    <RowActionsHead />
                  </tr>
                </thead>
                <tbody>
                  {!receiptsReady ? (
                    <tr>
                      <td className="px-3 py-4 text-muted-foreground" colSpan={10}>Loading…</td>
                    </tr>
                  ) : visibleReceipts.length === 0 ? (
                    <tr>
                      <td className="px-3 py-4 text-muted-foreground" colSpan={10}>
                        {billFilter === 'paid' ? 'No paid bills.' : billFilter === 'all' ? 'No bills.' : 'No unpaid bills.'}
                      </td>
                    </tr>
                  ) : visibleReceipts.map((row) => (
                    <tr
                      key={row.id}
                      className="cursor-pointer border-b border-border/70 hover:bg-muted/40"
                      {...openOnDoubleClick(() => router.push(`/accounting/pay-bill?receipt=${encodeURIComponent(row.id)}`))}
                    >
                      <td className="px-3 py-2">
                        {row.openFils > 0 && row.supplierId ? (
                          <input
                            type="checkbox"
                            aria-label={`Select ${row.id}`}
                            checked={selectedIds.includes(row.id)}
                            onChange={(event) => {
                              setSelectedIds((current) => (
                                event.target.checked
                                  ? [...current, row.id]
                                  : current.filter((id) => id !== row.id)
                              ));
                            }}
                          />
                        ) : null}
                      </td>
                      <td className="px-3 py-2 font-medium">
                        {row.id}
                        <TuckedCells items={[{ label: 'Bill date', value: row.billDate }]} />
                      </td>
                      <td className="px-3 py-2">{row.supplierName}</td>
                      <td className="px-3 py-2">{row.invoice || '—'}</td>
                      <td className="list-tuck px-3 py-2">{row.billDate}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatMoney(row.totalFils)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatMoney(row.paidFils)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatMoney(row.openFils)}</td>
                      <td className="px-3 py-2">
                        {row.openFils <= 0 ? 'Paid' : row.paidFils > 0 ? (
                          <span className="inline-flex whitespace-nowrap rounded-full bg-sky-600 px-2 py-0.5 text-xs font-semibold text-white">Part paid</span>
                        ) : 'Unpaid'}
                      </td>
                      <RowActionsCell
                        actions={[{ label: 'View', icon: Eye, href: `/accounting/pay-bill?receipt=${encodeURIComponent(row.id)}` }]}
                      />
                    </tr>
                  ))}
                </tbody>
              </table>
            </ListTable>
          </CardContent>
        </Card>
      ) : null}

      {preview ? (
        <Card>
          <CardContent className="flex flex-col gap-3 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-lg font-semibold">{preview.receiptNumber}</h2>
                  <Badge variant="outline">
                    {preview.cancelled ? 'Cancelled' : preview.openFils <= 0 ? 'Paid' : preview.paidFils > 0 ? 'Part paid' : 'Unpaid'}
                  </Badge>
                </div>
                <p className="mt-1 text-sm text-muted-foreground">
                  {preview.supplierName || '—'}
                  {' · '}
                  {preview.supplierInvoiceNumber ? `Invoice ${preview.supplierInvoiceNumber}` : 'No invoice number'}
                  {' · '}
                  {preview.billDate ? formatDate(preview.billDate) : 'No bill date'}
                </p>
              </div>
              {receipt ? (
                <Button type="button" variant="outline" onClick={() => router.push('/accounting/pay-bill')}>Choose another</Button>
              ) : null}
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
              {([
                ['Subtotal', preview.subtotalFils],
                ['VAT', preview.taxFils],
                ['Bill total', preview.totalFils],
                ['Paid', preview.paidFils],
                ['Open', preview.openFils],
              ] as const).map(([label, fils]) => (
                <div key={label} className="rounded-md border border-border px-3 py-1.5">
                  <p className="text-xs text-muted-foreground">{label}</p>
                  <p className={cn('text-sm tabular-nums', label === 'Open' ? 'font-semibold' : 'font-medium')}>{formatMoney(fils)}</p>
                </div>
              ))}
            </div>
            {preview.supplierPayable && preview.supplierPayable.otherEntriesFils !== 0 ? (
              <p className="text-sm text-muted-foreground">
                {`Manual journal entries ${preview.supplierPayable.otherEntriesFils > 0 ? 'add' : 'take off'} ${formatMoney(Math.abs(preview.supplierPayable.otherEntriesFils))} ${preview.supplierPayable.otherEntriesFils > 0 ? 'to' : 'from'} what this supplier is owed. With them, ${preview.supplierPayable.payableFils < 0 ? 'the supplier is paid ahead by' : 'the total owed is'} ${formatMoney(Math.abs(preview.supplierPayable.payableFils))}. They are not taken off any one bill.`}
              </p>
            ) : null}
            {preview.cancelled ? <p className="text-sm text-muted-foreground">This receipt is cancelled.</p> : null}
            {preview.openFils > 0 && !preview.cancelled ? (
              <div className="flex flex-col gap-3 rounded-lg border border-border p-3">
                <div className="flex items-center gap-2">
                  <p className="text-sm font-medium text-foreground">Payment</p>
                  <MoneyDirectionBadge type="PAYABLE" />
                </div>
                  <div className="flex flex-col">
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1fr]">
                      <div className="relative min-w-0">
                        <MethodPane show={method === 'CASH'}>
                          <PayField label="Petty cash">
                            <PaymentAccountSelect
                              items={cashAccounts}
                              value={cashAccountId}
                              onChange={(id) => {
                                paymentChoiceDirty.current = true;
                                setCashAccountId(id);
                              }}
                              placeholder="Petty cash"
                              className={PICKER}
                            />
                          </PayField>
                        </MethodPane>
                        <MethodPane show={method !== 'CASH'}>
                          <PayField label="Bank account">
                            <PaymentAccountSelect
                              items={bankAccounts}
                              value={bankAccountId}
                              onChange={(id) => {
                                paymentChoiceDirty.current = true;
                                setBankAccountId(id);
                              }}
                              placeholder="Bank"
                              className={PICKER}
                            />
                          </PayField>
                        </MethodPane>
                      </div>
                      <PayField label="Payment">
                        <select
                          className={CONTROL}
                          value={method}
                          onChange={(event) => {
                            paymentChoiceDirty.current = true;
                            setMethod(readPaymentMethod(event.target.value));
                          }}
                        >
                          <option value="CASH">Cash</option>
                          <option value="DEPOSIT">Deposit</option>
                          <option value="CHEQUE">Cheque</option>
                        </select>
                      </PayField>
                      <PayField label="Issue date">
                        <DateField className="w-full" max={dubaiTodayYmd()} value={date} onChange={(event) => setDate(event.target.value)} />
                      </PayField>
                      <PayField label="Amount">
                        <Input inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} />
                      </PayField>
                    </div>
                    <MethodReveal open={method === 'CHEQUE'}>
                      <PayField label="Cheque number">
                        <Input value={chequeNumber} onChange={(event) => setChequeNumber(event.target.value)} />
                      </PayField>
                      <PayField label="Cheque date">
                        <DateField className="w-full" value={chequeDate} onChange={(event) => setChequeDate(event.target.value)} />
                      </PayField>
                    </MethodReveal>
                  </div>
                </div>
              ) : null}
            {preview.payments.length > 0 ? (
              <div className="flex flex-col gap-2">
                <p className="text-sm font-medium text-foreground">Payments</p>
                <ListTable className="rounded-lg border border-border">
              <table className="w-full table-fixed text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-muted-foreground">
                    <th className="w-36 px-3 py-2 font-medium">Date</th>
                    <th className="w-48 px-3 py-2 font-medium">Method</th>
                    <th className="w-32 px-3 py-2 font-medium">Amount</th>
                    <th className="px-3 py-2 font-medium">Status</th>
                    <RowActionsHead className="w-14" />
                  </tr>
                </thead>
                <tbody>
                  {preview.payments.map((payment) => (
                    <tr key={payment.id} className="border-b border-border/70 last:border-0">
                      <td className="px-3 py-2">{formatDate(payment.date)}</td>
                      <td className="px-3 py-2">{payment.method === 'CHEQUE' ? `Cheque ${payment.cheque?.number ?? ''}` : paymentMethodLabel(payment.method)}</td>
                      <td className="px-3 py-2 tabular-nums">{formatMoney(payment.amountFils)}</td>
                      <td className="px-3 py-2">
                        {payment.cheque?.status === 'BOUNCED'
                          ? 'Bounced'
                          : payment.cheque?.status === 'CLEARED'
                            ? 'Cleared'
                            : payment.cheque?.status === 'PENDING'
                              ? 'Pending'
                              : payment.voided
                                ? 'Void'
                                : 'Paid'}
                      </td>
                      <RowActionsCell
                        actions={[
                          !payment.voided && payment.cheque?.status !== 'CLEARED' && {
                            label: 'Void payment',
                            icon: Ban,
                            tone: 'danger',
                            onClick: () => void voidPayment(payment),
                          },
                        ]}
                      />
                    </tr>
                  ))}
                </tbody>
              </table>
                </ListTable>
              </div>
            ) : null}
            <PaymentDocuments kind="BILL" targetKey={preview.receiptNumber} canManage className="border-0 pt-0" />
            {preview.openFils > 0 && !preview.cancelled ? (
              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" disabled={saving} onClick={() => router.push('/accounting/pay-bill')}>Cancel</Button>
                <Button type="button" disabled={saving} onClick={() => void submit()}>Save payment</Button>
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}
      {batchOpen && oneSupplier && picked[0]?.supplierId ? (
        <BatchPaymentModal
          kind="bills"
          partyName={picked[0].supplierName}
          rows={picked.map((row) => ({
            id: row.id,
            primary: row.id,
            secondary: [row.invoice, row.billDate].filter(Boolean).join(' · '),
            openFils: row.openFils,
            documentDate: row.billDate.slice(0, 10),
          }))}
          onClose={() => setBatchOpen(false)}
          onSaved={() => {
            setBatchOpen(false);
            setSelectedIds([]);
            void searchReceipts('');
          }}
        />
      ) : null}
    </div>
  );
}
