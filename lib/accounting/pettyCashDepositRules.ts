import type { JournalLineInput } from '@/lib/accounting/posting';
import { filsToDecimalString, formatMoney, parseMoney, type MoneyParse } from '@/lib/accounting/rules';
import { EARLIER_OR_TODAY_MESSAGE, documentDateProblem } from '@/lib/documents/documentDateLimit';

function isRealDay(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(`${date}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

export function depositDateProblem(date: string, receiptDate: string, today: string): string | null {
  if (!isRealDay(date)) return 'Enter a valid date.';
  if (date < receiptDate) return 'The deposit date cannot be before the day the cash was received.';
  return documentDateProblem(date, today, EARLIER_OR_TODAY_MESSAGE);
}

/** A bank deposit is made in full tens. */
export const DEPOSIT_STEP_FILS = 1000;

/** What petty cash adds so the deposit reaches the next full ten. Nothing when it is already there. */
export function autoAdjustmentFils(receiptsFils: number): number {
  return (DEPOSIT_STEP_FILS - (receiptsFils % DEPOSIT_STEP_FILS)) % DEPOSIT_STEP_FILS;
}

/** The adjustment as typed. A minus keeps that much of the receipts in petty cash. */
export function parseAdjustment(raw: string): MoneyParse {
  const text = raw.trim().replace(/^\+\s*/, '');
  if (!text.startsWith('-')) return parseMoney(text);
  const parsed = parseMoney(text.slice(1).trim());
  // `0 -` and not a plain minus, so "-0" is 0 and not negative zero.
  return parsed.ok ? { ok: true, fils: 0 - parsed.fils } : { ok: false, error: 'Use a number with up to 2 decimal places.' };
}

export function depositTotalProblem(receiptsFils: number, adjustmentFils: number): string | null {
  const totalFils = receiptsFils + adjustmentFils;
  if (adjustmentFils <= -DEPOSIT_STEP_FILS) return `The adjustment can hold back less than ${formatMoney(DEPOSIT_STEP_FILS)}.`;
  if (totalFils <= 0) return 'The deposit must be more than zero.';
  if (totalFils % DEPOSIT_STEP_FILS !== 0) {
    return `The deposit must be a full ten, like 2,020 or 2,030. It is ${formatMoney(totalFils)} now.`;
  }
  return null;
}

/** The other full ten: hold back the odd amount instead of adding to it. Null when there is nothing to hold back. */
export function roundDownAdjustmentFils(receiptsFils: number): number | null {
  const oddFils = receiptsFils % DEPOSIT_STEP_FILS;
  return oddFils === 0 || oddFils === receiptsFils ? null : -oddFils;
}

/**
 * The least money in the account on any day from `from` on, and the first day it is that low. Money taken out
 * on `from` is missing on every later day too, so a backdated deposit may not leave one of them short.
 */
export function lowestBalanceFrom(days: Array<{ date: string; fils: number }>, from: string): { fils: number; date: string } {
  const sorted = [...days].sort((left, right) => left.date.localeCompare(right.date));
  let running = sorted.filter((day) => day.date <= from).reduce((sum, day) => sum + day.fils, 0);
  let lowest = { fils: running, date: from };
  for (const day of sorted) {
    if (day.date <= from) continue;
    running += day.fils;
    if (running < lowest.fils) lowest = { fils: running, date: day.date };
  }
  return lowest;
}

/** What the journal lines of a deposit say. */
export function depositLineMemo(invoiceNumbers: string[], adjustmentFils: number): string {
  const numbers = [...new Set(invoiceNumbers)];
  const memo = `Deposit · ${numbers.length > 1 ? 'Invoices' : 'Invoice'} ${numbers.join(', ')}`;
  return adjustmentFils === 0 ? memo : `${memo} · Adjustment ${formatMoney(adjustmentFils)}`;
}

export function depositJournalLines(input: {
  amountFils: number;
  bankAccountId: string;
  cashAccountId: string;
  memo: string;
  partyName: string | null;
}): JournalLineInput[] {
  const amount = filsToDecimalString(input.amountFils);
  return [
    { accountId: input.bankAccountId, debit: amount, credit: '', memo: input.memo, partyName: input.partyName },
    { accountId: input.cashAccountId, debit: '', credit: amount, memo: input.memo, partyName: input.partyName },
  ];
}
