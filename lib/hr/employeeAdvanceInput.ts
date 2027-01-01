import { parseAdvanceAmount, parseAdvanceNote, parseRecordDate } from '@/lib/hr/employeeRecordValidation';
import type { AdvanceMethod } from '@/lib/hr/payroll/salaryPosting';

export type AdvanceBody =
  | {
      ok: true;
      date: string;
      amount: string;
      note: string | null;
      /** Null keeps an older record as a note that is not posted. */
      method: AdvanceMethod | null;
      paidFromAccountId: string | null;
      monthlyRecovery: string | null;
    }
  | { ok: false; error: string };

export function readAdvanceBody(body: unknown): AdvanceBody {
  const input = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const date = parseRecordDate(input.date);
  const amount = parseAdvanceAmount(input.amount);
  if (!date || !amount) return { ok: false, error: 'Enter a date and an amount greater than zero, with at most two decimal places' };
  const note = parseAdvanceNote(input.note);
  if (input.note != null && input.note !== '' && !note) return { ok: false, error: 'Note must be 2000 characters or less' };
  const monthly = readMonthlyRecovery(input.monthlyRecovery);
  if (!monthly.ok) return monthly;
  const method = input.method === 'CASH' || input.method === 'DEPOSIT' || input.method === 'OPENING' ? input.method : null;
  return {
    ok: true,
    date,
    amount,
    note,
    method,
    paidFromAccountId: typeof input.paidFromAccountId === 'string' ? input.paidFromAccountId : null,
    monthlyRecovery: monthly.value,
  };
}

/** Blank cuts as much as the salary allows. Zero stops the cutting until it is changed. */
export function readMonthlyRecovery(value: unknown): { ok: true; value: string | null } | { ok: false; error: string } {
  if (value == null || String(value).trim() === '') return { ok: true, value: null };
  const text = String(value).trim();
  if (/^0+(\.0{1,2})?$/.test(text)) return { ok: true, value: '0.00' };
  const amount = parseAdvanceAmount(text);
  if (!amount) return { ok: false, error: 'Enter the monthly cut as a number with at most two decimal places' };
  return { ok: true, value: amount };
}
