'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

import MoneyDirectionBadge from '@/components/accounting/MoneyDirectionBadge';
import PaymentAccountSelect from '@/components/accounting/PaymentAccountSelect';
import { DateField } from '@/components/ui/DateField';
import Modal from '@/components/ui/Modal';
import { Button } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import { shareFils, sumFils, type BatchShares } from '@/lib/accounting/batchPayment';
import { selectionFromPaymentAccountMemory, type PaymentAccountMemory } from '@/lib/accounting/paymentAccountMemory';
import type { PaymentAccountOption } from '@/lib/accounting/paymentAccountOptions';
import { readPaymentMethod, type PaymentMethod } from '@/lib/accounting/paymentMethod';
import { filsToDecimalString, formatMoney, parseMoney } from '@/lib/accounting/rules';
import { EARLIER_OR_TODAY_MESSAGE, documentDateProblem } from '@/lib/documents/documentDateLimit';
import { dubaiTodayYmd } from '@/lib/hr/payroll/calendar';

export type BatchPaymentRow = {
  id: string;
  primary: string;
  secondary: string;
  openFils: number;
  documentDate: string;
};

const FIELD = 'h-9 w-full';
const DEPOSIT_LATER = 'You choose the bank on the Cheques page, when this cheque is cleared.';

export default function BatchPaymentModal({
  kind,
  partyName,
  rows,
  onClose,
  onSaved,
}: {
  kind: 'invoices' | 'bills';
  partyName: string;
  rows: BatchPaymentRow[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const batchKey = useRef(crypto.randomUUID());
  const today = dubaiTodayYmd();
  const earliest = rows.reduce((max, row) => (row.documentDate > max ? row.documentDate : max), rows[0]?.documentDate ?? today);
  // Each document starts at its whole open balance; a smaller amount leaves the rest open on it.
  const [amounts, setAmounts] = useState<Record<string, string>>(() => (
    Object.fromEntries(rows.map((row) => [row.id, filsToDecimalString(row.openFils)]))
  ));
  const shares = rows.map((row) => {
    const amount = amounts[row.id] ?? '';
    const parsed = parseMoney(amount);
    const fils = parsed.ok ? parsed.fils : 0;
    return { row, amount, fils, leftFils: row.openFils - fils };
  });
  const openTotalFils = sumFils(rows.map((row) => row.openFils));
  const totalFils = sumFils(shares.map((share) => share.fils));
  const [cashAccounts, setCashAccounts] = useState<PaymentAccountOption[]>([]);
  const [bankAccounts, setBankAccounts] = useState<PaymentAccountOption[]>([]);
  const [method, setMethod] = useState<PaymentMethod>('CASH');
  const [date, setDate] = useState(today);
  const [cashAccountId, setCashAccountId] = useState('');
  const [bankAccountId, setBankAccountId] = useState('');
  const [chequeNumber, setChequeNumber] = useState('');
  const [chequeDate, setChequeDate] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const customerCheque = kind === 'invoices' && method === 'CHEQUE';

  useEffect(() => {
    let cancelled = false;
    const url = kind === 'invoices' ? '/api/sales/invoices/options' : '/api/accounting/pay-bills/accounts';
    void fetch(url, { cache: 'no-store' })
      .then(async (response) => {
        const body = await response.json().catch(() => ({}));
        if (!response.ok || cancelled) return;
        const cash = (body.data?.cashAccounts ?? []) as PaymentAccountOption[];
        const banks = (body.data?.bankAccounts ?? []) as PaymentAccountOption[];
        const memory = body.data?.paymentAccountMemory as PaymentAccountMemory | undefined;
        const selection = selectionFromPaymentAccountMemory(
          memory,
          cash.map((account) => account.id),
          banks.map((account) => account.id),
        );
        if (cancelled) return;
        setCashAccounts(cash);
        setBankAccounts(banks);
        setMethod(selection.method);
        setCashAccountId(selection.cashAccountId);
        setBankAccountId(selection.bankAccountId);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [kind]);

  const dateProblem = useMemo(() => {
    if (!date) return 'Enter a date.';
    if (documentDateProblem(date, today, EARLIER_OR_TODAY_MESSAGE)) return EARLIER_OR_TODAY_MESSAGE;
    if (earliest && date < earliest) return 'The date cannot be before the document date.';
    return '';
  }, [date, earliest, today]);

  async function submit() {
    if (saving) return;
    if (dateProblem) {
      setError(dateProblem);
      return;
    }
    try {
      for (const share of shares) shareFils(share.amount, share.row.openFils, share.row.primary);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Check the amounts.');
      return;
    }
    if (method === 'CASH' && !cashAccountId) {
      setError('Choose petty cash.');
      return;
    }
    if (method === 'DEPOSIT' && !bankAccountId) {
      setError('Choose a bank account.');
      return;
    }
    if (method === 'CHEQUE' && ((!customerCheque && !bankAccountId) || !chequeNumber.trim() || !chequeDate)) {
      setError(!customerCheque && !bankAccountId ? 'Choose a bank account.' : !chequeNumber.trim() ? 'Enter the cheque number.' : 'Enter the cheque date.');
      return;
    }
    const sentShares: BatchShares = Object.fromEntries(
      shares.map((share) => [share.row.id, { amount: share.amount.trim(), open: filsToDecimalString(share.row.openFils) }]),
    );
    setSaving(true);
    setError('');
    try {
      const response = await fetch(kind === 'invoices' ? '/api/sales/invoices/batch-payment' : '/api/accounting/pay-bills/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          batchKey: batchKey.current,
          shares: sentShares,
          method,
          date,
          paymentAccountId: method === 'DEPOSIT' ? bankAccountId : cashAccountId,
          cashAccountId,
          bankAccountId: method === 'CASH' || customerCheque ? undefined : bankAccountId,
          chequeNumber: method === 'CHEQUE' ? chequeNumber.trim() : undefined,
          chequeDate: method === 'CHEQUE' ? chequeDate : undefined,
          invoiceIds: kind === 'invoices' ? rows.map((row) => row.id) : undefined,
          receiptNumbers: kind === 'bills' ? rows.map((row) => row.id) : undefined,
        }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || body.success === false) {
        setError(typeof body.error === 'string' ? body.error : 'Could not save the payment');
        return;
      }
      onSaved();
    } catch {
      setError('Could not save the payment');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      isOpen
      onClose={() => {
        if (!saving) onClose();
      }}
      title={`${partyName} · ${rows.length}`}
      size="lg"
      actions={(
        <>
          <Button type="button" variant="outline" disabled={saving} onClick={onClose}>Cancel</Button>
          <Button type="button" disabled={saving} onClick={() => void submit()}>
            {kind === 'invoices' ? 'Receive payment' : 'Save payment'}
          </Button>
        </>
      )}
    >
      <div className="flex flex-col gap-3">
        <MoneyDirectionBadge type={kind === 'invoices' ? 'RECEIVABLE' : 'PAYABLE'} className="self-start" />
        <div className="max-h-64 overflow-auto rounded-md border border-border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-muted-foreground">
                <th className="px-3 py-1.5 font-medium">{kind === 'invoices' ? 'Invoice' : 'Bill'}</th>
                <th className="px-3 py-1.5 text-right font-medium">Open</th>
                <th className="w-36 px-3 py-1.5 text-right font-medium">{kind === 'invoices' ? 'Receive now' : 'Pay now'}</th>
                <th className="px-3 py-1.5 text-right font-medium">Left open</th>
              </tr>
            </thead>
            <tbody>
              {shares.map(({ row, amount, leftFils }) => (
                <tr key={row.id} className="border-b border-border/70 last:border-0">
                  <td className="px-3 py-1.5">
                    <div className="font-medium text-foreground">{row.primary}</div>
                    <div className="text-xs text-muted-foreground">{row.secondary}</div>
                  </td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{formatMoney(row.openFils)}</td>
                  <td className="px-3 py-1.5">
                    <Input
                      className="h-8 text-right tabular-nums"
                      inputMode="decimal"
                      aria-label={`Amount for ${row.primary}`}
                      disabled={saving}
                      value={amount}
                      onChange={(event) => {
                        setError('');
                        setAmounts((current) => ({ ...current, [row.id]: event.target.value }));
                      }}
                    />
                  </td>
                  <td className={leftFils < 0 ? 'px-3 py-1.5 text-right tabular-nums text-destructive' : 'px-3 py-1.5 text-right tabular-nums'}>
                    {formatMoney(leftFils)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="flex items-center justify-between text-sm">
          <span className="text-muted-foreground">{`Open ${formatMoney(openTotalFils)} · Left open ${formatMoney(openTotalFils - totalFils)}`}</span>
          <span className="font-semibold tabular-nums">{`Total ${formatMoney(totalFils)}`}</span>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1.5 text-sm text-muted-foreground">
            Payment
            <select
              className="flex h-9 w-full rounded-md border border-border bg-background px-3 text-sm text-foreground"
              value={method}
              onChange={(event) => setMethod(readPaymentMethod(event.target.value))}
            >
              <option value="CASH">Cash</option>
              <option value="DEPOSIT">Deposit</option>
              <option value="CHEQUE">Cheque</option>
            </select>
          </label>
          {method === 'CASH' ? (
            <label className="flex flex-col gap-1.5 text-sm text-muted-foreground">
              Petty cash
              <PaymentAccountSelect
                items={cashAccounts}
                value={cashAccountId}
                onChange={setCashAccountId}
                placeholder="Petty cash"
                className={FIELD}
              />
            </label>
          ) : customerCheque ? null : (
            <label className="flex flex-col gap-1.5 text-sm text-muted-foreground">
              Bank
              <PaymentAccountSelect
                items={bankAccounts}
                value={bankAccountId}
                onChange={setBankAccountId}
                placeholder="Bank"
                className={FIELD}
              />
            </label>
          )}
          <label className="flex flex-col gap-1.5 text-sm text-muted-foreground">
            {kind === 'invoices' ? 'Receipt date' : 'Issue date'}
            <DateField className="w-full" min={earliest} max={today} value={date} onChange={(event) => setDate(event.target.value)} />
          </label>
          {method === 'CHEQUE' ? (
            <>
              <label className="flex flex-col gap-1.5 text-sm text-muted-foreground">
                Cheque number
                <Input value={chequeNumber} onChange={(event) => setChequeNumber(event.target.value)} />
              </label>
              <label className="flex flex-col gap-1.5 text-sm text-muted-foreground">
                Cheque date
                <DateField className="w-full" value={chequeDate} onChange={(event) => setChequeDate(event.target.value)} />
              </label>
            </>
          ) : null}
        </div>
        {customerCheque ? <p className="text-xs text-muted-foreground">{DEPOSIT_LATER}</p> : null}
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
      </div>
    </Modal>
  );
}
