import { randomUUID } from 'crypto';
import { Prisma, type PrismaClient } from '@prisma/client';

import { loadAccountPathName, loadAccountPathNames } from '@/lib/accounting/accountPath';
import { chequeDocumentLabel, voidBatchDecision } from '@/lib/accounting/batchPayment';
import { chequeSettlementDateProblem } from '@/lib/accounting/chequeSettlement';
import { ensureAccountingDefaults } from '@/lib/accounting/defaults';
import { isPettyCashAccount } from '@/lib/accounting/paymentMethod';
import {
  chequeBankProblem,
  filsToDecimalString,
  type CashAccountFacts,
} from '@/lib/accounting/rules';
import { AccountingError, insertSavedJournalTx, insertSavedReversalTx } from '@/lib/accounting/service';
import { dubaiTodayYmd } from '@/lib/hr/payroll/calendar';
import { decimalToNumberOrZero } from '@/lib/utils/decimal';

type Tx = Prisma.TransactionClient;
type Reader = Prisma.TransactionClient | PrismaClient;

const ACTIVE = ['PENDING', 'CLEARED'] as const;

export type PreparedCustomerCheque = {
  id: string;
  clearingAccountId: string;
  chequeNumber: string;
  chequeDate: Date;
};

function dateKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function parseIsoDate(value: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new AccountingError('Enter a valid date.');
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new AccountingError('Enter a valid date.');
  }
  return date;
}

function toFils(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100);
}

function cashFacts(account: {
  name: string;
  isPettyCash: boolean | null;
  isActive: boolean;
  systemKey: string | null;
  accountType: {
    systemKey: string | null;
    increaseSide: CashAccountFacts['increaseSide'];
    statementGroup: { reportsOn: CashAccountFacts['reportsOn']; normalSide: CashAccountFacts['normalSide'] };
  };
  _count: { children: number };
}): CashAccountFacts {
  return {
    isActive: account.isActive,
    childCount: account._count.children,
    typeKey: account.accountType.systemKey,
    accountKey: account.systemKey,
    reportsOn: account.accountType.statementGroup.reportsOn,
    normalSide: account.accountType.statementGroup.normalSide,
    increaseSide: account.accountType.increaseSide,
    pettyCash: isPettyCashAccount(account),
  };
}

export function assertSettlementDate(outcome: 'CLEAR' | 'BOUNCE', date: string, chequeDate: Date, recordedDate: Date | null | undefined) {
  const problem = chequeSettlementDateProblem({
    outcome,
    date,
    chequeDate: dateKey(chequeDate),
    recordedDate: recordedDate ? dateKey(recordedDate) : null,
    today: dubaiTodayYmd(),
  });
  if (problem) throw new AccountingError(problem);
}

export function customerChequeConflictMessage(error: unknown): string | null {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') return null;
  const target = JSON.stringify(error.meta ?? {});
  if (target.includes('active_number') || target.includes('chequeNumber')) {
    return 'That cheque number is already pending or cleared.';
  }
  return null;
}

async function assertChequeBank(tx: Tx, companyId: string, bankAccountId: string) {
  const account = await tx.ledgerAccount.findFirst({
    where: { id: bankAccountId, companyId },
    include: {
      accountType: { include: { statementGroup: true } },
      _count: { select: { children: true } },
    },
  });
  if (!account) throw new AccountingError('Choose a bank account.');
  const problem = chequeBankProblem(cashFacts(account), await loadAccountPathName(tx, companyId, account));
  if (problem) throw new AccountingError(problem);
  return account;
}

async function clearingAccount(tx: Tx, companyId: string) {
  await ensureAccountingDefaults(tx, companyId);
  const row = await tx.ledgerAccount.findFirst({
    where: { companyId, systemKey: 'cheques_receivable' },
    select: { id: true },
  });
  if (!row) throw new AccountingError('Cheques receivable is missing. Add that account before posting.');
  return row;
}

export async function prepareCustomerCheque(
  tx: Tx,
  input: {
    companyId: string;
    invoiceId?: string | null;
    chequeNumber?: string | null;
    chequeDate?: string | null;
  },
): Promise<PreparedCustomerCheque> {
  const chequeNumber = input.chequeNumber?.trim() ?? '';
  const chequeDate = input.chequeDate?.trim() ?? '';
  if (!chequeNumber) throw new AccountingError('Enter the cheque number.');
  if (!chequeDate) throw new AccountingError('Enter the cheque date.');
  const parsedDate = parseIsoDate(chequeDate);
  const duplicate = await tx.customerCheque.findFirst({
    where: {
      companyId: input.companyId,
      status: { in: [...ACTIVE] },
      chequeNumber: { equals: chequeNumber, mode: 'insensitive' },
    },
    select: { id: true },
  });
  if (duplicate) throw new AccountingError('That cheque number is already pending or cleared.');
  const clearing = await clearingAccount(tx, input.companyId);
  return {
    id: randomUUID(),
    clearingAccountId: clearing.id,
    chequeNumber,
    chequeDate: parsedDate,
  };
}

export async function insertCustomerCheque(
  tx: Tx,
  input: PreparedCustomerCheque & { companyId: string; invoiceId: string; amountFils: number; receiptId: string },
): Promise<void> {
  try {
    await tx.customerCheque.create({
      data: {
        id: input.id,
        companyId: input.companyId,
        invoiceId: input.invoiceId,
        receiptId: input.receiptId,
        chequeNumber: input.chequeNumber,
        chequeDate: input.chequeDate,
        amount: filsToDecimalString(input.amountFils),
        status: 'PENDING',
      },
    });
  } catch (error) {
    const message = customerChequeConflictMessage(error);
    if (message) throw new AccountingError(message);
    throw error;
  }
}

/** The bank is chosen here: it is the company account the cheque was deposited to. */
export async function clearCustomerCheque(
  tx: Tx,
  input: { companyId: string; userId: string | null; chequeId: string; clearedOn: string; bankAccountId?: string | null },
): Promise<void> {
  const cheque = await tx.customerCheque.findFirst({
    where: { id: input.chequeId, companyId: input.companyId },
    include: { invoice: { include: { paymentJournal: { select: { entryDate: true } } } }, receipt: { select: { receiptDate: true } } },
  });
  if (!cheque) throw new AccountingError('Cheque not found.', 404);
  await tx.$queryRaw`SELECT id FROM "CustomerCheque" WHERE id = ${cheque.id} AND "companyId" = ${input.companyId} FOR UPDATE`;
  const current = await tx.customerCheque.findFirst({
    where: { id: cheque.id, companyId: input.companyId },
    select: { status: true },
  });
  if (current?.status !== 'PENDING') throw new AccountingError('Only a pending cheque can be marked cleared.');
  const clearedOn = parseIsoDate(input.clearedOn);
  assertSettlementDate('CLEAR', input.clearedOn, cheque.chequeDate, cheque.receipt?.receiptDate ?? cheque.invoice.paymentJournal?.entryDate);
  const bankAccountId = input.bankAccountId?.trim() ?? '';
  if (!bankAccountId) throw new AccountingError('Choose the bank this cheque was deposited to.');
  await assertChequeBank(tx, input.companyId, bankAccountId);
  await ensureAccountingDefaults(tx, input.companyId);
  const clearing = await clearingAccount(tx, input.companyId);
  const documentNumber = await customerChequeDocuments(tx, input.companyId, cheque.receiptId, cheque.invoice.invoiceNumber);
  const memo = `Cheque ${cheque.chequeNumber} · ${documentNumber}`;
  const amount = filsToDecimalString(toFils(decimalToNumberOrZero(cheque.amount)));
  const journalId = await insertSavedJournalTx(tx, {
    companyId: input.companyId,
    userId: input.userId,
    entryDate: clearedOn,
    idempotencyKey: await nextChequeClearKey(tx, input.companyId, `customer-cheque-clear:${cheque.id}`),
    lines: [
      { accountId: bankAccountId, debit: amount, credit: '', memo },
      { accountId: clearing.id, debit: '', credit: amount, memo },
    ],
  });
  await tx.customerCheque.update({
    where: { id: cheque.id },
    data: { status: 'CLEARED', clearedOn, clearJournalEntryId: journalId, bankAccountId },
  });
}

/** Clearing again after an undo needs its own key: the first one still belongs to the reversed entry. */
export async function nextChequeClearKey(tx: Tx, companyId: string, baseKey: string): Promise<string> {
  const used = await tx.journalEntry.count({
    where: { companyId, OR: [{ idempotencyKey: baseKey }, { idempotencyKey: { startsWith: `${baseKey}:r` } }] },
  });
  return used === 0 ? baseKey : `${baseKey}:r${used}`;
}

/** Reverses the entry that cleared a cheque, on the day it was cleared, so the bank is as if it never cleared. */
export async function reverseChequeClear(
  tx: Tx,
  input: { companyId: string; userId: string | null; clearJournalEntryId: string; clearedOn: Date; keyPrefix: string },
): Promise<void> {
  await reverseJournalOnce(tx, {
    companyId: input.companyId,
    userId: input.userId,
    sourceId: input.clearJournalEntryId,
    idempotencyKey: `${input.keyPrefix}:${input.clearJournalEntryId}`,
    entryDate: input.clearedOn,
  });
}

/** Puts a cheque cleared by mistake back to pending. The bank is chosen again when it is cleared. */
export async function undoCustomerChequeClear(
  tx: Tx,
  input: { companyId: string; userId: string | null; chequeId: string },
): Promise<void> {
  await tx.$queryRaw`SELECT id FROM "CustomerCheque" WHERE id = ${input.chequeId} AND "companyId" = ${input.companyId} FOR UPDATE`;
  const cheque = await tx.customerCheque.findFirst({
    where: { id: input.chequeId, companyId: input.companyId },
    select: { id: true, status: true, clearedOn: true, clearJournalEntryId: true },
  });
  if (!cheque) throw new AccountingError('Cheque not found.', 404);
  if (cheque.status !== 'CLEARED' || !cheque.clearedOn || !cheque.clearJournalEntryId) {
    throw new AccountingError('Only a cleared cheque can be put back to pending.');
  }
  await reverseChequeClear(tx, {
    companyId: input.companyId,
    userId: input.userId,
    clearJournalEntryId: cheque.clearJournalEntryId,
    clearedOn: cheque.clearedOn,
    keyPrefix: 'customer-cheque-clear-undo',
  });
  await tx.customerCheque.update({
    where: { id: cheque.id },
    data: { status: 'PENDING', clearedOn: null, clearJournalEntryId: null, bankAccountId: null },
  });
}

async function customerChequeDocuments(tx: Reader, companyId: string, receiptId: string | null, fallback: string) {
  if (!receiptId) return fallback;
  const receipt = await tx.salesInvoiceReceipt.findFirst({
    where: { id: receiptId, companyId },
    select: { batchKey: true },
  });
  if (!receipt?.batchKey) return fallback;
  const slices = await tx.salesInvoiceReceipt.findMany({
    where: { companyId, batchKey: receipt.batchKey },
    select: { invoice: { select: { invoiceNumber: true } } },
  });
  return chequeDocumentLabel(slices.map((slice) => slice.invoice.invoiceNumber)) || fallback;
}

async function reverseJournalOnce(
  tx: Tx,
  input: { companyId: string; userId: string | null; sourceId: string; idempotencyKey: string; entryDate: Date },
) {
  const existing = await tx.journalEntry.findFirst({
    where: { companyId: input.companyId, idempotencyKey: input.idempotencyKey },
    select: { id: true },
  });
  if (existing) return existing.id;
  const source = await tx.journalEntry.findFirst({
    where: { id: input.sourceId, companyId: input.companyId },
    select: { reversedById: true },
  });
  if (!source) throw new AccountingError('Journal entry not found.', 404);
  if (source.reversedById) return source.reversedById;
  return insertSavedReversalTx(tx, input);
}

/** Cheque first, then every invoice in the batch. Cash never comes through here. */
export async function closeCustomerChequeBatch(
  tx: Tx,
  input: {
    companyId: string;
    userId: string | null;
    batchKey: string;
    entryDate: Date;
    mode: 'VOID' | 'BOUNCED';
  },
): Promise<boolean> {
  const batchKey = input.batchKey.trim();
  if (!batchKey) return false;
  const owner = await tx.salesInvoiceReceipt.findFirst({
    where: { companyId: input.companyId, batchKey, cheque: { isNot: null } },
    select: { cheque: { select: { id: true } } },
  });
  if (!owner?.cheque) return false;
  await tx.$queryRaw`SELECT id FROM "CustomerCheque" WHERE id = ${owner.cheque.id} AND "companyId" = ${input.companyId} FOR UPDATE`;
  const cheque = await tx.customerCheque.findFirst({
    where: { id: owner.cheque.id, companyId: input.companyId },
    select: { id: true, status: true },
  });
  if (!cheque) return false;
  const slices = await tx.salesInvoiceReceipt.findMany({
    where: { companyId: input.companyId, batchKey },
    select: { id: true, invoiceId: true, journalEntryId: true, voidedAt: true },
    orderBy: { invoiceId: 'asc' },
  });
  const live = slices.filter((slice) => !slice.voidedAt);
  const decision = voidBatchDecision({
    method: 'CHEQUE',
    chequeStatus: cheque.status,
    liveSliceCount: live.length,
  });
  if (decision === 'refuse') throw new AccountingError('This cheque is cleared. Undo the clear on the Cheques page first.');
  if (decision === 'single') return true;
  const invoiceIds = [...new Set(slices.map((slice) => slice.invoiceId))].sort();
  for (const invoiceId of invoiceIds) {
    await lockInvoiceRow(tx, input.companyId, invoiceId);
  }
  let firstReversal: string | null = null;
  if (decision === 'reverse-all') {
    for (const slice of [...live].sort((a, b) => a.invoiceId.localeCompare(b.invoiceId))) {
      const reversalId = await reverseJournalOnce(tx, {
        companyId: input.companyId,
        userId: input.userId,
        sourceId: slice.journalEntryId,
        idempotencyKey: `sales-invoice-receipt-void:${slice.id}`,
        entryDate: input.entryDate,
      });
      firstReversal ??= reversalId;
      await tx.salesInvoiceReceipt.update({
        where: { id: slice.id },
        data: { voidedAt: new Date(), voidJournalEntryId: reversalId },
      });
    }
  }
  if (cheque.status === 'PENDING') {
    await tx.customerCheque.update({
      where: { id: cheque.id },
      data: input.mode === 'BOUNCED'
        ? {
            status: 'BOUNCED',
            bouncedOn: input.entryDate,
            ...(firstReversal ? { bounceJournalEntryId: firstReversal } : {}),
          }
        : { status: 'VOID' },
    });
  }
  return true;
}

async function lockInvoiceRow(tx: Tx, companyId: string, invoiceId: string) {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "SalesInvoice" WHERE "id" = ${invoiceId} AND "companyId" = ${companyId} FOR UPDATE
  `;
  if (rows.length === 0) throw new AccountingError('Invoice not found.', 404);
}

export async function bounceCustomerCheque(
  tx: Tx,
  input: { companyId: string; userId: string | null; chequeId: string; bouncedOn: string },
): Promise<void> {
  const cheque = await tx.customerCheque.findFirst({
    where: { id: input.chequeId, companyId: input.companyId },
    select: { id: true, invoiceId: true },
  });
  if (!cheque) throw new AccountingError('Cheque not found.', 404);
  await tx.$queryRaw`SELECT id FROM "CustomerCheque" WHERE id = ${cheque.id} AND "companyId" = ${input.companyId} FOR UPDATE`;
  const current = await tx.customerCheque.findFirst({
    where: { id: cheque.id, companyId: input.companyId },
    include: { invoice: { include: { paymentJournal: { select: { entryDate: true } } } }, receipt: true },
  });
  if (!current || current.status !== 'PENDING') throw new AccountingError('Only a pending cheque can be marked bounced.');
  const bouncedOn = parseIsoDate(input.bouncedOn);
  assertSettlementDate('BOUNCE', input.bouncedOn, current.chequeDate, current.receipt?.receiptDate ?? current.invoice.paymentJournal?.entryDate);
  if (current.receipt?.batchKey && current.receipt.method === 'CHEQUE') {
    await closeCustomerChequeBatch(tx, {
      companyId: input.companyId,
      userId: input.userId,
      batchKey: current.receipt.batchKey,
      entryDate: bouncedOn,
      mode: 'BOUNCED',
    });
    return;
  }
  await lockInvoiceRow(tx, input.companyId, cheque.invoiceId);
  if (current.receiptId) {
    if (!current.receipt || current.receipt.voidedAt) throw new AccountingError('This payment is already void.');
    const reversalId = await insertSavedReversalTx(tx, {
      companyId: input.companyId,
      userId: input.userId,
      sourceId: current.receipt.journalEntryId,
      idempotencyKey: `sales-invoice-receipt-void:${current.receiptId}`,
      entryDate: bouncedOn,
    });
    await tx.salesInvoiceReceipt.update({
      where: { id: current.receiptId },
      data: { voidedAt: new Date(), voidJournalEntryId: reversalId },
    });
    await tx.customerCheque.update({
      where: { id: current.id },
      data: { status: 'BOUNCED', bouncedOn, bounceJournalEntryId: reversalId },
    });
    return;
  }
  if (!current.invoice.paymentJournalEntryId) throw new AccountingError('This payment is already void.');
  const reversalId = await insertSavedReversalTx(tx, {
    companyId: input.companyId,
    userId: input.userId,
    sourceId: current.invoice.paymentJournalEntryId,
    idempotencyKey: `sales-invoice-receipt-void:${current.id}`,
    entryDate: bouncedOn,
  });
  await tx.salesInvoice.update({
    where: { id: current.invoiceId },
    data: { paymentAccountId: null, paymentJournalEntryId: null },
  });
  await tx.customerCheque.update({
    where: { id: current.id },
    data: { status: 'BOUNCED', bouncedOn, bounceJournalEntryId: reversalId },
  });
}

export type ChequeRegisterRow = {
  id: string;
  type: 'PAYABLE' | 'RECEIVABLE';
  date: string;
  issueDate: string;
  issuedAt: string;
  chequeNumber: string;
  partyName: string;
  documentNumber: string;
  bankAccountId: string | null;
  bankName: string | null;
  amountFils: number;
  status: 'PENDING' | 'CLEARED' | 'VOID' | 'BOUNCED';
  clearedOn: string | null;
  bouncedOn: string | null;
};

export async function listCustomerCheques(db: Reader, companyId: string): Promise<ChequeRegisterRow[]> {
  const rows = await db.customerCheque.findMany({
    where: { companyId },
    include: {
      bankAccount: { select: { name: true } },
      receipt: { include: { journalEntry: { select: { entryDate: true } } } },
      invoice: {
        include: {
          customer: { select: { name: true } },
          paymentJournal: { select: { entryDate: true } },
        },
      },
    },
    orderBy: [{ chequeDate: 'desc' }, { createdAt: 'desc' }],
  });
  const paths = await loadAccountPathNames(db, companyId);
  const keys = [...new Set(rows.flatMap((row) => (row.receipt?.batchKey ? [row.receipt.batchKey] : [])))];
  const labels = new Map<string, string>();
  if (keys.length > 0) {
    const slices = await db.salesInvoiceReceipt.findMany({
      where: { companyId, batchKey: { in: keys } },
      select: { batchKey: true, invoice: { select: { invoiceNumber: true } } },
    });
    const grouped = new Map<string, string[]>();
    for (const slice of slices) {
      if (!slice.batchKey) continue;
      const list = grouped.get(slice.batchKey) ?? [];
      list.push(slice.invoice.invoiceNumber);
      grouped.set(slice.batchKey, list);
    }
    for (const [key, numbers] of grouped) labels.set(key, chequeDocumentLabel(numbers));
  }
  return rows.map((row) => ({
    id: row.id,
    type: 'RECEIVABLE' as const,
    date: dateKey(row.chequeDate),
    issueDate: row.receipt?.journalEntry
      ? dateKey(row.receipt.journalEntry.entryDate)
      : row.invoice.paymentJournal
        ? dateKey(row.invoice.paymentJournal.entryDate)
        : dubaiTodayYmd(row.createdAt),
    issuedAt: row.createdAt.toISOString(),
    chequeNumber: row.chequeNumber,
    partyName: row.invoice.customer.name,
    documentNumber: row.receipt?.batchKey
      ? (labels.get(row.receipt.batchKey) ?? row.invoice.invoiceNumber)
      : row.invoice.invoiceNumber,
    bankAccountId: row.bankAccountId,
    bankName: row.bankAccountId ? paths.get(row.bankAccountId) ?? row.bankAccount?.name ?? null : null,
    amountFils: toFils(decimalToNumberOrZero(row.amount)),
    status: row.status,
    clearedOn: row.clearedOn ? dateKey(row.clearedOn) : null,
    bouncedOn: row.bouncedOn ? dateKey(row.bouncedOn) : null,
  }));
}
