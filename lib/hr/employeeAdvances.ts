import { randomUUID } from 'crypto';
import type { Prisma, PrismaClient } from '@prisma/client';

import { loadAccountPathNames } from '@/lib/accounting/accountPath';
import { ensureAccountingDefaults } from '@/lib/accounting/defaults';
import { employeeLedgerId, syncEmployeeLedgers } from '@/lib/accounting/employeeLedgers';
import { rememberPaymentAccount } from '@/lib/accounting/paymentAccountMemory';
import { filsToDecimalString, formatMoney } from '@/lib/accounting/rules';
import { AccountingError, insertSavedJournalTx, insertSavedReversalTx } from '@/lib/accounting/service';
import { listPaymentAccounts } from '@/lib/accounting/supplierPayables';
import { EARLIER_OR_TODAY_MESSAGE, documentDateProblem } from '@/lib/documents/documentDateLimit';
import { dubaiTodayYmd } from '@/lib/hr/payroll/calendar';
import { salaryMonthLabel, toFils, type AdvanceMethod } from '@/lib/hr/payroll/salaryPosting';
import { dateFromYmd } from '@/lib/hr/workDate';

type Tx = Prisma.TransactionClient;
type Db = PrismaClient | Tx;

export type EmployeeAdvanceRow = {
  id: string;
  date: string;
  amount: number;
  note: string | null;
  /** NOT_POSTED is a record from before advances went to the accounts. */
  state: 'NOT_POSTED' | 'OPEN' | 'RECOVERED' | 'CANCELLED';
  method: AdvanceMethod | null;
  paidFrom: string | null;
  monthlyRecovery: number | null;
  recovered: number;
  balance: number;
};

export function readAdvanceMethod(value: unknown): AdvanceMethod | null {
  return value === 'CASH' || value === 'DEPOSIT' || value === 'OPENING' ? value : null;
}

/** The account the money leaves, checked against what the payment method allows. */
export async function requirePaidFromAccount(tx: Tx, companyId: string, method: 'CASH' | 'DEPOSIT', accountId: string): Promise<string> {
  const accounts = await listPaymentAccounts(tx, companyId);
  const allowed = method === 'CASH' ? accounts.cashAccounts : accounts.bankAccounts;
  if (!allowed.some((row) => row.id === accountId)) {
    throw new AccountingError(method === 'CASH' ? 'Choose petty cash.' : 'Choose a bank account.');
  }
  return accountId;
}

export async function listEmployeeAdvances(db: Db, companyId: string, employeeId: string): Promise<EmployeeAdvanceRow[]> {
  const [rows, paths] = await Promise.all([
    db.employeeAdvance.findMany({
      where: { companyId, employeeId },
      orderBy: [{ advanceDate: 'desc' }, { createdAt: 'desc' }],
      include: { recoveries: { select: { amount: true } } },
    }),
    loadAccountPathNames(db, companyId),
  ]);
  return rows.map((row) => {
    const amountFils = toFils(row.amount);
    const recoveredFils = row.recoveries.reduce((sum, item) => sum + toFils(item.amount), 0);
    const live = Boolean(row.journalEntryId) && !row.cancelledAt;
    const balanceFils = live ? amountFils - recoveredFils : 0;
    return {
      id: row.id,
      date: row.advanceDate.toISOString().slice(0, 10),
      amount: amountFils / 100,
      note: row.note,
      state: row.cancelledAt ? 'CANCELLED' : !live ? 'NOT_POSTED' : balanceFils > 0 ? 'OPEN' : 'RECOVERED',
      method: readAdvanceMethod(row.method),
      paidFrom: row.method === 'OPENING' ? 'Opening balance' : row.paidFromAccountId ? paths.get(row.paidFromAccountId) ?? null : null,
      monthlyRecovery: row.monthlyRecovery == null ? null : toFils(row.monthlyRecovery) / 100,
      recovered: recoveredFils / 100,
      balance: balanceFils / 100,
    };
  });
}

export type AdvanceInput = {
  companyId: string;
  employeeId: string;
  userId: string | null;
  date: string;
  amount: string;
  note: string | null;
  method: AdvanceMethod;
  paidFromAccountId: string | null;
  monthlyRecovery: string | null;
};

/**
 * Gives an advance and posts it: the employee owes it, and the money leaves petty cash or the bank. An advance that was
 * given before the accounts started is an opening balance, so no money moves. With `advanceId` an older record that was
 * never posted is posted instead of adding a new one. `newId` comes from the open form, so sending it twice adds one.
 */
export async function postEmployeeAdvance(tx: Tx, input: AdvanceInput & { advanceId?: string; newId?: string }): Promise<string> {
  const laterDay = documentDateProblem(input.date, dubaiTodayYmd(), EARLIER_OR_TODAY_MESSAGE);
  if (laterDay) throw new AccountingError(laterDay);
  const fils = toFils(input.amount);
  if (fils <= 0) throw new AccountingError('Enter an amount greater than zero.');
  await ensureAccountingDefaults(tx, input.companyId);
  // The company row is locked here, so a second click waits and then finds the first one's work.
  const ledgers = await syncEmployeeLedgers(tx, input.companyId, new Map([[input.employeeId, ['ADVANCE']]]));

  const id = input.advanceId ?? input.newId ?? randomUUID();
  if (input.newId) {
    const sent = await tx.employeeAdvance.findUnique({ where: { id }, select: { employeeId: true, companyId: true } });
    if (sent && (sent.employeeId !== input.employeeId || sent.companyId !== input.companyId)) throw new AccountingError('Open the form again.', 409);
    if (sent) return id;
  }
  if (input.advanceId) {
    const current = await tx.employeeAdvance.findFirst({
      where: { id, companyId: input.companyId, employeeId: input.employeeId },
      select: { journalEntryId: true },
    });
    if (!current) throw new AccountingError('Advance not found.', 404);
    if (current.journalEntryId) throw new AccountingError('This advance is already posted.', 409);
  }

  let creditAccountId: string;
  if (input.method === 'OPENING') {
    const equity = await tx.ledgerAccount.findFirst({
      where: { companyId: input.companyId, systemKey: 'opening_balance_equity' },
      select: { id: true },
    });
    if (!equity) throw new AccountingError('The Opening Balance Equity account is missing on the chart.');
    creditAccountId = equity.id;
  } else {
    creditAccountId = await requirePaidFromAccount(tx, input.companyId, input.method, input.paidFromAccountId ?? '');
    await rememberPaymentAccount(tx, { userId: input.userId, companyId: input.companyId, method: input.method, accountId: creditAccountId });
  }
  const memo = input.method === 'OPENING' ? 'Advance, opening balance' : 'Salary advance';
  const amount = filsToDecimalString(fils);
  const journalEntryId = await insertSavedJournalTx(tx, {
    companyId: input.companyId,
    userId: input.userId,
    entryDate: dateFromYmd(input.date),
    idempotencyKey: `employee-advance:${id}`,
    lines: [
      { accountId: employeeLedgerId(ledgers, input.employeeId, 'ADVANCE'), debit: amount, memo },
      { accountId: creditAccountId, credit: amount, memo },
    ],
  });
  const data = {
    advanceDate: dateFromYmd(input.date),
    amount,
    note: input.note,
    method: input.method,
    paidFromAccountId: input.method === 'OPENING' ? null : creditAccountId,
    monthlyRecovery: input.monthlyRecovery,
    journalEntryId,
  };
  if (input.advanceId) await tx.employeeAdvance.update({ where: { id }, data });
  else await tx.employeeAdvance.create({ data: { id, companyId: input.companyId, employeeId: input.employeeId, ...data } });
  return id;
}

/** Takes a posted advance back. The entry is reversed on its own date, and the record stays as cancelled. */
export async function cancelEmployeeAdvance(
  tx: Tx,
  input: { companyId: string; employeeId: string; userId: string | null; advanceId: string },
): Promise<void> {
  await tx.$queryRaw`SELECT id FROM "Company" WHERE id = ${input.companyId} FOR UPDATE`;
  const advance = await tx.employeeAdvance.findFirst({
    where: { id: input.advanceId, companyId: input.companyId, employeeId: input.employeeId },
    include: { recoveries: { include: { payRun: { select: { month: true } } } } },
  });
  if (!advance) throw new AccountingError('Advance not found.', 404);
  if (!advance.journalEntryId) throw new AccountingError('This advance was never posted. Delete it instead.');
  if (advance.cancelledAt) throw new AccountingError('This advance is already cancelled.', 409);
  if (advance.recoveries.length > 0) {
    const cut = advance.recoveries.reduce((sum, row) => sum + toFils(row.amount), 0);
    const months = advance.recoveries.map((row) => salaryMonthLabel(row.payRun.month)).join(', ');
    throw new AccountingError(`${formatMoney(cut)} of this advance was already cut from the salary of ${months}. Cancel that month first.`, 409);
  }
  const cancelJournalEntryId = await insertSavedReversalTx(tx, {
    companyId: input.companyId,
    userId: input.userId,
    sourceId: advance.journalEntryId,
    idempotencyKey: `employee-advance-cancel:${advance.id}`,
    entryDate: advance.advanceDate,
  });
  await tx.employeeAdvance.update({ where: { id: advance.id }, data: { cancelledAt: new Date(), cancelJournalEntryId } });
}
