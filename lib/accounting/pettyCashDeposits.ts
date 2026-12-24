import { randomUUID } from 'crypto';
import { Prisma, type PrismaClient } from '@prisma/client';

import { loadAccountPathName, loadAccountPathNames } from '@/lib/accounting/accountPath';
import { ensureAccountingDefaults } from '@/lib/accounting/defaults';
import { balanceText } from '@/lib/accounting/ledgerColumns';
import { isPettyCashAccount } from '@/lib/accounting/paymentMethod';
import { depositDateProblem, depositJournalLines, depositLineMemo, depositTotalProblem, lowestBalanceFrom, parseAdjustment } from '@/lib/accounting/pettyCashDepositRules';
import { filsToDecimalString, formatMoney } from '@/lib/accounting/rules';
import { AccountingError, insertSavedJournalTx, insertSavedReversalTx } from '@/lib/accounting/service';
import { listPaymentAccounts } from '@/lib/accounting/supplierPayables';
import { dubaiTodayYmd } from '@/lib/hr/payroll/calendar';
import { decimalToNumberOrZero } from '@/lib/utils/decimal';
import { formatDate } from '@/lib/utils/formatters';

type Tx = Prisma.TransactionClient;
type Reader = Tx | PrismaClient;

export type PettyCashReceiptRow = {
  receiptId: string;
  invoiceNumber: string;
  customerName: string;
  receiptDate: string;
  cashAccountId: string;
  cashAccountName: string;
  amountFils: number;
};

export type PettyCashDepositRow = {
  id: string;
  date: string;
  bankName: string;
  cashAccountName: string;
  receiptsFils: number;
  adjustmentFils: number;
  amountFils: number;
  items: Array<{ receiptId: string; invoiceNumber: string; customerName: string; amountFils: number }>;
};

function dateKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function toFils(value: Prisma.Decimal | null | undefined): number {
  return Math.round((decimalToNumberOrZero(value) + Number.EPSILON) * 100);
}

async function pettyCashAccountIds(db: Reader, companyId: string): Promise<string[]> {
  const accounts = await db.ledgerAccount.findMany({
    where: { companyId },
    select: { id: true, name: true, isPettyCash: true },
  });
  return accounts.filter(isPettyCashAccount).map((account) => account.id);
}

/** Customer cash still in petty cash, one row for each invoice receipt. */
export async function listPettyCashReceipts(db: Reader, companyId: string): Promise<PettyCashReceiptRow[]> {
  const rows = await db.salesInvoiceReceipt.findMany({
    where: {
      companyId,
      voidedAt: null,
      method: 'CASH',
      cashAccountId: { in: await pettyCashAccountIds(db, companyId) },
      depositItems: { none: { cancelledAt: null } },
    },
    include: {
      invoice: { select: { invoiceNumber: true, customer: { select: { name: true } } } },
      cashAccount: { select: { name: true } },
    },
    orderBy: [{ receiptDate: 'desc' }, { createdAt: 'desc' }],
  });
  const paths = await loadAccountPathNames(db, companyId);
  return rows.map((row) => ({
    receiptId: row.id,
    invoiceNumber: row.invoice.invoiceNumber,
    customerName: row.invoice.customer.name,
    receiptDate: dateKey(row.receiptDate),
    cashAccountId: row.cashAccountId ?? '',
    cashAccountName: (row.cashAccountId && paths.get(row.cashAccountId)) || row.cashAccount?.name || '',
    amountFils: toFils(row.amount),
  }));
}

/** Deposits that are not cancelled, each with the receipts it took. */
export async function listPettyCashDeposits(db: Reader, companyId: string): Promise<PettyCashDepositRow[]> {
  const rows = await db.pettyCashDeposit.findMany({
    where: { companyId, cancelledAt: null },
    include: {
      bankAccount: { select: { name: true } },
      cashAccount: { select: { name: true } },
      items: {
        include: { receipt: { select: { invoice: { select: { invoiceNumber: true, customer: { select: { name: true } } } } } } },
      },
    },
    orderBy: [{ depositDate: 'desc' }, { createdAt: 'desc' }],
  });
  const paths = await loadAccountPathNames(db, companyId);
  return rows.map((row) => {
    const amountFils = toFils(row.amount);
    const adjustmentFils = toFils(row.adjustment);
    return {
      id: row.id,
      date: dateKey(row.depositDate),
      bankName: paths.get(row.bankAccountId) ?? row.bankAccount.name,
      cashAccountName: paths.get(row.cashAccountId) ?? row.cashAccount.name,
      receiptsFils: amountFils - adjustmentFils,
      adjustmentFils,
      amountFils,
      items: row.items
        .map((item) => ({
          receiptId: item.receiptId,
          invoiceNumber: item.receipt.invoice.invoiceNumber,
          customerName: item.receipt.invoice.customer.name,
          amountFils: toFils(item.amount),
        }))
        .sort((left, right) => left.invoiceNumber.localeCompare(right.invoiceNumber)),
    };
  });
}

async function balanceFils(tx: Reader, companyId: string, accountId: string): Promise<number> {
  const sum = await tx.journalLine.aggregate({
    where: {
      companyId,
      accountId,
      journalEntry: { status: 'SAVED' },
    },
    _sum: { debit: true, credit: true },
  });
  return toFils(sum._sum.debit) - toFils(sum._sum.credit);
}

/** What moved on the account each day, in the ledger. */
async function dailyMovement(tx: Tx, companyId: string, accountId: string): Promise<Array<{ date: string; fils: number }>> {
  const rows = await tx.$queryRaw<Array<{ day: Date; moved: Prisma.Decimal }>>`
    SELECT entry."entryDate" AS day, SUM(line.debit - line.credit) AS moved
    FROM "JournalLine" line
    JOIN "JournalEntry" entry ON entry.id = line."journalEntryId"
    WHERE line."companyId" = ${companyId} AND line."accountId" = ${accountId} AND entry.status = 'SAVED'
    GROUP BY entry."entryDate"
  `;
  return rows.map((row) => ({ date: dateKey(row.day), fils: toFils(row.moved) }));
}

/** What each petty cash account holds in the ledger now, manual journal entries included. */
export async function listPettyCashBalances(db: Reader, companyId: string): Promise<Array<{ id: string; name: string; balanceFils: number }>> {
  const [ids, paths] = await Promise.all([pettyCashAccountIds(db, companyId), loadAccountPathNames(db, companyId)]);
  return Promise.all(ids.map(async (id) => ({
    id,
    name: paths.get(id) ?? '',
    balanceFils: await balanceFils(db, companyId, id),
  })));
}

/**
 * Moves petty cash receipts into a bank in one entry: debit the bank, credit petty cash. The customers were already
 * credited when the cash was received, so receivable, sales and VAT are not touched. The adjustment is petty cash's
 * own money going to the bank with them (or cash held back), so it is part of the same two lines and not an expense.
 */
export async function depositPettyCashReceipts(
  tx: Tx,
  input: { companyId: string; userId: string | null; receiptIds: string[]; adjustment: string; bankAccountId: string; depositDate: string },
): Promise<{ depositId: string }> {
  await ensureAccountingDefaults(tx, input.companyId);
  const receiptIds = [...new Set(input.receiptIds)];
  if (receiptIds.length === 0) throw new AccountingError('Select a payment to deposit.');
  const peek = await tx.salesInvoiceReceipt.findMany({
    where: { id: { in: receiptIds }, companyId: input.companyId },
    select: { invoiceId: true },
  });
  if (peek.length !== receiptIds.length) throw new AccountingError('Receipt not found.', 404);
  // The same locks that voiding the receipt or the invoice takes, so the two cannot cross. One order for every deposit.
  const invoiceIds = [...new Set(peek.map((row) => row.invoiceId))];
  await tx.$queryRaw`SELECT id FROM "SalesInvoice" WHERE id IN (${Prisma.join(invoiceIds)}) AND "companyId" = ${input.companyId} ORDER BY id FOR UPDATE`;
  const receipts = await tx.salesInvoiceReceipt.findMany({
    where: { id: { in: receiptIds }, companyId: input.companyId },
    include: {
      cashAccount: { select: { id: true, name: true, isPettyCash: true } },
      depositItems: { where: { cancelledAt: null }, select: { id: true } },
      invoice: { select: { invoiceNumber: true, customer: { select: { id: true, name: true } } } },
    },
    orderBy: [{ receiptDate: 'asc' }, { createdAt: 'asc' }],
  });
  for (const receipt of receipts) {
    const label = `Invoice ${receipt.invoice.invoiceNumber}`;
    if (receipt.voidedAt) throw new AccountingError(`${label}: this payment is void.`);
    if (receipt.depositItems.length > 0) throw new AccountingError(`${label}: this payment is already deposited.`, 409);
    if (receipt.method !== 'CASH' || !receipt.cashAccount || !isPettyCashAccount(receipt.cashAccount)) {
      throw new AccountingError(`${label}: only a payment received in petty cash can be deposited.`);
    }
  }
  const cash = receipts[0]?.cashAccount;
  if (!cash) throw new AccountingError('Receipt not found.', 404);
  if (receipts.some((receipt) => receipt.cashAccount?.id !== cash.id)) {
    throw new AccountingError('Select payments from one petty cash account.');
  }
  const { bankAccounts } = await listPaymentAccounts(tx, input.companyId);
  if (!bankAccounts.some((account) => account.id === input.bankAccountId)) {
    throw new AccountingError('Choose the bank the money was deposited to.');
  }
  const lastReceiptDate = receipts.map((receipt) => dateKey(receipt.receiptDate)).sort().at(-1) ?? '';
  const dateProblem = depositDateProblem(input.depositDate, lastReceiptDate, dubaiTodayYmd());
  if (dateProblem) throw new AccountingError(dateProblem);
  const depositDate = new Date(`${input.depositDate}T00:00:00.000Z`);

  const receiptsFils = receipts.reduce((sum, receipt) => sum + toFils(receipt.amount), 0);
  const adjustment = parseAdjustment(input.adjustment);
  if (!adjustment.ok) throw new AccountingError(`Adjustment: ${adjustment.error}`);
  const totalProblem = depositTotalProblem(receiptsFils, adjustment.fils);
  if (totalProblem) throw new AccountingError(totalProblem);
  const amountFils = receiptsFils + adjustment.fils;

  await tx.$queryRaw`SELECT id FROM "LedgerAccount" WHERE id = ${cash.id} AND "companyId" = ${input.companyId} FOR UPDATE`;
  const lowest = lowestBalanceFrom(await dailyMovement(tx, input.companyId, cash.id), input.depositDate);
  if (amountFils > lowest.fils) {
    const has = lowest.date === dubaiTodayYmd() ? 'has only' : `had on ${formatDate(lowest.date)} only`;
    throw new AccountingError(`${await loadAccountPathName(tx, input.companyId, cash)} ${has} ${lowest.fils < 0 ? balanceText(lowest.fils) : formatMoney(lowest.fils)}, so ${formatMoney(amountFils)} cannot be deposited from it.`);
  }

  const depositId = randomUUID();
  const oneCustomer = new Set(receipts.map((receipt) => receipt.invoice.customer.id)).size === 1;
  const journalEntryId = await insertSavedJournalTx(tx, {
    companyId: input.companyId,
    userId: input.userId,
    entryDate: depositDate,
    idempotencyKey: `petty-cash-deposit:${depositId}`,
    lines: depositJournalLines({
      amountFils,
      bankAccountId: input.bankAccountId,
      cashAccountId: cash.id,
      memo: depositLineMemo(receipts.map((receipt) => receipt.invoice.invoiceNumber), adjustment.fils),
      partyName: oneCustomer ? receipts[0].invoice.customer.name : null,
    }),
  });
  await tx.pettyCashDeposit.create({
    data: {
      id: depositId,
      companyId: input.companyId,
      cashAccountId: cash.id,
      bankAccountId: input.bankAccountId,
      journalEntryId,
      depositDate,
      amount: filsToDecimalString(amountFils),
      adjustment: filsToDecimalString(adjustment.fils),
      items: { create: receipts.map((receipt) => ({ receiptId: receipt.id, amount: receipt.amount })) },
    },
  });
  return { depositId };
}

/**
 * Reverses the deposit, so the money, adjustment included, is back in petty cash and the receipts can be deposited
 * again. It is reversed on the deposit date, like undoing a cleared cheque: a wrong bank is put right on the same day.
 */
export async function cancelPettyCashDeposit(
  tx: Tx,
  input: { companyId: string; userId: string | null; depositId: string },
): Promise<void> {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM "PettyCashDeposit" WHERE id = ${input.depositId} AND "companyId" = ${input.companyId} FOR UPDATE
  `;
  if (rows.length === 0) throw new AccountingError('Deposit not found.', 404);
  const deposit = await tx.pettyCashDeposit.findFirst({
    where: { id: input.depositId, companyId: input.companyId },
    include: { journalEntry: { select: { reversedById: true } } },
  });
  if (!deposit) throw new AccountingError('Deposit not found.', 404);
  if (deposit.cancelledAt) return;
  // Already reversed from the Journal page: keep that reversal instead of posting a second one.
  const cancelJournalEntryId = deposit.journalEntry.reversedById ?? await insertSavedReversalTx(tx, {
    companyId: input.companyId,
    userId: input.userId,
    sourceId: deposit.journalEntryId,
    idempotencyKey: `petty-cash-deposit-cancel:${deposit.id}`,
    entryDate: deposit.depositDate,
  });
  const cancelledAt = new Date();
  await tx.pettyCashDeposit.update({
    where: { id: deposit.id },
    data: { cancelledAt, cancelJournalEntryId, items: { updateMany: { where: {}, data: { cancelledAt } } } },
  });
}

/** A deposited receipt cannot be voided: the cash is no longer in petty cash. */
export async function assertReceiptsNotDeposited(tx: Tx, companyId: string, receiptIds: string[]): Promise<void> {
  if (receiptIds.length === 0) return;
  const deposit = await tx.pettyCashDeposit.findFirst({
    where: { companyId, cancelledAt: null, items: { some: { receiptId: { in: receiptIds } } } },
    select: { bankAccount: { select: { id: true, name: true } } },
  });
  if (deposit) {
    throw new AccountingError(`This cash was deposited to ${await loadAccountPathName(tx, companyId, deposit.bankAccount)}. Cancel that deposit on the Deposit page first.`);
  }
}
