'use client';

import { useState } from 'react';

import PaymentAccountSelect from '@/components/accounting/PaymentAccountSelect';
import { DateField } from '@/components/ui/DateField';
import Modal from '@/components/ui/Modal';
import { Button } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import { selectionFromPaymentAccountMemory, type PaymentAccountMemory } from '@/lib/accounting/paymentAccountMemory';
import type { PaymentAccountOption } from '@/lib/accounting/paymentAccountOptions';
import { filsToDecimalString, formatMoney, parseMoney } from '@/lib/accounting/rules';
import { dubaiTodayYmd } from '@/lib/hr/payroll/calendar';
import type { SalaryMonthDetail, SalaryMonthLine } from '@/lib/hr/payroll/salaryMonths';
import { suggestedPayFils } from '@/lib/hr/payroll/salaryPosting';
import { readApiJson } from '@/lib/utils/readApiResponse';

type PayMethod = 'CASH' | 'DEPOSIT';

export type SalaryPaymentChoices = {
  cashAccounts: PaymentAccountOption[];
  bankAccounts: PaymentAccountOption[];
  paymentAccountMemory?: PaymentAccountMemory;
};

/** What to offer for each employee. Nothing to pay this way stays blank, so that employee is left out. */
function suggestedAmounts(lines: SalaryMonthLine[], method: PayMethod): Record<string, string> {
  return Object.fromEntries(lines.map((line) => {
    const fils = suggestedPayFils(line, method);
    return [line.id, fils > 0 ? filsToDecimalString(fils) : ''];
  }));
}

export default function PaySalaryModal({
  run,
  lines,
  choices,
  onClose,
  onSaved,
}: {
  run: Pick<SalaryMonthDetail, 'id' | 'month' | 'label'>;
  lines: SalaryMonthLine[];
  choices: SalaryPaymentChoices;
  onClose: () => void;
  onSaved: () => void;
}) {
  const today = dubaiTodayYmd();
  const [remembered] = useState(() => selectionFromPaymentAccountMemory(
    choices.paymentAccountMemory,
    choices.cashAccounts.map((row) => row.id),
    choices.bankAccounts.map((row) => row.id),
  ));
  const [method, setMethod] = useState<PayMethod>(remembered.method === 'DEPOSIT' ? 'DEPOSIT' : 'CASH');
  const [cashAccountId, setCashAccountId] = useState(remembered.cashAccountId);
  const [bankAccountId, setBankAccountId] = useState(remembered.bankAccountId);
  const [date, setDate] = useState(today);
  const [amounts, setAmounts] = useState(() => suggestedAmounts(lines, method));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const hasWps = lines.some((line) => line.wpsFils);

  const shares = lines.map((line) => {
    const text = (amounts[line.id] ?? '').trim();
    const parsed = parseMoney(text);
    return { line, text, valid: text === '' || parsed.ok, fils: parsed.ok ? parsed.fils : 0 };
  });
  const totalFils = shares.reduce((sum, share) => sum + share.fils, 0);

  async function submit() {
    if (saving) return;
    const wrong = shares.find((share) => !share.valid || share.fils > share.line.openFils);
    if (wrong) {
      setError(wrong.valid
        ? `${wrong.line.employeeName} has ${formatMoney(wrong.line.openFils)} left to be paid.`
        : `Check the amount for ${wrong.line.employeeName}.`);
      return;
    }
    const paying = shares.filter((share) => share.fils > 0);
    const accountId = method === 'DEPOSIT' ? bankAccountId : cashAccountId;
    if (paying.length === 0) return setError('Enter an amount for at least one employee.');
    if (!date) return setError('Enter a date.');
    if (!accountId) return setError(method === 'DEPOSIT' ? 'Choose a bank account.' : 'Choose petty cash.');
    setSaving(true);
    setError('');
    try {
      const res = await fetch(`/api/hr/payroll/runs/${run.id}/payments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          date,
          method,
          accountId,
          lines: paying.map((share) => ({ lineId: share.line.id, amount: filsToDecimalString(share.fils), openFils: share.line.openFils })),
        }),
      });
      const json = await readApiJson(res);
      if (res.ok && json?.success) {
        onSaved();
        return;
      }
      setError(json?.error ?? 'Could not save the payment');
    } catch {
      setError('Could not save the payment');
    }
    setSaving(false);
  }

  return (
    <Modal
      isOpen
      onClose={() => {
        if (!saving) onClose();
      }}
      title={`Pay salary · ${run.label}`}
      size="lg"
      actions={(
        <>
          <Button type="button" variant="outline" disabled={saving} onClick={onClose}>Cancel</Button>
          <Button type="button" disabled={saving} onClick={() => void submit()}>{saving ? 'Saving…' : 'Save payment'}</Button>
        </>
      )}
    >
      <div className="flex flex-col gap-3">
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="flex flex-col gap-1.5 text-sm text-muted-foreground">
            Payment
            <select
              className="flex h-9 w-full rounded-md border border-border bg-background px-3 text-sm text-foreground"
              value={method}
              disabled={saving}
              onChange={(event) => {
                const next: PayMethod = event.target.value === 'DEPOSIT' ? 'DEPOSIT' : 'CASH';
                setError('');
                setMethod(next);
                setAmounts(suggestedAmounts(lines, next));
              }}
            >
              <option value="CASH">Cash</option>
              <option value="DEPOSIT">Bank transfer</option>
            </select>
          </label>
          <label className="flex flex-col gap-1.5 text-sm text-muted-foreground">
            {method === 'DEPOSIT' ? 'Bank' : 'Petty cash'}
            <PaymentAccountSelect
              key={method}
              items={method === 'DEPOSIT' ? choices.bankAccounts : choices.cashAccounts}
              value={method === 'DEPOSIT' ? bankAccountId : cashAccountId}
              onChange={method === 'DEPOSIT' ? setBankAccountId : setCashAccountId}
              placeholder={method === 'DEPOSIT' ? 'Bank' : 'Petty cash'}
              className="h-9 w-full"
            />
          </label>
          <label className="flex flex-col gap-1.5 text-sm text-muted-foreground">
            Date
            <DateField className="w-full" min={`${run.month}-01`} max={today} value={date} onChange={(event) => setDate(event.target.value)} />
          </label>
        </div>
        {hasWps ? (
          <p className="text-xs text-muted-foreground">The WPS amount is suggested for a bank transfer and the rest for cash. You can change any amount.</p>
        ) : null}
        <div className="max-h-72 overflow-auto rounded-md border border-border">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-popover">
              <tr className="border-b border-border text-left text-xs text-muted-foreground">
                <th className="px-3 py-1.5 font-medium">Employee</th>
                <th className="px-3 py-1.5 text-right font-medium">Left to pay</th>
                <th className="w-36 px-3 py-1.5 text-right font-medium">Pay now</th>
              </tr>
            </thead>
            <tbody>
              {shares.map(({ line, text, valid, fils }) => (
                <tr key={line.id} className="border-b border-border/70 last:border-0">
                  <td className="px-3 py-1.5">
                    <div className="font-medium text-foreground">{line.employeeName}</div>
                    <div className="text-xs text-muted-foreground">
                      {line.employeeCode}{line.wpsFils ? ` · WPS ${formatMoney(line.wpsFils)}` : ''}
                    </div>
                  </td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{formatMoney(line.openFils)}</td>
                  <td className="px-3 py-1.5">
                    <Input
                      className="h-8 text-right tabular-nums"
                      inputMode="decimal"
                      aria-label={`Amount for ${line.employeeName}`}
                      aria-invalid={!valid || fils > line.openFils}
                      disabled={saving}
                      value={text}
                      onChange={(event) => {
                        setError('');
                        setAmounts((current) => ({ ...current, [line.id]: event.target.value }));
                      }}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-right text-sm font-semibold tabular-nums">Total {formatMoney(totalFils)}</p>
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
      </div>
    </Modal>
  );
}
