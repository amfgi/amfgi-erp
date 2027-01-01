/** The part of a fine that is more than a month's pay moves to the next month that is not finalized. */

import type { Prisma, PrismaClient } from '@prisma/client';

import { monthBounds } from '@/lib/hr/payroll/calendar';
import { shiftPayrollMonth } from '@/lib/hr/payroll/fineInstallments';
import { filsToDecimalString } from '@/lib/accounting/rules';
import { toFils } from '@/lib/hr/payroll/salaryPosting';

type Tx = Prisma.TransactionClient;
type Db = PrismaClient | Tx;

export type MonthFine = { fineId: string; fils: number; employee: { id: string; employeeCode: string; fullName: string; status: string } };

/** Approved fines to cut in this month, in the order payroll cuts them. A fine without installments belongs to the month of its date. */
export async function loadMonthFines(db: Db, companyId: string, month: string): Promise<MonthFine[]> {
  const { start, end } = monthBounds(month);
  const employee = { select: { id: true, employeeCode: true, fullName: true, status: true } } as const;
  const [installments, whole] = await Promise.all([
    db.employeeFineInstallment.findMany({
      where: { companyId, payrollMonth: month, fine: { status: 'APPROVED' } },
      select: { fineId: true, amount: true, fine: { select: { employee } } },
      orderBy: [{ sequence: 'asc' }, { fineId: 'asc' }],
    }),
    db.employeeFine.findMany({
      where: { companyId, status: 'APPROVED', fineDate: { gte: start, lt: end }, installments: { none: {} } },
      select: { id: true, amount: true, employee },
      orderBy: [{ fineDate: 'asc' }, { createdAt: 'asc' }],
    }),
  ]);
  return [
    ...installments.map((row) => ({ fineId: row.fineId, fils: toFils(row.amount), employee: row.fine.employee })),
    ...whole.map((row) => ({ fineId: row.id, fils: toFils(row.amount), employee: row.employee })),
  ];
}

/** The first month after this one that is not finalized. */
export async function nextOpenMonth(db: Db, companyId: string, month: string): Promise<string> {
  const runs = await db.payRun.findMany({ where: { companyId, month: { gt: month } }, select: { month: true } });
  const done = new Set(runs.map((run) => run.month));
  let next = shiftPayrollMonth(month, 1);
  while (done.has(next)) next = shiftPayrollMonth(next, 1);
  return next;
}

/** Moves the leftovers from one month to the other. The installments of a fine still add up to the fine. */
export async function carryFines(tx: Tx, input: {
  companyId: string;
  month: string;
  toMonth: string;
  leftovers: Array<{ fineId: string; fils: number }>;
}): Promise<void> {
  const { companyId, month, toMonth } = input;
  for (const { fineId, fils } of input.leftovers) {
    const fine = await tx.employeeFine.findFirstOrThrow({
      where: { id: fineId, companyId },
      select: { amount: true, installments: { select: { payrollMonth: true, amount: true } } },
    });
    const parts = new Map(fine.installments.map((row) => [row.payrollMonth, toFils(row.amount)]));
    if (parts.size === 0) parts.set(month, toFils(fine.amount));
    const kept = (parts.get(month) ?? 0) - fils;
    if (kept > 0) parts.set(month, kept);
    else parts.delete(month);
    parts.set(toMonth, (parts.get(toMonth) ?? 0) + fils);
    await tx.employeeFineInstallment.deleteMany({ where: { companyId, fineId } });
    await tx.employeeFineInstallment.createMany({
      data: [...parts].sort(([a], [b]) => a.localeCompare(b)).map(([payrollMonth, amount], index) => ({
        companyId, fineId, payrollMonth, amount: filsToDecimalString(amount), sequence: index + 1,
      })),
    });
  }
}
