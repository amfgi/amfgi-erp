'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import toast from 'react-hot-toast';

import SearchSelect from '@/components/ui/SearchSelect';
import { Button } from '@/components/ui/shadcn/button';
import { Card, CardContent } from '@/components/ui/shadcn/card';
import { Input } from '@/components/ui/shadcn/input';
import { filsToDecimalString, formatMoney } from '@/lib/accounting/rules';
import { EARLIER_OR_TODAY_MESSAGE, documentDateProblem } from '@/lib/documents/documentDateLimit';
import { dubaiTodayYmd } from '@/lib/hr/payroll/calendar';

type AccountOption = { id: string; label: string; searchText?: string };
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
};
type PaymentRow = {
  id: string;
  date: string;
  amountFils: number;
  method: 'CASH' | 'CHEQUE';
  voided: boolean;
  cheque: { id: string; number: string; status: string; bankName: string } | null;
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
  payments: PaymentRow[];
};

const PICKER = 'h-9 w-full';

export default function PayBillPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const receipt = searchParams.get('receipt') ?? '';
  const [options, setOptions] = useState<ReceiptOption[]>([]);
  const [receiptsReady, setReceiptsReady] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [cashAccounts, setCashAccounts] = useState<AccountOption[]>([]);
  const [bankAccounts, setBankAccounts] = useState<AccountOption[]>([]);
  const [method, setMethod] = useState<'CASH' | 'CHEQUE'>('CASH');
  const [date, setDate] = useState(() => dubaiTodayYmd());
  const [amount, setAmount] = useState('');
  const [cashAccountId, setCashAccountId] = useState('');
  const [bankAccountId, setBankAccountId] = useState('');
  const [chequeNumber, setChequeNumber] = useState('');
  const [chequeDate, setChequeDate] = useState('');
  const [saving, setSaving] = useState(false);
  const [listQuery, setListQuery] = useState('');
  const [billFilter, setBillFilter] = useState<'unpaid' | 'paid' | 'all'>('unpaid');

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
        setCashAccounts(json.data?.cashAccounts ?? []);
        setBankAccounts(json.data?.bankAccounts ?? []);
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

  const moneyRows = useMemo(() => {
    if (!preview) return [];
    return [
      ['Supplier', preview.supplierName || '—'],
      ['Invoice', preview.supplierInvoiceNumber || '—'],
      ['Bill date', preview.billDate || '—'],
      ['Subtotal', formatMoney(preview.subtotalFils)],
      ['VAT', formatMoney(preview.taxFils)],
      ['Bill total', formatMoney(preview.totalFils)],
      ['Paid', formatMoney(preview.paidFils)],
      ['Open balance', formatMoney(preview.openFils)],
    ];
  }, [preview]);

  async function submit() {
    if (!preview || preview.cancelled || preview.openFils <= 0) return;
    const dateProblem = documentDateProblem(date, dubaiTodayYmd(), EARLIER_OR_TODAY_MESSAGE);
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
          date,
          amount,
          cashAccountId: method === 'CASH' ? cashAccountId : undefined,
          bankAccountId: method === 'CHEQUE' ? bankAccountId : undefined,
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

  async function voidPayment(paymentId: string) {
    const res = await fetch(`/api/accounting/payments/${paymentId}/void`, { method: 'POST' });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(json.error ?? 'Could not void the payment');
      return;
    }
    toast.success('Payment voided');
    if (preview) await loadPreview(preview.receiptNumber);
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-foreground">Pay bill</h1>
        <p className="text-sm text-muted-foreground">
          Pay the open supplier balance. Cash leaves the account you choose. A cheque stays in Cheques payable until it clears.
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
            </div>
            <div className="overflow-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-muted-foreground">
                    <th className="px-3 py-2 font-medium">Receipt</th>
                    <th className="px-3 py-2 font-medium">Supplier</th>
                    <th className="px-3 py-2 font-medium">Invoice</th>
                    <th className="px-3 py-2 font-medium">Bill date</th>
                    <th className="px-3 py-2 text-right font-medium">Subtotal</th>
                    <th className="px-3 py-2 text-right font-medium">VAT</th>
                    <th className="px-3 py-2 text-right font-medium">Bill total</th>
                    <th className="px-3 py-2 text-right font-medium">Paid</th>
                    <th className="px-3 py-2 text-right font-medium">Open</th>
                    <th className="px-3 py-2 font-medium">Status</th>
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
                      onClick={() => router.push(`/accounting/pay-bill?receipt=${encodeURIComponent(row.id)}`)}
                    >
                      <td className="px-3 py-2 font-medium">{row.id}</td>
                      <td className="px-3 py-2">{row.supplierName}</td>
                      <td className="px-3 py-2">{row.invoice || '—'}</td>
                      <td className="px-3 py-2">{row.billDate}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatMoney(row.subtotalFils)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatMoney(row.taxFils)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatMoney(row.totalFils)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatMoney(row.paidFils)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatMoney(row.openFils)}</td>
                      <td className="px-3 py-2">{row.openFils <= 0 ? 'Paid' : 'Unpaid'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {preview ? (
        <Card>
          <CardContent className="space-y-4 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-sm text-muted-foreground">Receipt</p>
                <h2 className="text-lg font-semibold">{preview.receiptNumber}</h2>
              </div>
              {receipt ? (
                <Button type="button" variant="outline" onClick={() => router.push('/accounting/pay-bill')}>Choose another</Button>
              ) : null}
            </div>
            <dl className="grid gap-2 sm:grid-cols-2">
              {moneyRows.map(([label, value]) => (
                <div key={label} className="flex items-center justify-between gap-3 border-b border-border/70 py-1 text-sm">
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="font-medium tabular-nums">{value}</dd>
                </div>
              ))}
            </dl>
            {preview.cancelled ? <p className="text-sm text-muted-foreground">This receipt is cancelled.</p> : null}
            {preview.openFils > 0 && !preview.cancelled ? (
              <div className="space-y-3 border-t border-border pt-3">
                <div className="text-sm text-muted-foreground">
                  {method === 'CASH' ? 'Account' : 'Bank account'}
                  <div className="mt-1 max-w-md">
                    {method === 'CASH' ? (
                      <SearchSelect
                        items={cashAccounts}
                        value={cashAccountId}
                        onChange={setCashAccountId}
                        openOnFocus
                        browseAllOnOpen
                        minCharactersToSearch={0}
                        placeholder="Petty cash or bank account"
                        inputProps={{ className: PICKER }}
                      />
                    ) : (
                      <SearchSelect
                        items={bankAccounts}
                        value={bankAccountId}
                        onChange={setBankAccountId}
                        openOnFocus
                        browseAllOnOpen
                        minCharactersToSearch={0}
                        placeholder="Bank"
                        inputProps={{ className: PICKER }}
                      />
                    )}
                  </div>
                </div>
                <label className="block max-w-md text-sm text-muted-foreground">Payment
                  <select
                    className="mt-1 flex h-9 w-full rounded-md border border-border bg-background px-3 text-sm text-foreground"
                    value={method}
                    onChange={(event) => setMethod(event.target.value === 'CHEQUE' ? 'CHEQUE' : 'CASH')}
                  >
                    <option value="CASH">Cash</option>
                    <option value="CHEQUE">Cheque</option>
                  </select>
                </label>
                <label className="block text-sm text-muted-foreground">Date
                  <Input className="mt-1 w-44" type="date" max={dubaiTodayYmd()} value={date} onChange={(event) => setDate(event.target.value)} />
                </label>
                <label className="block text-sm text-muted-foreground">Amount
                  <Input className="mt-1 w-44" inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} />
                </label>
                {method === 'CHEQUE' ? (
                  <>
                    <label className="block text-sm text-muted-foreground">Cheque number
                      <Input className="mt-1 max-w-xs" value={chequeNumber} onChange={(event) => setChequeNumber(event.target.value)} />
                    </label>
                    <label className="block text-sm text-muted-foreground">Cheque Date
                      <Input className="mt-1 w-44" type="date" value={chequeDate} onChange={(event) => setChequeDate(event.target.value)} />
                    </label>
                  </>
                ) : null}
                <Button type="button" disabled={saving} onClick={() => void submit()}>Save payment</Button>
              </div>
            ) : null}
            {preview.payments.length > 0 ? (
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-muted-foreground">
                    <th className="px-3 py-2 font-medium">Date</th>
                    <th className="px-3 py-2 font-medium">Method</th>
                    <th className="px-3 py-2 font-medium">Amount</th>
                    <th className="min-w-28 px-3 py-2 pl-8 font-medium">Status</th>
                    <th className="px-3 py-2" />
                  </tr>
                </thead>
                <tbody>
                  {preview.payments.map((payment) => (
                    <tr key={payment.id} className="border-b border-border/70">
                      <td className="px-3 py-2">{payment.date}</td>
                      <td className="px-3 py-2">{payment.method === 'CHEQUE' ? `Cheque ${payment.cheque?.number ?? ''}` : 'Cash'}</td>
                      <td className="px-3 py-2 tabular-nums">{formatMoney(payment.amountFils)}</td>
                      <td className="min-w-28 px-3 py-2 pl-8">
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
                      <td className="px-3 py-2 text-right">
                        {!payment.voided && payment.cheque?.status !== 'CLEARED' ? (
                          <Button type="button" variant="outline" size="sm" onClick={() => void voidPayment(payment.id)}>Void</Button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : null}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
