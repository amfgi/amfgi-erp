import { EARLIER_OR_TODAY_MESSAGE, documentDateProblem } from '@/lib/documents/documentDateLimit';

export type ChequeOutcome = 'CLEAR' | 'BOUNCE';

/**
 * A cheque clears or bounces once it is due, after it was recorded in the books, and never on a future day.
 * All dates are YYYY-MM-DD.
 */
export function chequeSettlementDateProblem(input: {
  outcome: ChequeOutcome;
  date: string;
  chequeDate: string;
  recordedDate: string | null;
  today: string;
}): string | null {
  const label = input.outcome === 'CLEAR' ? 'statement date' : 'date';
  if (input.date < input.chequeDate) return `The ${label} cannot be before the cheque date.`;
  if (input.recordedDate && input.date < input.recordedDate) {
    return `The ${label} cannot be before the day the cheque was recorded.`;
  }
  return documentDateProblem(input.date, input.today, EARLIER_OR_TODAY_MESSAGE);
}
