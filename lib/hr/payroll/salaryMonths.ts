import { randomUUID } from 'crypto';
import { Prisma, type EmployeeLedgerPurpose, type PrismaClient } from '@prisma/client';

import { loadAccountPathNames } from '@/lib/accounting/accountPath';
import { ensureAccountingDefaults } from '@/lib/accounting/defaults';
import { employeePayGroup, overtimePurpose, salaryPurpose, type EmployeePayGroup } from '@/lib/accounting/employeeChart';
import { employeeLedgerId, syncEmployeeLedgers } from '@/lib/accounting/employeeLedgers';
import { rememberPaymentAccount } from '@/lib/accounting/paymentAccountMemory';
import { filsToDecimalString, formatMoney } from '@/lib/accounting/rules';
import { AccountingError, insertSavedJournalTx, insertSavedReversalTx } from '@/lib/accounting/service';
import { prisma } from '@/lib/db/prisma';
import { EARLIER_OR_TODAY_MESSAGE, documentDateProblem } from '@/lib/documents/documentDateLimit';
import { requirePaidFromAccount } from '@/lib/hr/employeeAdvances';
import { buildPayrollPreview, type EmployeePayPreviewRow } from '@/lib/hr/payroll/buildPayPreview';
import { dubaiTodayYmd, monthBounds, monthEndDate } from '@/lib/hr/payroll/calendar';
import { isPayPreviewPendingCompensationRow, shouldOmitInactiveEmployeeFromPayExport } from '@/lib/hr/payroll/payPreviewRowStatus';
import {
  fineLeftovers,
  planAdvanceRecovery,
  salaryEntryDate,
  salaryJournalLines,
  salaryMonthLabel,
  salaryMonthProblem,
  splitGross,
  toFils,
  type OpenAdvance,
} from '@/lib/hr/payroll/salaryPosting';
import { carryFines, loadMonthFines, nextOpenMonth, type MonthFine } from '@/lib/hr/payroll/carryFines';
import { dateFromYmd } from '@/lib/hr/workDate';
import { parseWorkforceProfile } from '@/lib/hr/workforceProfile';

type Tx = Prisma.TransactionClient;
type Db = PrismaClient | Tx;

export type SalaryPreviewRow = {
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  group: EmployeePayGroup;
  salaryFils: number;
  overtimeFils: number;
  grossFils: number;
  advanceFils: number;
  netFils: number;
  wpsFils: number | null;
};

export type ManualSalaryEntry = { id: string; entryNumber: number; date: string; amountFils: number };

export type SalaryPreview = {
  month: string;
  label: string;
  entryDate: string;
  rows: SalaryPreviewRow[];
  /** They have attendance but no salary set, so nothing is posted for them. */
  withoutSalary: Array<{ employeeId: string; employeeCode: string; employeeName: string }>;
  /** They have a salary but no attendance in this month, so nothing is posted for them. */
  withoutAttendance: Array<{ employeeId: string; employeeCode: string; employeeName: string }>;
  /** They worked, but fines or other cuts take all of the pay, so nothing is posted for them. */
  nothingToPay: Array<{ employeeId: string; employeeCode: string; employeeName: string }>;
  /** Fines above the pay of this month. Finalizing moves that part to `fineCarryMonth`. */
  carriedFines: Array<{ employeeId: string; employeeCode: string; employeeName: string; fils: number }>;
  fineCarryMonth: string;
  /** Journal entries typed by hand in this month on a salary account. */
  manualEntries: ManualSalaryEntry[];
  totals: { salaryFils: number; overtimeFils: number; grossFils: number; advanceFils: number; netFils: number };
};

async function openAdvances(db: Db, companyId: string, month: string): Promise<Map<string, OpenAdvance[]>> {
  const rows = await db.employeeAdvance.findMany({
    where: { companyId, journalEntryId: { not: null }, cancelledAt: null, advanceDate: { lte: monthEndDate(month) } },
    include: { recoveries: { select: { amount: true } } },
  });
  const byEmployee = new Map<string, OpenAdvance[]>();
  for (const row of rows) {
    const balanceFils = toFils(row.amount) - row.recoveries.reduce((sum, item) => sum + toFils(item.amount), 0);
    if (balanceFils <= 0) continue;
    const list = byEmployee.get(row.employeeId) ?? [];
    list.push({
      id: row.id,
      date: row.advanceDate.toISOString().slice(0, 10),
      balanceFils,
      monthlyFils: row.monthlyRecovery == null ? null : toFils(row.monthlyRecovery),
    });
    byEmployee.set(row.employeeId, list);
  }
  return byEmployee;
}

/** The salary accounts, the accounts under them, and the two default payroll expense accounts. */
async function salaryCostAccountIds(db: Db, companyId: string): Promise<string[]> {
  const main = await db.ledgerAccount.findMany({
    where: { companyId, systemKey: { in: ['staff_salary', 'labour_salary', 'labour_overtime', 'payroll_expenses', 'wage_expenses'] } },
    select: { id: true },
  });
  const ids = main.map((row) => row.id);
  const children = await db.ledgerAccount.findMany({ where: { companyId, parentId: { in: ids } }, select: { id: true } });
  return [...ids, ...children.map((row) => row.id)];
}

async function manualSalaryEntries(db: Db, companyId: string, month: string): Promise<ManualSalaryEntry[]> {
  const { start, end } = monthBounds(month);
  const accountIds = await salaryCostAccountIds(db, companyId);
  const rows = await db.journalEntry.findMany({
    where: {
      companyId,
      status: 'SAVED',
      entryDate: { gte: start, lt: end },
      reversedById: null,
      reversedFromId: null,
      NOT: { idempotencyKey: { contains: ':' } },
      lines: { some: { accountId: { in: accountIds } } },
    },
    select: { id: true, entryNumber: true, entryDate: true, lines: { where: { accountId: { in: accountIds } }, select: { debit: true, credit: true } } },
    orderBy: { entryNumber: 'asc' },
  });
  return rows.map((row) => ({
    id: row.id,
    entryNumber: row.entryNumber,
    date: row.entryDate.toISOString().slice(0, 10),
    amountFils: row.lines.reduce((sum, line) => sum + toFils(line.debit) - toFils(line.credit), 0),
  }));
}

type PreparedMonth = {
  preview: SalaryPreview;
  payRows: EmployeePayPreviewRow[];
  recoveries: Map<string, Array<{ advanceId: string; fils: number }>>;
  fineRest: Array<{ fineId: string; fils: number }>;
  /** A fine was approved or moved after the pay was worked out. */
  finesChanged: boolean;
};

async function prepareMonth(db: Db, companyId: string, month: string, payRows: EmployeePayPreviewRow[]): Promise<PreparedMonth> {
  const [employees, advances, manualEntries, fines, fineCarryMonth] = await Promise.all([
    db.employee.findMany({ where: { companyId }, select: { id: true, profileExtension: true } }),
    openAdvances(db, companyId, month),
    manualSalaryEntries(db, companyId, month),
    loadMonthFines(db, companyId, month),
    nextOpenMonth(db, companyId, month),
  ]);
  const groupOf = new Map(employees.map((row) => [row.id, employeePayGroup(parseWorkforceProfile(row.profileExtension).employeeType)]));
  const recoveries: PreparedMonth['recoveries'] = new Map();
  const rows: SalaryPreviewRow[] = [];
  for (const row of payRows) {
    // Someone who left or is suspended and did not work this month is not paid, the same as in the payroll Excel.
    if (row.skipped || shouldOmitInactiveEmployeeFromPayExport(row)) continue;
    const { salaryFils, overtimeFils } = splitGross(
      toFils(row.gross),
      row.dayDetails.reduce((sum, day) => sum + toFils(day.otHourSalary), 0),
    );
    const grossFils = salaryFils + overtimeFils;
    if (grossFils === 0) continue;
    const cuts = planAdvanceRecovery(grossFils, advances.get(row.employeeId) ?? []);
    if (cuts.length > 0) recoveries.set(row.employeeId, cuts);
    const advanceFils = cuts.reduce((sum, cut) => sum + cut.fils, 0);
    rows.push({
      employeeId: row.employeeId,
      employeeCode: row.employeeCode,
      employeeName: row.employeeFullName,
      group: groupOf.get(row.employeeId) ?? 'LABOUR',
      salaryFils,
      overtimeFils,
      grossFils,
      advanceFils,
      netFils: grossFils - advanceFils,
      wpsFils: row.wpsTransferAmount == null ? null : toFils(row.wpsTransferAmount),
    });
  }
  const posted = new Set(rows.map((row) => row.employeeId));
  const payRowOf = new Map(payRows.map((row) => [row.employeeId, row]));
  const finesOf = new Map<string, MonthFine[]>();
  for (const fine of fines) finesOf.set(fine.employee.id, [...(finesOf.get(fine.employee.id) ?? []), fine]);
  const fineRest: PreparedMonth['fineRest'] = [];
  const carriedFines: SalaryPreview['carriedFines'] = [];
  for (const [employeeId, list] of finesOf) {
    const { employee } = list[0];
    // Someone who left and has no pay this month will not have any later either.
    if (employee.status === 'EXITED' && !posted.has(employeeId)) continue;
    const rest = fineLeftovers(toFils(payRowOf.get(employeeId)?.payBeforeFines ?? 0), list);
    if (rest.length === 0) continue;
    fineRest.push(...rest);
    carriedFines.push({ employeeId, employeeCode: employee.employeeCode, employeeName: employee.fullName, fils: rest.reduce((total, fine) => total + fine.fils, 0) });
  }
  const finesChanged = payRows.some((row) => !row.skipped
    && row.payrollFines.reduce((total, fine) => total + toFils(fine.amount), 0) !== (finesOf.get(row.employeeId) ?? []).reduce((total, fine) => total + fine.fils, 0));
  const sum = (pick: (row: SalaryPreviewRow) => number) => rows.reduce((total, row) => total + pick(row), 0);
  return {
    payRows,
    recoveries,
    fineRest,
    finesChanged,
    preview: {
      month,
      label: salaryMonthLabel(month),
      entryDate: salaryEntryDate(month),
      rows,
      withoutSalary: payRows.filter(isPayPreviewPendingCompensationRow).map((row) => ({
        employeeId: row.employeeId,
        employeeCode: row.employeeCode,
        employeeName: row.employeeFullName,
      })),
      withoutAttendance: payRows
        .filter((row) => !row.skipped && row.approvedAttendanceRows === 0 && !posted.has(row.employeeId) && !shouldOmitInactiveEmployeeFromPayExport(row))
        .map((row) => ({ employeeId: row.employeeId, employeeCode: row.employeeCode, employeeName: row.employeeFullName })),
      nothingToPay: payRows
        .filter((row) => !row.skipped && row.approvedAttendanceRows > 0 && !posted.has(row.employeeId) && !shouldOmitInactiveEmployeeFromPayExport(row))
        .map((row) => ({ employeeId: row.employeeId, employeeCode: row.employeeCode, employeeName: row.employeeFullName })),
      carriedFines,
      fineCarryMonth,
      manualEntries,
      totals: {
        salaryFils: sum((row) => row.salaryFils),
        overtimeFils: sum((row) => row.overtimeFils),
        grossFils: sum((row) => row.grossFils),
        advanceFils: sum((row) => row.advanceFils),
        netFils: sum((row) => row.netFils),
      },
    },
  };
}

/** The months that are over, have attendance and are not finalized, newest first. Salary comes from attendance. */
export async function listOpenSalaryMonths(db: Db, companyId: string): Promise<string[]> {
  const [rows, runs] = await Promise.all([
    db.$queryRaw<Array<{ month: string }>>`
      SELECT DISTINCT to_char("workDate", 'YYYY-MM') AS month FROM "AttendanceEntry" WHERE "companyId" = ${companyId} ORDER BY month DESC`,
    db.payRun.findMany({ where: { companyId }, select: { month: true } }),
  ]);
  const done = new Set(runs.map((run) => run.month));
  return rows.map((row) => row.month).filter((month) => !done.has(month) && !salaryMonthProblem(month));
}

async function assertSalaryMonth(companyId: string, month: string): Promise<void> {
  const problem = salaryMonthProblem(month);
  if (problem) throw new AccountingError(problem);
  const { start, end } = monthBounds(month);
  const attendance = await prisma.attendanceEntry.findFirst({
    where: { companyId, workDate: { gte: start, lt: end } },
    select: { id: true },
  });
  if (!attendance) throw new AccountingError(`${salaryMonthLabel(month)} has no attendance, so there is no salary to post.`);
}

export async function previewSalaryMonth(companyId: string, month: string): Promise<SalaryPreview> {
  await assertSalaryMonth(companyId, month);
  const existing = await prisma.payRun.findUnique({ where: { companyId_month: { companyId, month } }, select: { id: true } });
  if (existing) throw new AccountingError(`${salaryMonthLabel(month)} is already finalized.`, 409);
  const { employees } = await buildPayrollPreview(companyId, month);
  return (await prepareMonth(prisma, companyId, month, employees)).preview;
}

/**
 * Locks the month's salaries and posts them in one entry. One month has one run, and its entry is tied to the run, so
 * a second click or a second user cannot post it again. The totals are worked out again here and have to be the ones
 * the user saw.
 */
export async function finalizeSalaryMonth(input: {
  companyId: string;
  userId: string | null;
  month: string;
  expectedGrossFils: number;
  expectedNetFils: number;
  /** The user saw the hand-typed salary entries of this month and says they are for something else. */
  acceptManualEntries: boolean;
}): Promise<{ id: string }> {
  const { companyId, month } = input;
  await assertSalaryMonth(companyId, month);
  await ensureAccountingDefaults(prisma, companyId);
  const { employees: payRows } = await buildPayrollPreview(companyId, month);
  try {
    return await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Company" WHERE id = ${companyId} FOR UPDATE`;
      const existing = await tx.payRun.findUnique({ where: { companyId_month: { companyId, month } }, select: { id: true } });
      if (existing) throw new AccountingError(`${salaryMonthLabel(month)} is already finalized.`, 409);
      const { preview, recoveries, fineRest, finesChanged } = await prepareMonth(tx, companyId, month, payRows);
      if (preview.totals.grossFils === 0) throw new AccountingError(`There is no salary to post for ${preview.label}.`);
      if (finesChanged || preview.totals.grossFils !== input.expectedGrossFils || preview.totals.netFils !== input.expectedNetFils) {
        throw new AccountingError('The amounts changed while this was open. Check them again, then finalize.', 409, 'AMOUNTS_CHANGED');
      }
      if (preview.manualEntries.length > 0 && !input.acceptManualEntries) {
        throw new AccountingError(
          `${preview.label} already has salary entries typed on the Journal page (${preview.manualEntries.map((row) => `No. ${row.entryNumber}`).join(', ')}). Reverse them first, or confirm that they are for something else.`,
          409,
          'MANUAL_ENTRIES',
        );
      }

      const needs = new Map<string, EmployeeLedgerPurpose[]>(preview.rows.map((row) => [row.employeeId, [
        'PAYABLE',
        salaryPurpose(row.group),
        ...(row.overtimeFils > 0 ? [overtimePurpose(row.group)] : []),
        ...(row.advanceFils > 0 ? ['ADVANCE' as const] : []),
      ]]));
      const ledgers = await syncEmployeeLedgers(tx, companyId, needs);
      const runId = randomUUID();
      const journalEntryId = await insertSavedJournalTx(tx, {
        companyId,
        userId: input.userId,
        entryDate: dateFromYmd(preview.entryDate),
        idempotencyKey: `salary-month:${runId}`,
        lines: salaryJournalLines(month, preview.rows.map((row) => ({
          salaryFils: row.salaryFils,
          overtimeFils: row.overtimeFils,
          advanceFils: row.advanceFils,
          salaryAccountId: employeeLedgerId(ledgers, row.employeeId, salaryPurpose(row.group)),
          overtimeAccountId: row.overtimeFils > 0 ? employeeLedgerId(ledgers, row.employeeId, overtimePurpose(row.group)) : null,
          payableAccountId: employeeLedgerId(ledgers, row.employeeId, 'PAYABLE'),
          advanceAccountId: row.advanceFils > 0 ? employeeLedgerId(ledgers, row.employeeId, 'ADVANCE') : null,
        }))),
      });
      const posted = new Map(preview.rows.map((row) => [row.employeeId, row]));
      await tx.payRun.create({
        data: {
          id: runId,
          companyId,
          month,
          status: 'FINALIZED',
          totalGross: filsToDecimalString(preview.totals.grossFils),
          employeeCount: payRows.length,
          includedCount: preview.rows.length,
          createdByUserId: input.userId,
          journalEntryId,
        },
      });
      await tx.payRunLine.createMany({
        data: payRows.map((row) => {
          const line = posted.get(row.employeeId);
          return {
            companyId,
            payRunId: runId,
            employeeId: row.employeeId,
            employeeCode: row.employeeCode,
            employeeName: row.employeeFullName,
            payTypeId: row.payTypeId,
            payTypeName: row.payTypeName,
            payTypeCode: row.payTypeCode,
            compensationEffectiveFrom: /^\d{4}-\d{2}-\d{2}$/.test(row.compensationEffectiveFrom ?? '')
              ? dateFromYmd(row.compensationEffectiveFrom ?? '')
              : null,
            gross: filsToDecimalString(line?.grossFils ?? 0),
            salaryAmount: filsToDecimalString(line?.salaryFils ?? 0),
            overtimeAmount: filsToDecimalString(line?.overtimeFils ?? 0),
            advanceDeducted: filsToDecimalString(line?.advanceFils ?? 0),
            wpsAmount: line?.wpsFils == null ? null : filsToDecimalString(line.wpsFils),
            breakdown: row.breakdown as Prisma.InputJsonValue,
            dayDetails: row.dayDetails.length > 0 ? (row.dayDetails as Prisma.InputJsonValue) : Prisma.JsonNull,
            approvedAttendanceRows: row.approvedAttendanceRows,
            draftAttendanceRows: row.draftAttendanceRows,
            skipped: !line,
            skipReason: line ? null : row.skipReason ?? 'No pay for this month',
          };
        }),
      });
      const cuts = [...recoveries.values()].flat();
      if (cuts.length > 0) {
        await tx.employeeAdvanceRecovery.createMany({
          data: cuts.map((cut) => ({ companyId, payRunId: runId, advanceId: cut.advanceId, amount: filsToDecimalString(cut.fils) })),
        });
      }
      await carryFines(tx, { companyId, month, toMonth: preview.fineCarryMonth, leftovers: fineRest });
      return { id: runId };
    }, { timeout: 120_000, maxWait: 15_000 });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new AccountingError(`${salaryMonthLabel(month)} is already finalized.`, 409);
    }
    throw error;
  }
}

/** Undoes a finalized month. Its entry is reversed on the same date and the advances go back to what they were. */
export async function cancelSalaryMonth(tx: Tx, input: { companyId: string; userId: string | null; id: string }): Promise<void> {
  await tx.$queryRaw`SELECT id FROM "Company" WHERE id = ${input.companyId} FOR UPDATE`;
  const run = await tx.payRun.findFirst({
    where: { id: input.id, companyId: input.companyId },
    include: { journalEntry: { select: { entryDate: true } }, payments: { where: { cancelledAt: null }, select: { id: true } } },
  });
  if (!run) throw new AccountingError('This month is not finalized.', 404);
  if (!run.journalEntryId || !run.journalEntry) throw new AccountingError('This older month was never posted, so there is nothing to cancel.');
  if (run.payments.length > 0) {
    throw new AccountingError(`Salary of ${salaryMonthLabel(run.month)} was already paid. Cancel those payments first.`, 409);
  }
  await insertSavedReversalTx(tx, {
    companyId: input.companyId,
    userId: input.userId,
    sourceId: run.journalEntryId,
    idempotencyKey: `salary-month-cancel:${run.id}`,
    entryDate: run.journalEntry.entryDate,
  });
  await tx.payRun.delete({ where: { id: run.id } });
}

export type SalaryMonthRow = {
  id: string;
  month: string;
  label: string;
  posted: boolean;
  employees: number;
  grossFils: number;
  advanceFils: number;
  paidFils: number;
  openFils: number;
};

export async function listSalaryMonths(db: Db, companyId: string): Promise<SalaryMonthRow[]> {
  const [runs, sums, payments] = await Promise.all([
    db.payRun.findMany({ where: { companyId }, orderBy: { month: 'desc' } }),
    db.payRunLine.groupBy({ by: ['payRunId'], where: { companyId }, _sum: { gross: true, advanceDeducted: true } }),
    db.salaryPayment.groupBy({ by: ['payRunId'], where: { companyId, cancelledAt: null }, _sum: { amount: true } }),
  ]);
  const sumOf = new Map(sums.map((row) => [row.payRunId, row._sum]));
  const paidOf = new Map(payments.map((row) => [row.payRunId, toFils(row._sum.amount)]));
  return runs.map((run) => {
    const posted = Boolean(run.journalEntryId);
    const grossFils = posted ? toFils(sumOf.get(run.id)?.gross) : toFils(run.totalGross);
    const advanceFils = toFils(sumOf.get(run.id)?.advanceDeducted);
    const paidFils = paidOf.get(run.id) ?? 0;
    return {
      id: run.id,
      month: run.month,
      label: salaryMonthLabel(run.month),
      posted,
      employees: run.includedCount,
      grossFils,
      advanceFils,
      paidFils,
      openFils: posted ? grossFils - advanceFils - paidFils : 0,
    };
  });
}

export type SalaryMonthLine = {
  id: string;
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  salaryFils: number;
  overtimeFils: number;
  grossFils: number;
  advanceFils: number;
  netFils: number;
  wpsFils: number | null;
  paidFils: number;
  paidByBankFils: number;
  openFils: number;
};

export type SalaryPaymentRow = {
  id: string;
  date: string;
  method: 'CASH' | 'DEPOSIT';
  account: string;
  employees: string[];
  amountFils: number;
  cancelled: boolean;
};

export type SalaryMonthDetail = {
  id: string;
  month: string;
  label: string;
  posted: boolean;
  entryNumber: number | null;
  entryDate: string | null;
  lines: SalaryMonthLine[];
  payments: SalaryPaymentRow[];
};

export async function loadSalaryMonth(db: Db, companyId: string, id: string): Promise<SalaryMonthDetail> {
  const run = await db.payRun.findFirst({
    where: { id, companyId },
    include: {
      journalEntry: { select: { entryNumber: true, entryDate: true } },
      lines: {
        where: { skipped: false },
        orderBy: { employeeName: 'asc' },
        // The attendance behind the pay is large and is not shown here.
        omit: { breakdown: true, dayDetails: true },
        include: {
          employee: { select: { fullName: true } },
          payments: { where: { payment: { cancelledAt: null } }, select: { amount: true, payment: { select: { method: true } } } },
        },
      },
      payments: {
        orderBy: [{ paymentDate: 'desc' }, { createdAt: 'desc' }],
        include: { lines: { select: { employee: { select: { fullName: true } } } } },
      },
    },
  });
  if (!run) throw new AccountingError('This month is not finalized.', 404);
  const paths = await loadAccountPathNames(db, companyId);
  const posted = Boolean(run.journalEntryId);
  return {
    id: run.id,
    month: run.month,
    label: salaryMonthLabel(run.month),
    posted,
    entryNumber: run.journalEntry?.entryNumber ?? null,
    entryDate: run.journalEntry?.entryDate.toISOString().slice(0, 10) ?? null,
    lines: run.lines.map((line) => {
      const grossFils = toFils(line.gross);
      const advanceFils = toFils(line.advanceDeducted);
      const paidFils = line.payments.reduce((sum, row) => sum + toFils(row.amount), 0);
      return {
        id: line.id,
        employeeId: line.employeeId,
        employeeCode: line.employeeCode,
        employeeName: line.employee.fullName,
        salaryFils: toFils(line.salaryAmount),
        overtimeFils: toFils(line.overtimeAmount),
        grossFils,
        advanceFils,
        netFils: grossFils - advanceFils,
        wpsFils: line.wpsAmount == null ? null : toFils(line.wpsAmount),
        paidFils,
        paidByBankFils: line.payments.reduce((sum, row) => sum + (row.payment.method === 'DEPOSIT' ? toFils(row.amount) : 0), 0),
        openFils: posted ? grossFils - advanceFils - paidFils : 0,
      };
    }),
    payments: run.payments.map((payment) => ({
      id: payment.id,
      date: payment.paymentDate.toISOString().slice(0, 10),
      method: payment.method === 'DEPOSIT' ? 'DEPOSIT' : 'CASH',
      account: paths.get(payment.accountId) ?? '',
      employees: payment.lines.map((line) => line.employee.fullName).sort((a, b) => a.localeCompare(b)),
      amountFils: toFils(payment.amount),
      cancelled: Boolean(payment.cancelledAt),
    })),
  };
}

/** Employees whose pay would be different if the month were worked out now, such as after an attendance change. */
export async function salaryMonthChanges(companyId: string, month: string, lines: Array<{ employeeId: string; grossFils: number }>) {
  const { employees } = await buildPayrollPreview(companyId, month);
  const posted = new Map(lines.map((line) => [line.employeeId, line.grossFils]));
  const changes: Array<{ employeeId: string; employeeName: string; postedFils: number; nowFils: number }> = [];
  for (const row of employees) {
    const nowFils = row.skipped || shouldOmitInactiveEmployeeFromPayExport(row) ? 0 : Math.max(0, toFils(row.gross));
    const postedFils = posted.get(row.employeeId) ?? 0;
    posted.delete(row.employeeId);
    if (nowFils !== postedFils) changes.push({ employeeId: row.employeeId, employeeName: row.employeeFullName, postedFils, nowFils });
  }
  for (const [employeeId, postedFils] of posted) {
    if (postedFils === 0) continue;
    const employee = await prisma.employee.findFirst({ where: { id: employeeId, companyId }, select: { fullName: true } });
    changes.push({ employeeId, employeeName: employee?.fullName ?? '', postedFils, nowFils: 0 });
  }
  return changes;
}

/** Pays one or more employees of a finalized month from one account, in one entry. */
export async function paySalaries(
  tx: Tx,
  input: {
    companyId: string;
    userId: string | null;
    runId: string;
    date: string;
    method: 'CASH' | 'DEPOSIT';
    accountId: string;
    /** `openFils` is what the user saw as still to pay. A different amount now refuses the payment. */
    lines: Array<{ lineId: string; amount: string; openFils: number }>;
  },
): Promise<{ id: string }> {
  await ensureAccountingDefaults(tx, input.companyId);
  await tx.$queryRaw`SELECT id FROM "PayRun" WHERE id = ${input.runId} AND "companyId" = ${input.companyId} FOR UPDATE`;
  const run = await loadSalaryMonth(tx, input.companyId, input.runId);
  if (!run.posted) throw new AccountingError('This older month was never posted, so it cannot be paid here.');
  const laterDay = documentDateProblem(input.date, dubaiTodayYmd(), EARLIER_OR_TODAY_MESSAGE);
  if (laterDay) throw new AccountingError(laterDay);
  if (input.date < `${run.month}-01`) throw new AccountingError(`Choose a date in ${run.label} or later.`);

  const byId = new Map(run.lines.map((line) => [line.id, line]));
  const seen = new Set<string>();
  const paid = input.lines.map((item) => {
    const line = byId.get(item.lineId);
    if (!line || seen.has(item.lineId)) throw new AccountingError('Choose the employees again.');
    seen.add(item.lineId);
    const fils = toFils(item.amount);
    if (fils <= 0) throw new AccountingError(`Enter an amount for ${line.employeeName}.`);
    if (line.openFils !== item.openFils) {
      throw new AccountingError(`What is left to pay ${line.employeeName} changed while this was open. Check it again.`, 409, 'AMOUNTS_CHANGED');
    }
    if (fils > line.openFils) {
      throw new AccountingError(`${line.employeeName} has ${formatMoney(line.openFils)} left to be paid.`);
    }
    return { line, fils };
  });
  if (paid.length === 0) throw new AccountingError('Choose at least one employee.');

  const accountId = await requirePaidFromAccount(tx, input.companyId, input.method, input.accountId);
  const ledgers = await syncEmployeeLedgers(tx, input.companyId, new Map(paid.map((row) => [row.line.employeeId, ['PAYABLE']])));
  const totalFils = paid.reduce((sum, row) => sum + row.fils, 0);
  const memo = `Salary paid, ${run.label}`;
  const id = randomUUID();
  const journalEntryId = await insertSavedJournalTx(tx, {
    companyId: input.companyId,
    userId: input.userId,
    entryDate: dateFromYmd(input.date),
    idempotencyKey: `salary-payment:${id}`,
    lines: [
      ...paid.map((row) => ({
        accountId: employeeLedgerId(ledgers, row.line.employeeId, 'PAYABLE'),
        debit: filsToDecimalString(row.fils),
        memo,
      })),
      { accountId, credit: filsToDecimalString(totalFils), memo },
    ],
  });
  await tx.salaryPayment.create({
    data: {
      id,
      companyId: input.companyId,
      payRunId: run.id,
      paymentDate: dateFromYmd(input.date),
      method: input.method,
      accountId,
      amount: filsToDecimalString(totalFils),
      journalEntryId,
      createdByUserId: input.userId,
    },
  });
  await tx.salaryPaymentLine.createMany({
    data: paid.map((row) => ({
      companyId: input.companyId,
      paymentId: id,
      payRunLineId: row.line.id,
      employeeId: row.line.employeeId,
      amount: filsToDecimalString(row.fils),
    })),
  });
  await rememberPaymentAccount(tx, { userId: input.userId, companyId: input.companyId, method: input.method, accountId });
  return { id };
}

export async function cancelSalaryPayment(
  tx: Tx,
  input: { companyId: string; userId: string | null; runId: string; paymentId: string },
): Promise<void> {
  await tx.$queryRaw`SELECT id FROM "PayRun" WHERE id = ${input.runId} AND "companyId" = ${input.companyId} FOR UPDATE`;
  const payment = await tx.salaryPayment.findFirst({
    where: { id: input.paymentId, payRunId: input.runId, companyId: input.companyId },
  });
  if (!payment) throw new AccountingError('Payment not found.', 404);
  if (payment.cancelledAt) throw new AccountingError('This payment is already cancelled.', 409);
  const cancelJournalEntryId = await insertSavedReversalTx(tx, {
    companyId: input.companyId,
    userId: input.userId,
    sourceId: payment.journalEntryId,
    idempotencyKey: `salary-payment-cancel:${payment.id}`,
    entryDate: payment.paymentDate,
  });
  await tx.salaryPayment.update({ where: { id: payment.id }, data: { cancelledAt: new Date(), cancelJournalEntryId } });
}
