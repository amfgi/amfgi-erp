import type { JournalLineInput } from '@/lib/accounting/posting';
import { filsToDecimalString } from '@/lib/accounting/rules';
import { dubaiTodayYmd, monthEndDate } from '@/lib/hr/payroll/calendar';
import { formatPayrollMonthLabel } from '@/lib/hr/payroll/fineInstallments';

export type AdvanceMethod = 'CASH' | 'DEPOSIT' | 'OPENING';

export function toFils(value: unknown): number {
  const amount = Number(value ?? 0);
  return Number.isFinite(amount) ? Math.round((amount + Number.EPSILON) * 100) : 0;
}

export const salaryMonthLabel = formatPayrollMonthLabel;

export function salaryMonthProblem(month: string, today = dubaiTodayYmd()): string | null {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return 'Choose a month.';
  if (month >= today.slice(0, 7)) return `${salaryMonthLabel(month)} is not over yet. Finalize it after the month ends.`;
  return null;
}

/** The last day of the month. */
export function salaryEntryDate(month: string): string {
  return monthEndDate(month).toISOString().slice(0, 10);
}

/**
 * Splits what an employee earned into salary and overtime. Fines and rounding are already out of gross, so they come
 * out of the salary part. Overtime is touched only when the fines are more than the whole salary part.
 */
export function splitGross(grossFils: number, overtimeFils: number): { salaryFils: number; overtimeFils: number } {
  const gross = Math.max(0, grossFils);
  const overtime = Math.min(Math.max(0, overtimeFils), gross);
  return { salaryFils: gross - overtime, overtimeFils: overtime };
}

export type OpenAdvance = {
  id: string;
  date: string;
  balanceFils: number;
  /** The most to cut in one month. Null has no limit. */
  monthlyFils: number | null;
};

/** The part of each fine that the month's pay cannot cover. Fines are cut in the order given, so the last ones are left. */
export function fineLeftovers(payFils: number, fines: Array<{ fineId: string; fils: number }>): Array<{ fineId: string; fils: number }> {
  let left = Math.max(0, payFils);
  const rest: Array<{ fineId: string; fils: number }> = [];
  for (const fine of fines) {
    const cut = Math.min(left, fine.fils);
    left -= cut;
    if (fine.fils > cut) rest.push({ fineId: fine.fineId, fils: fine.fils - cut });
  }
  return rest;
}

/** What to cut this month, oldest advance first. It is never more than the month's pay. */
export function planAdvanceRecovery(payFils: number, advances: OpenAdvance[]): Array<{ advanceId: string; fils: number }> {
  let left = Math.max(0, payFils);
  const out: Array<{ advanceId: string; fils: number }> = [];
  for (const advance of [...advances].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))) {
    const fils = Math.min(left, advance.balanceFils, advance.monthlyFils ?? advance.balanceFils);
    if (fils <= 0) continue;
    out.push({ advanceId: advance.id, fils });
    left -= fils;
  }
  return out;
}

export type SalaryJournalEmployee = {
  salaryFils: number;
  overtimeFils: number;
  advanceFils: number;
  salaryAccountId: string;
  overtimeAccountId: string | null;
  payableAccountId: string;
  advanceAccountId: string | null;
};

/**
 * Salary and overtime are a cost, and the same amount is owed to the employee. An advance that is cut lowers what is
 * owed and what the employee has to give back. Every employee balances on their own.
 */
export function salaryJournalLines(month: string, employees: SalaryJournalEmployee[]): JournalLineInput[] {
  const label = salaryMonthLabel(month);
  const lines: JournalLineInput[] = [];
  for (const row of employees) {
    const sameAccount = !row.overtimeAccountId || row.overtimeAccountId === row.salaryAccountId;
    const salaryFils = row.salaryFils + (sameAccount ? row.overtimeFils : 0);
    if (salaryFils > 0) {
      lines.push({
        accountId: row.salaryAccountId,
        debit: filsToDecimalString(salaryFils),
        memo: sameAccount && row.overtimeFils > 0 ? `Salary with overtime, ${label}` : `Salary, ${label}`,
      });
    }
    if (!sameAccount && row.overtimeFils > 0) {
      lines.push({ accountId: row.overtimeAccountId, debit: filsToDecimalString(row.overtimeFils), memo: `Overtime, ${label}` });
    }
    const earned = row.salaryFils + row.overtimeFils;
    if (earned > 0) {
      lines.push({ accountId: row.payableAccountId, credit: filsToDecimalString(earned), memo: `Salary, ${label}` });
    }
    if (row.advanceFils > 0) {
      const memo = `Advance cut from salary, ${label}`;
      lines.push({ accountId: row.payableAccountId, debit: filsToDecimalString(row.advanceFils), memo });
      lines.push({ accountId: row.advanceAccountId, credit: filsToDecimalString(row.advanceFils), memo });
    }
  }
  return lines;
}

/** WPS money goes through the bank and the rest is cash. Without a WPS amount the whole open salary is offered. */
export function suggestedPayFils(
  line: { openFils: number; wpsFils: number | null; paidByBankFils: number },
  method: 'CASH' | 'DEPOSIT',
): number {
  if (!line.wpsFils) return line.openFils;
  const wpsOpen = Math.min(line.openFils, Math.max(0, line.wpsFils - line.paidByBankFils));
  return method === 'DEPOSIT' ? wpsOpen : line.openFils - wpsOpen;
}
