import { randomUUID } from 'crypto';
import { Prisma, type PrismaClient } from '@prisma/client';

import { loadAccountPathName, loadAccountPathNames } from '@/lib/accounting/accountPath';
import { ensureAccountingDefaults } from '@/lib/accounting/defaults';
import { isPettyCashAccount } from '@/lib/accounting/paymentMethod';
import { depositDateProblem, depositJournalLines } from '@/lib/accounting/pettyCashDepositRules';
import { filsToDecimalString, formatMoney } from '@/lib/accounting/rules';
import { AccountingError, insertSavedJournalTx, insertSavedReversalTx } from '@/lib/accounting/service';
import { dubaiToday, listPaymentAccounts } from '@/lib/accounting/supplierPayables';
import { dubaiTodayYmd } from '@/lib/hr/payroll/calendar';
import { decimalToNumberOrZero } from '@/lib/utils/decimal';

type Tx = Prisma.TransactionClient;
type Reader = Tx | PrismaClient;

export type PettyCashReceiptRow = {
  receiptId: string;
  invoiceNumber: string;
  customerName: string;
  receiptDate: string;
  cashAccountName: string;
  amountFils: number;
  deposit: { id: string; date: string; bankName: string } | null;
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

/** Customer cash held in petty cash, one row for each invoice receipt. Deposited ones come from the deposit itself. */
export async function listPettyCashReceipts(
  db: Reader,
  companyId: string,
  status: 'WAITING' | 'DEPOSITED',
): Promise<PettyCashReceiptRow[]> {
  const rows = await db.salesInvoiceReceipt.findMany({
    where: {
      companyId,
      voidedAt: null,
      ...(status === 'WAITING'
        ? {
            method: 'CASH' as const,
            cashAccountId: { in: await pettyCashAccountIds(db, companyId) },
            deposits: { none: { cancelledAt: null } },
          }
        : { deposits: { some: { cancelledAt: null } } }),
    },
    include: {
      invoice: { select: { invoiceNumber: true, customer: { select: { name: true } } } },
      cashAccount: { select: { name: true } },
      deposits: { where: { cancelledAt: null }, include: { bankAccount: { select: { name: true } } } },
    },
    orderBy: [{ receiptDate: 'desc' }, { createdAt: 'desc' }],
  });
  const paths = await loadAccountPathNames(db, companyId);
  return rows.map((row) => {
    const deposit = row.deposits[0];
    return {
      receiptId: row.id,
      invoiceNumber: row.invoice.invoiceNumber,
      customerName: row.invoice.customer.name,
      receiptDate: dateKey(row.receiptDate),
      cashAccountName: (row.cashAccountId && paths.get(row.cashAccountId)) || row.cashAccount?.name || '',
      amountFils: toFils(row.amount),
      deposit: deposit
        ? { id: deposit.id, date: dateKey(deposit.depositDate), bankName: paths.get(deposit.bankAccountId) ?? deposit.bankAccount.name }
        : null,
    };
  });
}

async function balanceFils(tx: Tx, companyId: string, accountId: string, through?: Date): Promise<number> {
  const sum = await tx.journalLine.aggregate({
    where: {
      companyId,
      accountId,
      journalEntry: { status: 'SAVED', ...(through ? { entryDate: { lte: through } } : {}) },
    },
    _sum: { debit: true, credit: true },
  });
  return toFils(sum._sum.debit) - toFils(sum._sum.credit);
}

/**
 * Moves one petty cash receipt into a bank: debit the bank, credit petty cash. The customer was already
 * credited when the cash was received, so receivable, sales and VAT are not touched.
 */
export async function depositPettyCashReceipt(
  tx: Tx,
  input: { companyId: string; userId: string | null; receiptId: string; bankAccountId: string; depositDate: string },
): Promise<{ depositId: string }> {
  await ensureAccountingDefaults(tx, input.companyId);
  const peek = await tx.salesInvoiceReceipt.findFirst({
    where: { id: input.receiptId, companyId: input.companyId },
    select: { invoiceId: true },
  });
  if (!peek) throw new AccountingError('Receipt not found.', 404);
  // The same lock that voiding the receipt or the invoice takes, so the two cannot cross.
  await tx.$queryRaw`SELECT id FROM "SalesInvoice" WHERE id = ${peek.invoiceId} AND "companyId" = ${input.companyId} FOR UPDATE`;
  const receipt = await tx.salesInvoiceReceipt.findFirst({
    where: { id: input.receiptId, companyId: input.companyId },
    include: {
      cashAccount: { select: { id: true, name: true, isPettyCash: true } },
      deposits: { where: { cancelledAt: null }, select: { id: true } },
      invoice: { select: { invoiceNumber: true, customer: { select: { name: true } } } },
    },
  });
  if (!receipt || receipt.voidedAt) throw new AccountingError('This payment is void.');
  if (receipt.deposits.length > 0) throw new AccountingError('This payment is already deposited.', 409);
  const cash = receipt.cashAccount;
  if (receipt.method !== 'CASH' || !cash || !isPettyCashAccount(cash)) {
    throw new AccountingError('Only a payment received in petty cash can be deposited.');
  }
  const { bankAccounts } = await listPaymentAccounts(tx, input.companyId);
  if (!bankAccounts.some((account) => account.id === input.bankAccountId)) {
    throw new AccountingError('Choose the bank the money was deposited to.');
  }
  const dateProblem = depositDateProblem(input.depositDate, dateKey(receipt.receiptDate), dubaiTodayYmd());
  if (dateProblem) throw new AccountingError(dateProblem);
  const depositDate = new Date(`${input.depositDate}T00:00:00.000Z`);

  await tx.$queryRaw`SELECT id FROM "LedgerAccount" WHERE id = ${cash.id} AND "companyId" = ${input.companyId} FOR UPDATE`;
  const amountFils = toFils(receipt.amount);
  const availableFils = Math.min(
    await balanceFils(tx, input.companyId, cash.id, depositDate),
    await balanceFils(tx, input.companyId, cash.id),
  );
  if (amountFils > availableFils) {
    throw new AccountingError(`${await loadAccountPathName(tx, input.companyId, cash)} has only ${formatMoney(availableFils)}, so ${formatMoney(amountFils)} cannot be deposited from it.`);
  }

  const depositId = randomUUID();
  const journalEntryId = await insertSavedJournalTx(tx, {
    companyId: input.companyId,
    userId: input.userId,
    entryDate: depositDate,
    idempotencyKey: `petty-cash-deposit:${depositId}`,
    lines: depositJournalLines({
      amountFils,
      bankAccountId: input.bankAccountId,
      cashAccountId: cash.id,
      memo: `Deposit · Invoice ${receipt.invoice.invoiceNumber}`,
      partyName: receipt.invoice.customer.name,
    }),
  });
  await tx.pettyCashDeposit.create({
    data: {
      id: depositId,
      companyId: input.companyId,
      receiptId: receipt.id,
      cashAccountId: cash.id,
      bankAccountId: input.bankAccountId,
      journalEntryId,
      depositDate,
      amount: filsToDecimalString(amountFils),
    },
  });
  return { depositId };
}

/** Reverses the deposit, so the money is back in petty cash and the receipt can be deposited again. */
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
    entryDate: dubaiToday(),
  });
  await tx.pettyCashDeposit.update({
    where: { id: deposit.id },
    data: { cancelledAt: new Date(), cancelJournalEntryId },
  });
}

/** A deposited receipt cannot be voided: the cash is no longer in petty cash. */
export async function assertReceiptsNotDeposited(tx: Tx, companyId: string, receiptIds: string[]): Promise<void> {
  if (receiptIds.length === 0) return;
  const deposit = await tx.pettyCashDeposit.findFirst({
    where: { companyId, receiptId: { in: receiptIds }, cancelledAt: null },
    select: { bankAccount: { select: { id: true, name: true } } },
  });
  if (deposit) {
    throw new AccountingError(`This cash was deposited to ${await loadAccountPathName(tx, companyId, deposit.bankAccount)}. Cancel that deposit on the Deposit page first.`);
  }
}
