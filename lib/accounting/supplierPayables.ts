import { randomUUID } from 'crypto';
import { Prisma, type PrismaClient } from '@prisma/client';

import { insertSavedJournalTx, insertSavedReversalTx, AccountingError } from '@/lib/accounting/service';
import { filsToDecimalString, parseMoney } from '@/lib/accounting/rules';
import { GOODS_BILLED_NOT_RECEIVED_NAME, GOODS_RECEIVED_NOT_BILLED_NAME } from '@/lib/accounting/defaults';
import { recomputeReceiptSettlement } from '@/lib/stock/lpoBillState';
import { INVENTORY_ACCOUNT_NAME } from '@/lib/sales/invoicePosting';
import { decimalToNumberOrZero } from '@/lib/utils/decimal';
import { parseReceiptCancellationMetadata } from '@/lib/utils/receiptCancellation';
import {
  buildStockBatchReceiptHeaderMeta,
  mergeStockBatchReceiptMeta,
  parseReceiptHeaderMetadata,
} from '@/lib/utils/receiptHeaderMetadata';
import { parseReceiptLineMetadata } from '@/lib/utils/receiptLineMetadata';

type Tx = Prisma.TransactionClient;
type Reader = Tx | PrismaClient;

export const ACCOUNTS_PAYABLE_NAME = 'Accounts Payable';
export const CHEQUES_PAYABLE_NAME = 'Cheques payable';
export const VAT_ACCOUNT_NAME = 'VAT';

const BLOCKED_CASH_NAMES = [
  INVENTORY_ACCOUNT_NAME,
  VAT_ACCOUNT_NAME,
  ACCOUNTS_PAYABLE_NAME,
  CHEQUES_PAYABLE_NAME,
  'Accounts Receivable',
  GOODS_BILLED_NOT_RECEIVED_NAME,
  GOODS_RECEIVED_NOT_BILLED_NAME,
];

type ReceiptBatch = {
  supplierId: string | null;
  supplier: string | null;
  receivedDate: Date;
  totalCost: Prisma.Decimal;
  notes: string | null;
  meta: Prisma.JsonValue;
};

type BillFigures = {
  supplierId: string;
  supplierName: string;
  invoiceNumber: string | null;
  billDate: Date;
  subtotalFils: number;
  taxFils: number;
  totalFils: number;
  inventoryFils: number;
  prepaidDebitFils: number;
  prepaidCreditFils: number;
  unbilledDebitFils: number;
  unbilledCreditFils: number;
};

function toFils(amount: number): number {
  if (!Number.isFinite(amount)) return 0;
  return Math.round((amount + Number.EPSILON) * 100);
}

function utcDateOnly(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

export function dubaiToday(): Date {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dubai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const [year, month, day] = parts.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day));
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

function dateKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

async function ensureNamedAccount(
  tx: Tx,
  companyId: string,
  name: string,
  typeName: string,
): Promise<{ id: string; accountTypeId: string; parentId: string | null }> {
  const existing = await tx.ledgerAccount.findFirst({
    where: { companyId, name: { equals: name, mode: 'insensitive' } },
    select: { id: true, accountTypeId: true, parentId: true },
    orderBy: { createdAt: 'asc' },
  });
  if (existing) return existing;
  const type = await tx.ledgerAccountType.findFirst({
    where: { companyId, name: typeName },
    select: { id: true },
  });
  if (!type) throw new AccountingError(`${name} is missing. Add that account before posting.`);
  const created = await tx.ledgerAccount.create({
    data: {
      id: randomUUID(),
      companyId,
      accountTypeId: type.id,
      name,
      isActive: true,
    },
    select: { id: true, accountTypeId: true, parentId: true },
  });
  return created;
}

async function payableControl(tx: Tx, companyId: string) {
  const rows = await tx.ledgerAccount.findMany({
    where: { companyId, name: { equals: ACCOUNTS_PAYABLE_NAME, mode: 'insensitive' } },
    select: { id: true, accountTypeId: true, parentId: true },
  });
  const root = rows.find((row) => !row.parentId) ?? rows[0];
  if (root) return root;
  return ensureNamedAccount(tx, companyId, ACCOUNTS_PAYABLE_NAME, ACCOUNTS_PAYABLE_NAME);
}

async function ensureSupplierLedger(tx: Tx, companyId: string, supplierId: string): Promise<{ id: string; name: string }> {
  const supplier = await tx.supplier.findFirst({
    where: { id: supplierId, companyId },
    select: { id: true, name: true },
  });
  if (!supplier) throw new AccountingError('Supplier not found.', 404);
  const name = supplier.name.trim();
  if (!name) throw new AccountingError('The supplier needs a name before a bill can be posted.');

  const linked = await tx.ledgerAccount.findFirst({
    where: { companyId, supplierId },
    select: { id: true, name: true },
  });
  if (linked) return { id: linked.id, name: supplier.name };

  const parent = await payableControl(tx, companyId);
  const sameName = await tx.ledgerAccount.findFirst({
    where: { companyId, parentId: parent.id, name: { equals: name, mode: 'insensitive' } },
    select: { id: true, supplierId: true },
  });
  if (sameName && sameName.supplierId !== supplierId) {
    throw new AccountingError(`An account named ${name} already exists under Accounts Payable.`);
  }
  if (sameName?.supplierId === supplierId) return { id: sameName.id, name: supplier.name };

  const created = await tx.ledgerAccount.create({
    data: {
      id: randomUUID(),
      companyId,
      accountTypeId: parent.accountTypeId,
      parentId: parent.id,
      supplierId,
      name,
      isActive: true,
    },
    select: { id: true },
  });
  return { id: created.id, name: supplier.name };
}

function figuresFromBatches(batches: ReceiptBatch[]): BillFigures | null {
  if (batches.length === 0) return null;
  if (batches.some((batch) => parseReceiptCancellationMetadata(batch.notes).isCancelled)) {
    throw new AccountingError('A cancelled receipt cannot be billed.');
  }
  const header = parseReceiptHeaderMetadata(batches[0]?.meta);
  const supplierId = batches.find((batch) => batch.supplierId)?.supplierId ?? null;
  if (!supplierId) throw new AccountingError('Supplier is required. Search and select a supplier before posting.');
  let billSubtotal = 0;
  let inventory = 0;
  let prepaidDebit = 0;
  let prepaidCredit = 0;
  let unbilledDebit = 0;
  let unbilledCredit = 0;
  let explicitSettlement = false;
  for (const batch of batches) {
    const line = parseReceiptLineMetadata(batch.meta);
    const billed = line.billQuantity != null && line.displayUnitCost != null
      ? line.billQuantity * line.displayUnitCost
      : line.displayQuantity != null && line.displayUnitCost != null
        ? line.displayQuantity * line.displayUnitCost
        : decimalToNumberOrZero(batch.totalCost);
    billSubtotal += billed;
    if (line.inventoryValue != null) {
      explicitSettlement = true;
      inventory += line.inventoryValue + (line.revalue ?? 0);
      prepaidDebit += line.prepaidDebit ?? 0;
      prepaidCredit += line.prepaidCredit ?? 0;
      unbilledDebit += line.unbilledDebit ?? 0;
      unbilledCredit += line.unbilledCredit ?? 0;
    } else {
      inventory += billed;
    }
  }
  const includeTax = header.includeTax === true;
  const tax = includeTax ? header.taxAmount ?? 0 : 0;
  const subtotalFils = toFils(billSubtotal);
  const taxFils = includeTax ? toFils(tax) : 0;
  const summedFils = subtotalFils + taxFils;
  const headerFils = header.billAmount == null ? null : toFils(header.billAmount);
  const combinedFils = toFils(billSubtotal + tax);
  if (headerFils != null && headerFils !== summedFils && headerFils !== combinedFils) {
    throw new AccountingError('The bill amount does not match the receipt subtotal and tax.');
  }
  const totalFils = headerFils ?? summedFils;
  const legacyInventoryFils = taxFils > 0 ? totalFils - taxFils : totalFils;
  const inventoryFils = explicitSettlement ? toFils(inventory) : legacyInventoryFils;
  const prepaidDebitFils = explicitSettlement ? toFils(prepaidDebit) : 0;
  const prepaidCreditFils = explicitSettlement ? toFils(prepaidCredit) : 0;
  const unbilledDebitFils = explicitSettlement ? toFils(unbilledDebit) : 0;
  const unbilledCreditFils = explicitSettlement ? toFils(unbilledCredit) : 0;
  const storedSubtotalFils = explicitSettlement ? subtotalFils : legacyInventoryFils;
  const storedTaxFils = explicitSettlement ? (taxFils > 0 ? totalFils - storedSubtotalFils : 0) : (taxFils > 0 ? totalFils - legacyInventoryFils : 0);
  const debitFils = inventoryFils + storedTaxFils + prepaidDebitFils + unbilledDebitFils;
  const creditFils = prepaidCreditFils + unbilledCreditFils + totalFils;
  return {
    supplierId,
    supplierName: batches.find((batch) => batch.supplier)?.supplier?.trim() || '',
    invoiceNumber: header.supplierInvoiceNumber,
    billDate: utcDateOnly(batches[0].receivedDate),
    subtotalFils: storedSubtotalFils,
    taxFils: storedTaxFils,
    totalFils,
    inventoryFils: inventoryFils + (creditFils - debitFils),
    prepaidDebitFils,
    prepaidCreditFils,
    unbilledDebitFils,
    unbilledCreditFils,
  };
}

async function loadReceiptBatches(tx: Tx, companyId: string, receiptNumber: string): Promise<ReceiptBatch[]> {
  return tx.stockBatch.findMany({
    where: { companyId, receiptNumber },
    select: {
      supplierId: true,
      supplier: true,
      receivedDate: true,
      totalCost: true,
      notes: true,
      meta: true,
    },
    orderBy: { createdAt: 'asc' },
  });
}

async function activeBill(tx: Tx, companyId: string, receiptNumber: string) {
  return tx.supplierBill.findFirst({
    where: { companyId, receiptNumber, voidedAt: null },
    include: { payments: { include: { cheque: true } } },
  });
}

function paidFils(payments: Array<{ voidedAt: Date | null; amount: Prisma.Decimal }>): number {
  return payments
    .filter((payment) => !payment.voidedAt)
    .reduce((sum, payment) => sum + toFils(decimalToNumberOrZero(payment.amount)), 0);
}

export async function assertReceiptHasNoActivePayment(tx: Tx, companyId: string, receiptNumber: string): Promise<void> {
  const bill = await activeBill(tx, companyId, receiptNumber);
  if (!bill) return;
  if (bill.payments.some((payment) => !payment.voidedAt)) {
    throw new AccountingError('Void the payment before changing this receipt.');
  }
}

function moneyLine(accountId: string, debitFils: number, creditFils: number, memo: string, partyName: string) {
  if (debitFils <= 0 && creditFils <= 0) return [];
  return [{
    accountId,
    debit: debitFils > 0 ? filsToDecimalString(debitFils) : '',
    credit: creditFils > 0 ? filsToDecimalString(creditFils) : '',
    memo,
    partyName,
  }];
}

async function rememberSettlementJournal(tx: Tx, companyId: string, receiptNumber: string, journalEntryId: string | null) {
  const batches = await tx.stockBatch.findMany({
    where: { companyId, receiptNumber },
    select: { id: true, meta: true },
  });
  for (const batch of batches) {
    const header = parseReceiptHeaderMetadata(batch.meta);
    const receiptLine = batch.meta && typeof batch.meta === 'object' && !Array.isArray(batch.meta)
      ? (batch.meta as Record<string, unknown>).receiptLine
      : undefined;
    const lineMeta = receiptLine ? { receiptLine } : undefined;
    const headerMeta = buildStockBatchReceiptHeaderMeta({
      ...header,
      settlementJournalEntryId: journalEntryId,
    });
    await tx.stockBatch.update({
      where: { id: batch.id },
      data: { meta: mergeStockBatchReceiptMeta(lineMeta as never, headerMeta) },
    });
  }
}

async function postBillFromFigures(
  tx: Tx,
  input: {
    companyId: string;
    userId: string | null;
    receiptNumber: string;
    figures: BillFigures;
  },
): Promise<void> {
  const figures = input.figures;
  const hasMovement = figures.totalFils > 0
    || figures.inventoryFils > 0
    || figures.prepaidDebitFils > 0
    || figures.prepaidCreditFils > 0
    || figures.unbilledDebitFils > 0
    || figures.unbilledCreditFils > 0;
  if (!hasMovement) return;
  const existing = await activeBill(tx, input.companyId, input.receiptNumber);
  if (existing) throw new AccountingError('This receipt already has a vendor bill.');

  const ledger = await ensureSupplierLedger(tx, input.companyId, figures.supplierId);
  const inventory = figures.inventoryFils > 0
    ? await ensureNamedAccount(tx, input.companyId, INVENTORY_ACCOUNT_NAME, 'Other Current Asset')
    : null;
  const taxAccount = figures.taxFils > 0
    ? await ensureNamedAccount(tx, input.companyId, VAT_ACCOUNT_NAME, 'Other Current Liability')
    : null;
  const billedNotReceived = figures.prepaidDebitFils > 0 || figures.prepaidCreditFils > 0
    ? await ensureNamedAccount(tx, input.companyId, GOODS_BILLED_NOT_RECEIVED_NAME, 'Other Current Asset')
    : null;
  const receivedNotBilled = figures.unbilledDebitFils > 0 || figures.unbilledCreditFils > 0
    ? await ensureNamedAccount(tx, input.companyId, GOODS_RECEIVED_NOT_BILLED_NAME, 'Other Current Liability')
    : null;
  const memo = [input.receiptNumber, figures.invoiceNumber].filter(Boolean).join(' · ');
  const partyName = ledger.name;
  const lines = [
    ...(inventory ? moneyLine(inventory.id, figures.inventoryFils, 0, memo, partyName) : []),
    ...(taxAccount ? moneyLine(taxAccount.id, figures.taxFils, 0, memo, partyName) : []),
    ...(billedNotReceived ? moneyLine(billedNotReceived.id, figures.prepaidDebitFils, 0, memo, partyName) : []),
    ...(billedNotReceived ? moneyLine(billedNotReceived.id, 0, figures.prepaidCreditFils, memo, partyName) : []),
    ...(receivedNotBilled ? moneyLine(receivedNotBilled.id, figures.unbilledDebitFils, 0, memo, partyName) : []),
    ...(receivedNotBilled ? moneyLine(receivedNotBilled.id, 0, figures.unbilledCreditFils, memo, partyName) : []),
    ...(figures.totalFils > 0 ? moneyLine(ledger.id, 0, figures.totalFils, memo, partyName) : []),
  ];
  if (lines.length === 0) return;
  const billId = figures.totalFils > 0 ? randomUUID() : null;
  const journalEntryId = await insertSavedJournalTx(tx, {
    companyId: input.companyId,
    userId: input.userId,
    entryDate: figures.billDate,
    idempotencyKey: billId ? `supplier-bill:${billId}` : `supplier-receipt:${randomUUID()}`,
    lines,
  });
  if (billId) {
    await tx.supplierBill.create({
      data: {
        id: billId,
        companyId: input.companyId,
        receiptNumber: input.receiptNumber,
        supplierId: figures.supplierId,
        payableAccountId: ledger.id,
        journalEntryId,
        billDate: figures.billDate,
        subtotal: filsToDecimalString(figures.subtotalFils),
        taxAmount: filsToDecimalString(figures.taxFils),
        total: filsToDecimalString(figures.totalFils),
        supplierInvoiceNumber: figures.invoiceNumber,
      },
    });
    await rememberSettlementJournal(tx, input.companyId, input.receiptNumber, null);
    return;
  }
  await rememberSettlementJournal(tx, input.companyId, input.receiptNumber, journalEntryId);
}

export async function postReceiptVendorBill(
  tx: Tx,
  input: {
    companyId: string;
    userId: string | null;
    receiptNumber: string;
    supplierId: string;
    supplierName: string;
    receivedDate: Date;
    supplierInvoiceNumber: string | null;
    lines: Array<{ quantity: number; unitCost: number; billQuantity?: number }>;
    includeTax: boolean;
    taxAmount: number | null;
    headerBillAmount: number | null;
  },
): Promise<void> {
  await recomputeReceiptSettlement(tx, input.companyId, input.receiptNumber);
  const batches = await loadReceiptBatches(tx, input.companyId, input.receiptNumber);
  const figures = figuresFromBatches(batches);
  if (!figures) return;
  await postBillFromFigures(tx, {
    companyId: input.companyId,
    userId: input.userId,
    receiptNumber: input.receiptNumber,
    figures,
  });
}

export async function voidReceiptVendorBill(
  tx: Tx,
  input: { companyId: string; userId: string | null; receiptNumber: string },
): Promise<void> {
  await assertReceiptHasNoActivePayment(tx, input.companyId, input.receiptNumber);
  const bill = await activeBill(tx, input.companyId, input.receiptNumber);
  if (bill) {
    const reversalId = await insertSavedReversalTx(tx, {
      companyId: input.companyId,
      userId: input.userId,
      sourceId: bill.journalEntryId,
      idempotencyKey: `supplier-bill-void:${bill.id}`,
      entryDate: dubaiToday(),
    });
    await tx.supplierBill.update({
      where: { id: bill.id },
      data: { voidedAt: new Date(), voidJournalEntryId: reversalId },
    });
  }
  const batches = await loadReceiptBatches(tx, input.companyId, input.receiptNumber);
  const settlementJournalEntryId = batches
    .map((batch) => parseReceiptHeaderMetadata(batch.meta).settlementJournalEntryId)
    .find((id): id is string => Boolean(id));
  if (settlementJournalEntryId && settlementJournalEntryId !== bill?.journalEntryId) {
    const source = await tx.journalEntry.findFirst({
      where: { id: settlementJournalEntryId, companyId: input.companyId },
      select: { id: true, reversedById: true, status: true },
    });
    if (source && source.status === 'SAVED' && !source.reversedById) {
      await insertSavedReversalTx(tx, {
        companyId: input.companyId,
        userId: input.userId,
        sourceId: source.id,
        idempotencyKey: `supplier-receipt-void:${source.id}`,
        entryDate: dubaiToday(),
      });
    }
    await rememberSettlementJournal(tx, input.companyId, input.receiptNumber, null);
  }
}

export async function resyncUnpaidReceiptBill(
  tx: Tx,
  input: { companyId: string; userId: string | null; receiptNumber: string },
): Promise<void> {
  const existingBill = await activeBill(tx, input.companyId, input.receiptNumber);
  const existingBatches = await loadReceiptBatches(tx, input.companyId, input.receiptNumber);
  const hadSettlement = existingBatches.some((batch) => parseReceiptHeaderMetadata(batch.meta).settlementJournalEntryId);
  if (!existingBill && !hadSettlement) return;
  await voidReceiptVendorBill(tx, input);
  await recomputeReceiptSettlement(tx, input.companyId, input.receiptNumber);
  const batches = await loadReceiptBatches(tx, input.companyId, input.receiptNumber);
  const figures = figuresFromBatches(batches);
  if (!figures) return;
  await postBillFromFigures(tx, { ...input, figures });
}

async function openFilsOf(tx: Tx, billId: string): Promise<{ totalFils: number; paid: number; open: number; billDate: Date; payableAccountId: string }> {
  const bill = await tx.supplierBill.findFirst({
    where: { id: billId },
    include: { payments: true },
  });
  if (!bill || bill.voidedAt) throw new AccountingError('This bill is not open.');
  const total = toFils(decimalToNumberOrZero(bill.total));
  const paid = paidFils(bill.payments);
  return {
    totalFils: total,
    paid,
    open: total - paid,
    billDate: bill.billDate,
    payableAccountId: bill.payableAccountId,
  };
}

async function assertCashAccount(tx: Tx, companyId: string, accountId: string, payableAccountId: string) {
  const account = await tx.ledgerAccount.findFirst({
    where: { id: accountId, companyId },
    include: {
      accountType: { include: { statementGroup: true } },
      _count: { select: { children: true } },
    },
  });
  if (!account || !account.isActive) throw new AccountingError('Choose the account the money leaves.');
  if (account._count.children > 0) throw new AccountingError(`${account.name} has subaccounts. Post to a subaccount.`);
  if (account.accountType.statementGroup.name !== 'Asset') {
    throw new AccountingError('Cash comes from an asset account.');
  }
  if (account.id === payableAccountId) throw new AccountingError('Choose a different account from the supplier ledger.');
  const typeName = account.accountType.name.toLowerCase();
  const accountName = account.name.toLowerCase();
  if (typeName === 'accounts receivable' || accountName === 'accounts receivable') {
    throw new AccountingError('Accounts Receivable is what customers owe. Pay from petty cash or a bank account.');
  }
  if (typeName !== 'bank' && typeName !== 'other current asset') {
    throw new AccountingError('Pay from petty cash or a bank account.');
  }
  if (BLOCKED_CASH_NAMES.some((name) => name.toLowerCase() === accountName)) {
    throw new AccountingError(`${account.name} cannot be the account the money leaves.`);
  }
  return account;
}

async function assertBankAccount(tx: Tx, companyId: string, accountId: string) {
  const account = await tx.ledgerAccount.findFirst({
    where: { id: accountId, companyId },
    include: { accountType: true, _count: { select: { children: true } } },
  });
  if (!account || !account.isActive) throw new AccountingError('Choose a bank account.');
  if (account._count.children > 0) throw new AccountingError(`${account.name} has subaccounts. Post to a subaccount.`);
  if (account.accountType.name !== 'Bank') throw new AccountingError('Choose a bank account.');
  return account;
}

export async function paySupplierBill(
  tx: Tx,
  input: {
    companyId: string;
    userId: string | null;
    receiptNumber: string;
    method: 'CASH' | 'CHEQUE';
    paymentDate: string;
    amount: string;
    cashAccountId?: string | null;
    bankAccountId?: string | null;
    chequeNumber?: string | null;
  },
): Promise<{ paymentId: string }> {
  const amount = parseMoney(input.amount);
  if (!amount.ok) throw new AccountingError(amount.error);
  if (amount.fils <= 0) throw new AccountingError('Enter an amount greater than zero.');
  const paymentDate = parseIsoDate(input.paymentDate);

  let bill = await activeBill(tx, input.companyId, input.receiptNumber);
  if (!bill) {
    const batches = await loadReceiptBatches(tx, input.companyId, input.receiptNumber);
    if (batches.length === 0) throw new AccountingError('Receipt not found.', 404);
    const figures = figuresFromBatches(batches);
    if (!figures || figures.totalFils <= 0) throw new AccountingError('This receipt has nothing to pay.');
    await postBillFromFigures(tx, {
      companyId: input.companyId,
      userId: input.userId,
      receiptNumber: input.receiptNumber,
      figures,
    });
    bill = await activeBill(tx, input.companyId, input.receiptNumber);
  }
  if (!bill) throw new AccountingError('This receipt has nothing to pay.');

  await tx.$queryRaw`SELECT id FROM "SupplierBill" WHERE id = ${bill.id} FOR UPDATE`;
  const open = await openFilsOf(tx, bill.id);
  if (paymentDate < open.billDate) throw new AccountingError('The payment date cannot be before the bill date.');
  if (amount.fils > open.open) throw new AccountingError('The amount is higher than the open balance.');

  const supplier = await tx.supplier.findFirst({
    where: { id: bill.supplierId, companyId: input.companyId },
    select: { name: true },
  });
  const partyName = supplier?.name ?? null;
  const memo = [input.receiptNumber, bill.supplierInvoiceNumber].filter(Boolean).join(' · ');
  let creditAccountId = '';
  if (input.method === 'CASH') {
    const cashId = input.cashAccountId?.trim() ?? '';
    if (!cashId) throw new AccountingError('Choose the account the money leaves.');
    const cash = await assertCashAccount(tx, input.companyId, cashId, open.payableAccountId);
    creditAccountId = cash.id;
  } else {
    const bankId = input.bankAccountId?.trim() ?? '';
    const chequeNumber = input.chequeNumber?.trim() ?? '';
    if (!bankId) throw new AccountingError('Choose a bank account.');
    if (!chequeNumber) throw new AccountingError('Enter the cheque number.');
    await assertBankAccount(tx, input.companyId, bankId);
    const duplicate = await tx.supplierCheque.findFirst({
      where: {
        companyId: input.companyId,
        status: { in: ['PENDING', 'CLEARED'] },
        chequeNumber: { equals: chequeNumber, mode: 'insensitive' },
      },
      select: { id: true },
    });
    if (duplicate) throw new AccountingError('That cheque number is already pending or cleared.');
    const clearing = await ensureNamedAccount(tx, input.companyId, CHEQUES_PAYABLE_NAME, 'Other Current Liability');
    creditAccountId = clearing.id;
  }

  const paymentId = randomUUID();
  const journalEntryId = await insertSavedJournalTx(tx, {
    companyId: input.companyId,
    userId: input.userId,
    entryDate: paymentDate,
    idempotencyKey: `supplier-payment:${paymentId}`,
    lines: [
      { accountId: open.payableAccountId, debit: filsToDecimalString(amount.fils), credit: '', memo, partyName },
      { accountId: creditAccountId, debit: '', credit: filsToDecimalString(amount.fils), memo, partyName },
    ],
  });
  await tx.supplierPayment.create({
    data: {
      id: paymentId,
      companyId: input.companyId,
      billId: bill.id,
      journalEntryId,
      paymentDate,
      amount: filsToDecimalString(amount.fils),
      method: input.method,
      cashAccountId: input.method === 'CASH' ? creditAccountId : null,
    },
  });
  if (input.method === 'CHEQUE') {
    const bankId = input.bankAccountId?.trim() ?? '';
    await tx.supplierCheque.create({
      data: {
        id: randomUUID(),
        companyId: input.companyId,
        paymentId,
        chequeNumber: input.chequeNumber?.trim() ?? '',
        bankAccountId: bankId,
        chequeDate: paymentDate,
        amount: filsToDecimalString(amount.fils),
        status: 'PENDING',
      },
    });
  }
  return { paymentId };
}

export async function voidSupplierPayment(
  tx: Tx,
  input: { companyId: string; userId: string | null; paymentId: string },
): Promise<void> {
  const payment = await tx.supplierPayment.findFirst({
    where: { id: input.paymentId, companyId: input.companyId },
    include: { cheque: true },
  });
  if (!payment) throw new AccountingError('Payment not found.', 404);
  if (payment.voidedAt) throw new AccountingError('This payment is already void.');
  if (payment.cheque?.status === 'CLEARED') {
    throw new AccountingError('A cleared cheque cannot be voided here.');
  }
  const reversalId = await insertSavedReversalTx(tx, {
    companyId: input.companyId,
    userId: input.userId,
    sourceId: payment.journalEntryId,
    idempotencyKey: `supplier-payment-void:${payment.id}`,
    entryDate: dubaiToday(),
  });
  await tx.supplierPayment.update({
    where: { id: payment.id },
    data: { voidedAt: new Date(), voidJournalEntryId: reversalId },
  });
  if (payment.cheque && payment.cheque.status === 'PENDING') {
    await tx.supplierCheque.update({
      where: { id: payment.cheque.id },
      data: { status: 'VOID' },
    });
  }
}

export async function clearSupplierCheque(
  tx: Tx,
  input: { companyId: string; userId: string | null; chequeId: string; clearedOn: string },
): Promise<void> {
  const cheque = await tx.supplierCheque.findFirst({
    where: { id: input.chequeId, companyId: input.companyId },
    include: { payment: { include: { bill: true } }, bankAccount: true },
  });
  if (!cheque) throw new AccountingError('Cheque not found.', 404);
  if (cheque.status !== 'PENDING') throw new AccountingError('Only a pending cheque can be marked cleared.');
  const clearedOn = parseIsoDate(input.clearedOn);
  if (clearedOn < cheque.chequeDate) throw new AccountingError('The statement date cannot be before the cheque date.');
  const clearing = await ensureNamedAccount(tx, input.companyId, CHEQUES_PAYABLE_NAME, 'Other Current Liability');
  const memo = `Cheque ${cheque.chequeNumber} · ${cheque.payment.bill.receiptNumber}`;
  const journalId = await insertSavedJournalTx(tx, {
    companyId: input.companyId,
    userId: input.userId,
    entryDate: clearedOn,
    idempotencyKey: `supplier-cheque-clear:${cheque.id}`,
    lines: [
      { accountId: clearing.id, debit: filsToDecimalString(toFils(decimalToNumberOrZero(cheque.amount))), credit: '', memo },
      { accountId: cheque.bankAccountId, debit: '', credit: filsToDecimalString(toFils(decimalToNumberOrZero(cheque.amount))), memo },
    ],
  });
  await tx.supplierCheque.update({
    where: { id: cheque.id },
    data: { status: 'CLEARED', clearedOn, clearJournalEntryId: journalId },
  });
}

export async function bounceSupplierCheque(
  tx: Tx,
  input: { companyId: string; userId: string | null; chequeId: string; bouncedOn: string },
): Promise<void> {
  const cheque = await tx.supplierCheque.findFirst({
    where: { id: input.chequeId, companyId: input.companyId },
    include: { payment: true },
  });
  if (!cheque) throw new AccountingError('Cheque not found.', 404);
  if (cheque.status !== 'PENDING') throw new AccountingError('Only a pending cheque can be marked bounced.');
  if (cheque.payment.voidedAt) throw new AccountingError('This payment is already void.');
  const bouncedOn = parseIsoDate(input.bouncedOn);
  if (bouncedOn < cheque.chequeDate) throw new AccountingError('The date cannot be before the cheque date.');
  const reversalId = await insertSavedReversalTx(tx, {
    companyId: input.companyId,
    userId: input.userId,
    sourceId: cheque.payment.journalEntryId,
    idempotencyKey: `supplier-cheque-bounce:${cheque.id}`,
    entryDate: bouncedOn,
  });
  await tx.supplierPayment.update({
    where: { id: cheque.paymentId },
    data: { voidedAt: new Date(), voidJournalEntryId: reversalId },
  });
  await tx.supplierCheque.update({
    where: { id: cheque.id },
    data: { status: 'BOUNCED', bouncedOn },
  });
}

export type PayBillPreview = {
  receiptNumber: string;
  supplierId: string | null;
  supplierName: string;
  supplierInvoiceNumber: string | null;
  billDate: string | null;
  subtotalFils: number;
  taxFils: number;
  totalFils: number;
  paidFils: number;
  openFils: number;
  cancelled: boolean;
  hasBill: boolean;
  payments: Array<{
    id: string;
    date: string;
    amountFils: number;
    method: 'CASH' | 'CHEQUE';
    voided: boolean;
    cheque: { id: string; number: string; status: string; bankName: string } | null;
  }>;
};

export async function previewReceiptBill(
  db: Reader,
  companyId: string,
  receiptNumber: string,
): Promise<PayBillPreview | null> {
  const batches = await loadReceiptBatches(db, companyId, receiptNumber);
  if (batches.length === 0) return null;
  const cancelled = batches.some((batch) => parseReceiptCancellationMetadata(batch.notes).isCancelled);
  const bill = await db.supplierBill.findFirst({
    where: { companyId, receiptNumber, voidedAt: null },
    include: {
      payments: { include: { cheque: { include: { bankAccount: { select: { name: true } } } } }, orderBy: { createdAt: 'asc' } },
      supplier: { select: { name: true } },
    },
  });
  if (bill) {
    const total = toFils(decimalToNumberOrZero(bill.total));
    const paid = paidFils(bill.payments);
    return {
      receiptNumber,
      supplierId: bill.supplierId,
      supplierName: bill.supplier.name,
      supplierInvoiceNumber: bill.supplierInvoiceNumber,
      billDate: dateKey(bill.billDate),
      subtotalFils: toFils(decimalToNumberOrZero(bill.subtotal)),
      taxFils: toFils(decimalToNumberOrZero(bill.taxAmount)),
      totalFils: total,
      paidFils: paid,
      openFils: Math.max(0, total - paid),
      cancelled,
      hasBill: true,
      payments: bill.payments.map((payment) => ({
        id: payment.id,
        date: dateKey(payment.paymentDate),
        amountFils: toFils(decimalToNumberOrZero(payment.amount)),
        method: payment.method,
        voided: Boolean(payment.voidedAt),
        cheque: payment.cheque
          ? {
              id: payment.cheque.id,
              number: payment.cheque.chequeNumber,
              status: payment.cheque.status,
              bankName: payment.cheque.bankAccount.name,
            }
          : null,
      })),
    };
  }
  if (cancelled) {
    return {
      receiptNumber,
      supplierId: batches.find((batch) => batch.supplierId)?.supplierId ?? null,
      supplierName: batches.find((batch) => batch.supplier)?.supplier ?? '',
      supplierInvoiceNumber: parseReceiptHeaderMetadata(batches[0]?.meta).supplierInvoiceNumber,
      billDate: dateKey(utcDateOnly(batches[0].receivedDate)),
      subtotalFils: 0,
      taxFils: 0,
      totalFils: 0,
      paidFils: 0,
      openFils: 0,
      cancelled: true,
      hasBill: false,
      payments: [],
    };
  }
  let figures: BillFigures | null = null;
  try {
    figures = figuresFromBatches(batches);
  } catch {
    figures = null;
  }
  const supplier = figures
    ? await db.supplier.findFirst({ where: { id: figures.supplierId, companyId }, select: { name: true } })
    : null;
  return {
    receiptNumber,
    supplierId: figures?.supplierId ?? batches.find((batch) => batch.supplierId)?.supplierId ?? null,
    supplierName: supplier?.name || figures?.supplierName || batches.find((batch) => batch.supplier)?.supplier || '',
    supplierInvoiceNumber: figures?.invoiceNumber ?? null,
    billDate: figures ? dateKey(figures.billDate) : dateKey(utcDateOnly(batches[0].receivedDate)),
    subtotalFils: figures?.subtotalFils ?? 0,
    taxFils: figures?.taxFils ?? 0,
    totalFils: figures?.totalFils ?? 0,
    paidFils: 0,
    openFils: figures?.totalFils ?? 0,
    cancelled: false,
    hasBill: false,
    payments: [],
  };
}

export async function listUnpaidReceipts(db: Reader, companyId: string, query: string) {
  const batches = await db.stockBatch.findMany({
    where: { companyId, receiptNumber: { not: null } },
    select: {
      receiptNumber: true,
      supplierId: true,
      supplier: true,
      receivedDate: true,
      totalCost: true,
      notes: true,
      meta: true,
    },
    orderBy: { createdAt: 'desc' },
  });
  const grouped = new Map<string, ReceiptBatch[]>();
  for (const batch of batches) {
    if (!batch.receiptNumber) continue;
    const list = grouped.get(batch.receiptNumber) ?? [];
    list.push(batch);
    grouped.set(batch.receiptNumber, list);
  }
  const bills = await db.supplierBill.findMany({
    where: { companyId, voidedAt: null },
    include: { payments: true, supplier: { select: { name: true } } },
  });
  const billByReceipt = new Map(bills.map((bill) => [bill.receiptNumber, bill]));
  const needle = query.trim().toLowerCase();
  const rows: Array<{
    id: string;
    label: string;
    searchText: string;
    supplierName: string;
    invoice: string;
    billDate: string;
    subtotalFils: number;
    taxFils: number;
    totalFils: number;
    paidFils: number;
    openFils: number;
  }> = [];
  for (const [receiptNumber, receiptBatches] of grouped) {
    if (receiptBatches.some((batch) => parseReceiptCancellationMetadata(batch.notes).isCancelled)) continue;
    const bill = billByReceipt.get(receiptNumber);
    const headerInvoice = parseReceiptHeaderMetadata(receiptBatches[0]?.meta).supplierInvoiceNumber ?? '';
    let supplierName = receiptBatches.find((batch) => batch.supplier)?.supplier ?? '';
    let billDate = dateKey(utcDateOnly(receiptBatches[0].receivedDate));
    let subtotalFils = 0;
    let taxFils = 0;
    let totalFils = 0;
    let paid = 0;
    if (bill) {
      subtotalFils = toFils(decimalToNumberOrZero(bill.subtotal));
      taxFils = toFils(decimalToNumberOrZero(bill.taxAmount));
      totalFils = toFils(decimalToNumberOrZero(bill.total));
      paid = paidFils(bill.payments);
      supplierName = bill.supplier.name;
      billDate = dateKey(bill.billDate);
    } else {
      try {
        const figures = figuresFromBatches(receiptBatches);
        if (!figures) continue;
        subtotalFils = figures.subtotalFils;
        taxFils = figures.taxFils;
        totalFils = figures.totalFils;
        billDate = dateKey(figures.billDate);
        supplierName = figures.supplierName || supplierName;
      } catch {
        continue;
      }
    }
    const open = totalFils - paid;
    if (totalFils <= 0) continue;
    const invoice = bill?.supplierInvoiceNumber || headerInvoice;
    const label = `${receiptNumber} · ${supplierName || 'Supplier'}`;
    const searchText = `${receiptNumber} ${supplierName} ${invoice}`.toLowerCase();
    if (needle && !searchText.includes(needle)) continue;
    rows.push({
      id: receiptNumber,
      label,
      searchText,
      supplierName: supplierName || 'Supplier',
      invoice,
      billDate,
      subtotalFils,
      taxFils,
      totalFils,
      paidFils: paid,
      openFils: open,
    });
  }
  rows.sort((a, b) => b.billDate.localeCompare(a.billDate) || b.id.localeCompare(a.id));
  return rows;
}

export async function listPaymentAccounts(db: Reader, companyId: string) {
  const accounts = await db.ledgerAccount.findMany({
    where: { companyId, isActive: true },
    include: {
      accountType: { include: { statementGroup: true } },
      _count: { select: { children: true } },
    },
    orderBy: { name: 'asc' },
  });
  const leaves = accounts.filter((account) => account._count.children === 0);
  const blocked = new Set(BLOCKED_CASH_NAMES.map((name) => name.toLowerCase()));
  return {
    cashAccounts: leaves
      .filter((account) => {
        const typeName = account.accountType.name.toLowerCase();
        const accountName = account.name.toLowerCase();
        if (blocked.has(accountName) || typeName === 'accounts receivable' || accountName === 'accounts receivable') return false;
        return typeName === 'bank' || typeName === 'other current asset';
      })
      .map((account) => ({ id: account.id, label: account.name, searchText: account.name })),
    bankAccounts: leaves
      .filter((account) => account.accountType.name === 'Bank')
      .map((account) => ({ id: account.id, label: account.name, searchText: account.name })),
  };
}

export async function listCheques(db: Reader, companyId: string) {
  const rows = await db.supplierCheque.findMany({
    where: { companyId },
    include: {
      bankAccount: { select: { name: true } },
      payment: { include: { bill: { include: { supplier: { select: { name: true } } } } } },
    },
    orderBy: { createdAt: 'desc' },
  });
  return rows.map((row) => ({
    id: row.id,
    paymentId: row.paymentId,
    date: dateKey(row.chequeDate),
    chequeNumber: row.chequeNumber,
    supplierName: row.payment.bill.supplier.name,
    receiptNumber: row.payment.bill.receiptNumber,
    bankName: row.bankAccount.name,
    amountFils: toFils(decimalToNumberOrZero(row.amount)),
    status: row.status,
    clearedOn: row.clearedOn ? dateKey(row.clearedOn) : null,
    bouncedOn: row.bouncedOn ? dateKey(row.bouncedOn) : null,
  }));
}

export async function supplierBalanceReport(db: Reader, companyId: string) {
  const accounts = await db.ledgerAccount.findMany({
    where: { companyId, supplierId: { not: null } },
    include: { supplier: { select: { name: true } } },
    orderBy: { name: 'asc' },
  });
  if (accounts.length === 0) return [];
  const grouped = await db.journalLine.groupBy({
    by: ['accountId'],
    where: {
      companyId,
      accountId: { in: accounts.map((account) => account.id) },
      journalEntry: { status: 'SAVED' },
    },
    _sum: { debit: true, credit: true },
  });
  const nets = new Map(grouped.map((row) => {
    const debit = toFils(decimalToNumberOrZero(row._sum.debit));
    const credit = toFils(decimalToNumberOrZero(row._sum.credit));
    return [row.accountId, debit - credit] as const;
  }));
  return accounts.map((account) => ({
    accountId: account.id,
    supplierName: account.supplier?.name || account.name,
    balanceFils: nets.get(account.id) ?? 0,
  }));
}
