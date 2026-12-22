import type { JournalLineInput } from '@/lib/accounting/posting';
import { filsToDecimalString } from '@/lib/accounting/rules';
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

export function depositJournalLines(input: {
  amountFils: number;
  bankAccountId: string;
  cashAccountId: string;
  memo: string;
  partyName: string;
}): JournalLineInput[] {
  const amount = filsToDecimalString(input.amountFils);
  return [
    { accountId: input.bankAccountId, debit: amount, credit: '', memo: input.memo, partyName: input.partyName },
    { accountId: input.cashAccountId, debit: '', credit: amount, memo: input.memo, partyName: input.partyName },
  ];
}
