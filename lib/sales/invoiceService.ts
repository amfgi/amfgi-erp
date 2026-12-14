import { randomUUID } from 'crypto';
import { Prisma } from '@prisma/client';

import {
  BatchPaymentError,
  assertDocumentsOpen,
  assertOneParty,
  batchReplay,
  creditCheckJournalIds,
  customerSliceJournal,
  dedupeDocumentIds,
  requireBatchKey,
  sumFils,
} from '@/lib/accounting/batchPayment';
import { AccountingError, insertSavedJournalTx, insertSavedReversalTx } from '@/lib/accounting/service';
import { closeCustomerChequeBatch, insertCustomerCheque, prepareCustomerCheque } from '@/lib/accounting/customerCheques';
import { convertChoiceProblem, receivableLinksForCustomers, resolveReceivableForPosting } from '@/lib/customers/customerReceivable';
import { readVatHundredths } from '@/lib/accounting/companyVat';
import { ensureAccountingDefaults } from '@/lib/accounting/defaults';
import { filsToDecimalString, parseMoney, type PostingSideFacts } from '@/lib/accounting/rules';
import { rememberPaymentAccount, readPaymentAccountMemory } from '@/lib/accounting/paymentAccountMemory';
import { listPaymentAccounts } from '@/lib/accounting/supplierPayables';
import { prisma } from '@/lib/db/prisma';
import { documentDateProblem, EARLIER_OR_TODAY_MESSAGE } from '@/lib/documents/documentDateLimit';
import { dubaiTodayYmd } from '@/lib/hr/payroll/calendar';
import { formatDocumentNumber, queryNumberKey, salesYearCode } from '@/lib/sales/format';
import {
  assertReceiptOnOrAfterInvoice,
  assertVoidAllowed,
  decimalToFils,
  invoiceIssueKey,
  invoiceJournalLines,
  invoiceListLabel,
  invoiceOpenBalance,
  receiptJournalLines,
  invoiceReceiptVoidKey,
  invoiceVoidKey,
  isCustomerLedgerAccount,
  directInvoiceIdentity,
  invoiceListStatuses,
  journalsToReverse,
  lineTotalFils,
  proformaVatFils,
  type InvoiceListScope,
  salesAccountProblem,
  vatAccountProblem,
  type InvoiceListLabel,
  type InvoiceStatusName,
} from '@/lib/sales/invoicePosting';
import { SalesError } from '@/lib/sales/service';

const invoiceInclude = {
  customer: { select: { id: true, name: true } },
  salesQuery: { select: { id: true, poNumber: true } },
  lines: { orderBy: { sortOrder: 'asc' as const } },
  receipts: {
    orderBy: { createdAt: 'asc' as const },
    include: { cheque: { select: { chequeNumber: true, status: true } } },
  },
  journalEntry: { select: { id: true, entryNumber: true } },
  paymentJournal: { select: { id: true, entryNumber: true } },
  voidJournalEntry: { select: { id: true, entryNumber: true } },
} satisfies Prisma.SalesInvoiceInclude;

type InvoiceRow = Prisma.SalesInvoiceGetPayload<{ include: typeof invoiceInclude }>;
type Tx = Prisma.TransactionClient;

export type SalesInvoiceLineView = {
  id: string;
  item: string;
  description: string | null;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
};

export type SalesInvoiceReceiptView = {
  id: string;
  date: string;
  amountFils: number;
  method: 'CASH' | 'CHEQUE';
  voided: boolean;
  cheque: { number: string; status: 'PENDING' | 'CLEARED' | 'VOID' | 'BOUNCED' } | null;
  batchCheque: boolean;
};

export type SalesInvoiceView = {
  id: string;
  invoiceNumber: string;
  proformaNumber: string | null;
  status: InvoiceStatusName;
  listStatus: InvoiceListLabel;
  invoiceDate: string;
  notes: string;
  includeVat: boolean;
  subtotal: number;
  vatAmount: number;
  paidFils: number;
  openFils: number;
  salesQueryId: string | null;
  purchaseOrderNumber: string | null;
  customer: { id: string; name: string };
  receivableAccountId: string | null;
  paymentAccountId: string | null;
  paymentJournalEntryId: string | null;
  journalEntryId: string | null;
  lines: SalesInvoiceLineView[];
  receipts: SalesInvoiceReceiptView[];
};

export type ProformaLineInput = {
  item: string;
  description: string | null;
  quantity: number;
  unitPrice: number;
};

export type ProformaInput = {
  companyId: string;
  userId: string;
  customerId: string;
  invoiceDate: string;
  notes: string;
  includeVat: boolean;
  lines: ProformaLineInput[];
};

function dubaiDate(now = new Date()): Date {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dubai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  const [year, month, day] = parts.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

function dateInput(value: Date): string {
  const year = value.getUTCFullYear();
  const month = String(value.getUTCMonth() + 1).padStart(2, '0');
  const day = String(value.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function assertNotAfterToday(value: string) {
  if (documentDateProblem(value, dubaiTodayYmd(), EARLIER_OR_TODAY_MESSAGE)) {
    throw new SalesError(EARLIER_OR_TODAY_MESSAGE);
  }
}

function parseUtcDate(value: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new SalesError('Enter a valid date.');
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new SalesError('Enter a valid date.');
  }
  return date;
}

function asSalesError(error: unknown): never {
  if (error instanceof SalesError) throw error;
  if (error instanceof BatchPaymentError) throw new SalesError(error.message, error.status);
  if (error instanceof AccountingError) throw new SalesError(error.message, error.status);
  if (error instanceof Error && error.message) throw new SalesError(error.message);
  throw new SalesError('Something went wrong', 500);
}

function moneyNumber(value: { toString(): string } | number): number {
  return Number(value.toString());
}

type SharedCheque = { number: string; status: 'PENDING' | 'CLEARED' | 'VOID' | 'BOUNCED' };

function present(invoice: InvoiceRow, shared: Map<string, SharedCheque> = new Map()): SalesInvoiceView {
  const status = invoice.status as InvoiceStatusName;
  const totalFils = decimalToFils(invoice.subtotal) + decimalToFils(invoice.vatAmount);
  const receiptPaidFils = invoice.receipts
    .filter((receipt) => !receipt.voidedAt)
    .reduce((sum, receipt) => sum + decimalToFils(receipt.amount), 0);
  const legacyPaid = Boolean(invoice.paymentJournalEntryId);
  const balance = invoiceOpenBalance({ totalFils, receiptPaidFils, legacyPaid });
  return {
    id: invoice.id,
    invoiceNumber: invoice.invoiceNumber,
    proformaNumber: invoice.proformaNumber,
    status,
    listStatus: invoiceListLabel({
      status,
      receivableAccountId: invoice.receivableAccountId,
      totalFils,
      receiptPaidFils,
      legacyPaid,
    }),
    paidFils: balance.paidFils,
    openFils: balance.openFils,
    invoiceDate: dateInput(invoice.invoiceDate),
    notes: invoice.notes ?? '',
    includeVat: invoice.includeVat === true,
    subtotal: moneyNumber(invoice.subtotal),
    vatAmount: moneyNumber(invoice.vatAmount),
    salesQueryId: invoice.salesQueryId,
    purchaseOrderNumber: invoice.salesQuery?.poNumber ?? null,
    customer: invoice.customer,
    receivableAccountId: invoice.receivableAccountId,
    paymentAccountId: invoice.paymentAccountId,
    paymentJournalEntryId: invoice.paymentJournalEntryId,
    journalEntryId: invoice.journalEntryId,
    lines: invoice.lines.map((line) => ({
      id: line.id,
      item: line.item,
      description: line.description,
      quantity: moneyNumber(line.quantity),
      unitPrice: moneyNumber(line.unitPrice),
      lineTotal: moneyNumber(line.lineTotal),
    })),
    receipts: invoice.receipts.map((receipt) => {
      const own = receipt.cheque
        ? { number: receipt.cheque.chequeNumber, status: receipt.cheque.status }
        : null;
      const sharedCheque = !own && receipt.batchKey && receipt.method === 'CHEQUE'
        ? shared.get(receipt.batchKey) ?? null
        : null;
      const cheque = own ?? sharedCheque;
      return {
        id: receipt.id,
        date: dateInput(receipt.receiptDate),
        amountFils: decimalToFils(receipt.amount),
        method: receipt.method,
        voided: Boolean(receipt.voidedAt),
        cheque,
        batchCheque: Boolean(receipt.batchKey && receipt.method === 'CHEQUE' && cheque),
      };
    }),
  };
}

function readReceiptAmount(raw: string | null, openFils: number): number {
  if (raw == null) return openFils;
  if (raw.trim() === '') throw new SalesError('Enter an amount greater than zero.');
  const parsed = parseMoney(raw);
  if (!parsed.ok) throw new SalesError(parsed.error);
  if (parsed.fils <= 0) throw new SalesError('Enter an amount greater than zero.');
  if (parsed.fils > openFils) throw new SalesError('The amount is higher than the open balance.');
  return parsed.fils;
}

async function sharedCheques(companyId: string, rows: InvoiceRow[]) {
  const keys = new Set<string>();
  for (const row of rows) {
    for (const receipt of row.receipts) {
      if (receipt.batchKey && receipt.method === 'CHEQUE' && !receipt.cheque) keys.add(receipt.batchKey);
    }
  }
  const shared = new Map<string, SharedCheque>();
  if (keys.size === 0) return shared;
  const owners = await prisma.salesInvoiceReceipt.findMany({
    where: { companyId, batchKey: { in: [...keys] }, cheque: { isNot: null } },
    include: { cheque: { select: { chequeNumber: true, status: true } } },
  });
  for (const owner of owners) {
    if (owner.batchKey && owner.cheque) {
      shared.set(owner.batchKey, { number: owner.cheque.chequeNumber, status: owner.cheque.status });
    }
  }
  return shared;
}

async function presentMany(companyId: string, rows: InvoiceRow[]) {
  const shared = await sharedCheques(companyId, rows);
  return rows.map((row) => present(row, shared));
}

async function invoiceOrThrow(companyId: string, id: string): Promise<SalesInvoiceView> {
  const invoice = await prisma.salesInvoice.findFirst({
    where: { id, companyId },
    include: invoiceInclude,
  });
  if (!invoice) throw new SalesError('Invoice not found.', 404);
  const [view] = await presentMany(companyId, [invoice]);
  return view;
}

async function lockInvoice(tx: Tx, companyId: string, id: string) {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "SalesInvoice" WHERE "id" = ${id} AND "companyId" = ${companyId} FOR UPDATE
  `;
  if (rows.length === 0) throw new SalesError('Invoice not found.', 404);
}

function isBlankLine(line: ProformaLineInput): boolean {
  const item = line.item.trim();
  const description = line.description?.trim() ?? '';
  const quantity = Number(line.quantity);
  const price = Number(line.unitPrice);
  return !item && !description && (!Number.isFinite(quantity) || quantity === 0) && (!Number.isFinite(price) || price === 0);
}

function cleanLines(lines: ProformaLineInput[]) {
  const kept = lines.filter((line) => !isBlankLine(line));
  if (kept.length === 0) throw new SalesError('Add at least one line.');
  return kept.map((line) => {
    const item = line.item.trim();
    if (!item) throw new SalesError('Each line needs an item.');
    if (item.length > 200) throw new SalesError('Item is too long.');
    const description = line.description?.trim() ?? '';
    if (description.length > 2000) throw new SalesError('Description is too long.');
    if (!Number.isFinite(line.quantity) || line.quantity <= 0) {
      throw new SalesError('Each line needs a quantity above zero.');
    }
    const quantity = Math.round(line.quantity * 1000) / 1000;
    if (quantity <= 0) throw new SalesError('Each line needs a quantity above zero.');
    let unitPriceFils: number;
    try {
      unitPriceFils = decimalToFils(line.unitPrice);
    } catch (error) {
      asSalesError(error);
    }
    if (unitPriceFils <= 0) throw new SalesError('Each line needs a unit price above zero.');
    const lineTotal = lineTotalFils(quantity, unitPriceFils);
    if (lineTotal <= 0) throw new SalesError('Each line needs a total above zero.');
    return {
      item,
      description: description || null,
      quantity,
      unitPriceFils,
      lineTotalFils: lineTotal,
    };
  });
}

async function totalsFor(companyId: string, lines: ProformaLineInput[], includeVat: boolean) {
  const cleaned = cleanLines(lines);
  const subtotalFils = cleaned.reduce((sum, line) => sum + line.lineTotalFils, 0);
  if (subtotalFils <= 0) throw new SalesError('The invoice total must be greater than zero.');
  const hundredths = await readVatHundredths(prisma, companyId);
  let vatAmountFils = 0;
  try {
    vatAmountFils = proformaVatFils(subtotalFils, includeVat, hundredths);
  } catch (error) {
    asSalesError(error);
  }
  return { cleaned, subtotalFils, vatFils: vatAmountFils };
}

async function allocateProformaNumber(tx: Tx, companyId: string) {
  const counter = await tx.salesInvoiceCounter.upsert({
    where: { companyId },
    create: { companyId, lastNumber: 0, lastProformaNumber: 1 },
    update: { lastProformaNumber: { increment: 1 } },
  });
  const invoiceNumber = formatDocumentNumber('PI', salesYearCode(), counter.lastProformaNumber);
  return { invoiceNumber, invoiceNumberKey: queryNumberKey(invoiceNumber) };
}

async function allocateInvoiceNumber(tx: Tx, companyId: string) {
  const counter = await tx.salesInvoiceCounter.upsert({
    where: { companyId },
    create: { companyId, lastNumber: 1, lastProformaNumber: 0 },
    update: { lastNumber: { increment: 1 } },
  });
  const invoiceNumber = formatDocumentNumber('INV', salesYearCode(), counter.lastNumber);
  return { invoiceNumber, invoiceNumberKey: queryNumberKey(invoiceNumber) };
}

function lineRows(companyId: string, cleaned: ReturnType<typeof cleanLines>) {
  return cleaned.map((line, index) => ({
    id: randomUUID(),
    companyId,
    item: line.item,
    description: line.description,
    unitPrice: filsToDecimalString(line.unitPriceFils),
    quantity: line.quantity.toFixed(3),
    sourceQuantity: line.quantity.toFixed(3),
    lineTotal: filsToDecimalString(line.lineTotalFils),
    sortOrder: index,
  }));
}

export async function listInvoices(companyId: string, scope: InvoiceListScope): Promise<SalesInvoiceView[]> {
  const rows = await prisma.salesInvoice.findMany({
    where: { companyId, status: { in: invoiceListStatuses(scope) } },
    include: invoiceInclude,
    orderBy: { createdAt: 'desc' },
    take: 200,
  });
  return presentMany(companyId, rows);
}

export function getInvoice(companyId: string, id: string) {
  return invoiceOrThrow(companyId, id);
}

export async function invoiceFormOptions(companyId: string, userId: string) {
  await ensureAccountingDefaults(prisma, companyId);
  const [customers, payments, parent, paymentAccountMemory] = await Promise.all([
    prisma.customer.findMany({
      where: { companyId, isActive: true },
      select: { id: true, name: true, receivableAccountId: true },
      orderBy: { name: 'asc' },
    }),
    listPaymentAccounts(prisma, companyId),
    prisma.ledgerAccount.findFirst({
      where: { companyId, systemKey: 'accounts_receivable' },
      select: { id: true },
    }),
    readPaymentAccountMemory(prisma, userId, companyId),
  ]);
  const children = parent
    ? await prisma.ledgerAccount.findMany({
        where: { companyId, parentId: parent.id, isActive: true },
        select: { id: true, name: true, customerId: true, _count: { select: { children: true } } },
        orderBy: { name: 'asc' },
      })
    : [];
  const links = await receivableLinksForCustomers(prisma, companyId, customers);
  return {
    customers: customers.map((customer) => {
      const link = links.get(customer.id);
      return {
        id: customer.id,
        label: customer.name,
        receivableAccountId: link?.accountId ?? null,
        receivableAccountName: link?.accountName ?? null,
        receivableInactive: link?.inactive ?? false,
      };
    }),
    cashAccounts: payments.cashAccounts.map((account) => ({ id: account.id, label: account.label })),
    bankAccounts: payments.bankAccounts.map((account) => ({ id: account.id, label: account.label })),
    paymentAccountMemory,
    receivableLedgers: children
      .filter((row) => isCustomerLedgerAccount({
        accountId: row.id,
        controlAccountId: parent?.id ?? '',
        parentId: parent?.id ?? null,
        childCount: row._count.children,
      }))
      .map((row) => ({ id: row.id, label: row.name, customerId: row.customerId })),
  };
}

export async function createProforma(input: ProformaInput) {
  const notes = input.notes.trim();
  if (notes.length > 4000) throw new SalesError('Notes are too long.');
  if (!input.customerId.trim()) throw new SalesError('Choose a customer.');
  const invoiceDate = parseUtcDate(input.invoiceDate);
  assertNotAfterToday(input.invoiceDate);
  const { cleaned, subtotalFils, vatFils } = await totalsFor(input.companyId, input.lines, input.includeVat);
  const customer = await prisma.customer.findFirst({
    where: { id: input.customerId, companyId: input.companyId },
    select: { id: true },
  });
  if (!customer) throw new SalesError('Choose a customer.', 404);

  const id = randomUUID();
  try {
    await prisma.$transaction(async (tx) => {
      const number = await allocateProformaNumber(tx, input.companyId);
      await tx.salesInvoice.create({
        data: {
          id,
          companyId: input.companyId,
          customerId: customer.id,
          invoiceNumber: number.invoiceNumber,
          invoiceNumberKey: number.invoiceNumberKey,
          status: 'DRAFT',
          invoiceDate,
          includeVat: input.includeVat,
          notes: notes || null,
          subtotal: filsToDecimalString(subtotalFils),
          vatAmount: filsToDecimalString(vatFils),
          originalSubtotal: filsToDecimalString(subtotalFils),
          originalVatAmount: filsToDecimalString(vatFils),
          createdById: input.userId,
          lines: { create: lineRows(input.companyId, cleaned) },
        },
      });
    });
  } catch (error) {
    asSalesError(error);
  }
  return invoiceOrThrow(input.companyId, id);
}

export async function updateProforma(input: ProformaInput & { id: string }) {
  const notes = input.notes.trim();
  if (notes.length > 4000) throw new SalesError('Notes are too long.');
  if (!input.customerId.trim()) throw new SalesError('Choose a customer.');
  const invoiceDate = parseUtcDate(input.invoiceDate);
  assertNotAfterToday(input.invoiceDate);
  const { cleaned, subtotalFils, vatFils } = await totalsFor(input.companyId, input.lines, input.includeVat);
  const customer = await prisma.customer.findFirst({
    where: { id: input.customerId, companyId: input.companyId },
    select: { id: true },
  });
  if (!customer) throw new SalesError('Choose a customer.', 404);

  try {
    await prisma.$transaction(async (tx) => {
      await lockInvoice(tx, input.companyId, input.id);
      const invoice = await tx.salesInvoice.findFirst({
        where: { id: input.id, companyId: input.companyId },
        select: { id: true, status: true, salesQueryId: true, journalEntryId: true },
      });
      if (!invoice) throw new SalesError('Invoice not found.', 404);
      if (invoice.salesQueryId) throw new SalesError('This invoice is tied to a purchase order and cannot be changed.');
      if (invoice.status !== 'DRAFT' || invoice.journalEntryId) {
        throw new SalesError('An invoice cannot be changed.');
      }
      await tx.salesInvoiceLine.deleteMany({ where: { invoiceId: invoice.id, companyId: input.companyId } });
      await tx.salesInvoiceLine.createMany({
        data: lineRows(input.companyId, cleaned).map((line) => ({ ...line, invoiceId: invoice.id })),
      });
      await tx.salesInvoice.update({
        where: { id: invoice.id },
        data: {
          customerId: customer.id,
          invoiceDate,
          includeVat: input.includeVat,
          notes: notes || null,
          subtotal: filsToDecimalString(subtotalFils),
          vatAmount: filsToDecimalString(vatFils),
          originalSubtotal: filsToDecimalString(subtotalFils),
          originalVatAmount: filsToDecimalString(vatFils),
        },
      });
    });
  } catch (error) {
    asSalesError(error);
  }
  return invoiceOrThrow(input.companyId, input.id);
}

export async function deleteProforma(companyId: string, id: string) {
  try {
    const documentCount = await prisma.paymentDocument.count({
      where: { companyId, kind: 'INVOICE', targetKey: id },
    });
    if (documentCount > 0) {
      const invoice = await prisma.salesInvoice.findFirst({
        where: { id, companyId },
        select: { id: true, status: true, salesQueryId: true, journalEntryId: true },
      });
      if (!invoice) throw new SalesError('Invoice not found.', 404);
      if (invoice.salesQueryId || invoice.journalEntryId || invoice.status !== 'DRAFT') {
        throw new SalesError('Only a proforma with no purchase order can be deleted.');
      }
      const { purgePaymentDocuments } = await import('@/lib/accounting/paymentDocuments');
      await purgePaymentDocuments(companyId, 'INVOICE', id);
    }
    await prisma.$transaction(async (tx) => {
      await lockInvoice(tx, companyId, id);
      const invoice = await tx.salesInvoice.findFirst({
        where: { id, companyId },
        select: { id: true, status: true, salesQueryId: true, journalEntryId: true },
      });
      if (!invoice) throw new SalesError('Invoice not found.', 404);
      if (invoice.salesQueryId || invoice.journalEntryId || invoice.status !== 'DRAFT') {
        throw new SalesError('Only a proforma with no purchase order can be deleted.');
      }
      await tx.salesInvoice.delete({ where: { id: invoice.id } });
    });
  } catch (error) {
    asSalesError(error);
  }
}

function postingFacts(row: {
  isActive: boolean;
  parentId: string | null;
  accountType: { increaseSide: PostingSideFacts['increaseSide']; statementGroup: { reportsOn: PostingSideFacts['reportsOn']; normalSide: PostingSideFacts['normalSide'] } };
} | null): PostingSideFacts | null {
  if (!row) return null;
  return {
    isActive: row.isActive,
    isRoot: row.parentId == null,
    increaseSide: row.accountType.increaseSide,
    reportsOn: row.accountType.statementGroup.reportsOn,
    normalSide: row.accountType.statementGroup.normalSide,
  };
}

async function accountForPosting(tx: Tx, companyId: string, systemKey: 'sales' | 'vat') {
  return tx.ledgerAccount.findFirst({
    where: { companyId, systemKey },
    include: { accountType: { include: { statementGroup: true } } },
  });
}

async function chosenReceivable(tx: Tx, companyId: string, customerId: string, receivableAccountId: string) {
  const resolved = await resolveReceivableForPosting(tx, companyId, customerId);
  const problem = convertChoiceProblem(receivableAccountId, resolved);
  if (problem) throw new SalesError(problem);
  return resolved;
}

async function requireSalesAccount(tx: Tx, companyId: string) {
  const row = await accountForPosting(tx, companyId, 'sales');
  const problem = salesAccountProblem(postingFacts(row));
  if (problem || !row) throw new SalesError(problem ?? 'The Sales of Product Income account is missing on the chart. Add it before converting this invoice.');
  return row.id;
}

async function requireVatAccount(tx: Tx, companyId: string, vatFils: number) {
  if (vatFils <= 0) return null;
  const row = await accountForPosting(tx, companyId, 'vat');
  const problem = vatAccountProblem(true, postingFacts(row));
  if (problem || !row) throw new SalesError(problem ?? 'The VAT account is missing on the chart. Add it before converting this invoice.');
  return row.id;
}

async function assertCashAccount(tx: Tx, companyId: string, paymentAccountId: string) {
  const id = paymentAccountId.trim();
  if (!id) throw new SalesError('Choose petty cash or a bank account.');
  const accounts = await listPaymentAccounts(tx, companyId);
  if (!accounts.cashAccounts.some((account) => account.id === id)) {
    throw new SalesError('Choose petty cash or a bank account.');
  }
  return id;
}

async function assertReceivableNotInCredit(tx: Tx, companyId: string, accountId: string, journalIds: string[]) {
  const ids = journalIds.filter(Boolean);
  if (ids.length === 0) return;
  const lines = await tx.journalLine.findMany({
    where: {
      companyId,
      accountId,
      journalEntryId: { in: ids },
      journalEntry: { status: 'SAVED' },
    },
    select: { debit: true, credit: true },
  });
  const net = lines.reduce((sum, line) => sum + decimalToFils(line.debit) - decimalToFils(line.credit), 0);
  if (net < 0) throw new SalesError('The customer ledger would be left in credit.');
}

type IssueBooksInput = {
  companyId: string;
  userId: string;
  invoiceId: string;
  customerId: string;
  customerName: string;
  subtotalFils: number;
  vatFils: number;
  timing: 'later' | 'now';
  entryDate: Date;
  receivableAccountId: string;
  paymentAccountId: string | null;
  method: 'CASH' | 'CHEQUE';
  bankAccountId: string | null;
  chequeNumber: string | null;
  chequeDate: string | null;
  amount: string | null;
};

async function postInvoiceBooks(tx: Tx, input: IssueBooksInput) {
  if (input.subtotalFils <= 0) throw new SalesError('The invoice total must be greater than zero.');
  await ensureAccountingDefaults(tx, input.companyId);
  const salesAccountId = await requireSalesAccount(tx, input.companyId);
  const vatAccountId = await requireVatAccount(tx, input.companyId, input.vatFils);
  const receivableAccountId = await chosenReceivable(
    tx,
    input.companyId,
    input.customerId,
    input.receivableAccountId,
  );
  const paymentAccountId = input.timing === 'now' && input.method !== 'CHEQUE'
    ? await assertCashAccount(tx, input.companyId, input.paymentAccountId ?? '')
    : null;
  const cheque = input.timing === 'now' && input.method === 'CHEQUE'
    ? await prepareCustomerCheque(tx, {
      companyId: input.companyId,
      invoiceId: input.invoiceId,
      bankAccountId: input.bankAccountId,
      chequeNumber: input.chequeNumber,
      chequeDate: input.chequeDate,
    })
    : null;
  const receiptAccountId = cheque?.clearingAccountId ?? paymentAccountId;
  const totalFils = input.subtotalFils + input.vatFils;
  const receiptFils = input.timing === 'now' ? readReceiptAmount(input.amount, totalFils) : null;
  const number = await allocateInvoiceNumber(tx, input.companyId);
  const memo = `Invoice ${number.invoiceNumber}`;
  const journalEntryId = await insertSavedJournalTx(tx, {
    companyId: input.companyId,
    userId: input.userId,
    entryDate: input.entryDate,
    idempotencyKey: invoiceIssueKey(input.invoiceId),
    lines: invoiceJournalLines({
      subtotalFils: input.subtotalFils,
      vatFils: input.vatFils,
      receivableAccountId,
      salesAccountId,
      vatAccountId,
      memo,
      partyName: input.customerName,
    }),
  });
  const receiptId = receiptFils == null ? null : randomUUID();
  const receiptDate = cheque ? dubaiDate() : input.entryDate;
  const receiptJournalEntryId = receiptAccountId && receiptFils != null && receiptId
    ? await insertSavedJournalTx(tx, {
      companyId: input.companyId,
      userId: input.userId,
      entryDate: receiptDate,
      idempotencyKey: `sales-invoice-receipt:${receiptId}`,
      lines: receiptJournalLines({
        totalFils: receiptFils,
        paymentAccountId: receiptAccountId,
        receivableAccountId,
        memo,
        partyName: input.customerName,
      }),
    })
    : null;
  await assertReceivableNotInCredit(tx, input.companyId, receivableAccountId, [
    journalEntryId,
    receiptJournalEntryId ?? '',
  ]);
  return {
    number,
    receivableAccountId,
    journalEntryId,
    cheque,
    receipt: receiptId && receiptJournalEntryId && receiptFils != null
      ? {
        id: receiptId,
        journalEntryId: receiptJournalEntryId,
        amountFils: receiptFils,
        receiptDate,
        method: cheque ? 'CHEQUE' as const : 'CASH' as const,
        cashAccountId: cheque ? null : receiptAccountId,
      }
      : null,
  };
}

function readTiming(timing: string): 'later' | 'now' {
  if (timing !== 'later' && timing !== 'now') throw new SalesError('Choose Pay later or Paid now.');
  return timing;
}

async function savePostedReceipt(
  tx: Tx,
  input: {
    companyId: string;
    userId: string;
    invoiceId: string;
    receipt: NonNullable<Awaited<ReturnType<typeof postInvoiceBooks>>['receipt']>;
    cheque: Awaited<ReturnType<typeof postInvoiceBooks>>['cheque'];
  },
) {
  await tx.salesInvoiceReceipt.create({
    data: {
      id: input.receipt.id,
      companyId: input.companyId,
      invoiceId: input.invoiceId,
      journalEntryId: input.receipt.journalEntryId,
      receiptDate: input.receipt.receiptDate,
      amount: filsToDecimalString(input.receipt.amountFils),
      method: input.receipt.method,
      cashAccountId: input.receipt.cashAccountId,
    },
  });
  if (input.cheque) {
    await insertCustomerCheque(tx, {
      ...input.cheque,
      companyId: input.companyId,
      invoiceId: input.invoiceId,
      amountFils: input.receipt.amountFils,
      receiptId: input.receipt.id,
    });
  }
  await rememberPaymentAccount(tx, {
    userId: input.userId,
    companyId: input.companyId,
    method: input.receipt.method,
    accountId: input.cheque?.bankAccountId ?? input.receipt.cashAccountId ?? '',
  });
}

export async function convertProforma(input: {
  companyId: string;
  id: string;
  userId: string;
  timing: 'later' | 'now';
  date: string;
  receivableAccountId: string;
  paymentAccountId: string | null;
  method?: 'CASH' | 'CHEQUE' | null;
  bankAccountId?: string | null;
  chequeNumber?: string | null;
  chequeDate?: string | null;
  amount?: string | null;
}) {
  const timing = readTiming(input.timing);
  const entryDate = parseUtcDate(input.date);
  assertNotAfterToday(input.date);
  try {
    await ensureAccountingDefaults(prisma, input.companyId);
    await prisma.$transaction(async (tx) => {
      await lockInvoice(tx, input.companyId, input.id);
      const invoice = await tx.salesInvoice.findFirst({
        where: { id: input.id, companyId: input.companyId },
        include: { customer: { select: { name: true } } },
      });
      if (!invoice) throw new SalesError('Invoice not found.', 404);
      if (invoice.status === 'ISSUED') return;
      if (invoice.status === 'VOID') throw new SalesError('This invoice is void.');
      if (invoice.salesQueryId) {
        throw new SalesError('This invoice is tied to a purchase order and cannot be converted.');
      }
      const posted = await postInvoiceBooks(tx, {
        companyId: input.companyId,
        userId: input.userId,
        invoiceId: invoice.id,
        customerId: invoice.customerId,
        customerName: invoice.customer.name,
        subtotalFils: decimalToFils(invoice.subtotal),
        vatFils: decimalToFils(invoice.vatAmount),
        timing,
        entryDate,
        receivableAccountId: input.receivableAccountId,
        paymentAccountId: input.method === 'CHEQUE' ? null : input.paymentAccountId,
        method: input.method === 'CHEQUE' ? 'CHEQUE' : 'CASH',
        bankAccountId: input.method === 'CHEQUE' ? input.bankAccountId ?? null : null,
        chequeNumber: input.method === 'CHEQUE' ? input.chequeNumber ?? null : null,
        chequeDate: input.method === 'CHEQUE' ? input.chequeDate ?? null : null,
        amount: input.amount ?? null,
      });
      await tx.salesInvoice.update({
        where: { id: invoice.id },
        data: {
          status: 'ISSUED',
          invoiceNumber: posted.number.invoiceNumber,
          invoiceNumberKey: posted.number.invoiceNumberKey,
          proformaNumber: invoice.proformaNumber ?? invoice.invoiceNumber,
          invoiceDate: entryDate,
          receivableAccountId: posted.receivableAccountId,
          journalEntryId: posted.journalEntryId,
          issuedAt: new Date(),
        },
      });
      if (posted.receipt) {
        await savePostedReceipt(tx, {
          companyId: input.companyId,
          userId: input.userId,
          invoiceId: invoice.id,
          receipt: posted.receipt,
          cheque: posted.cheque,
        });
      }
    });
  } catch (error) {
    asSalesError(error);
  }
  return invoiceOrThrow(input.companyId, input.id);
}

export async function issueInvoice(input: ProformaInput & {
  timing: 'later' | 'now';
  date: string;
  receivableAccountId: string;
  paymentAccountId: string | null;
  method?: 'CASH' | 'CHEQUE' | null;
  bankAccountId?: string | null;
  chequeNumber?: string | null;
  chequeDate?: string | null;
  amount?: string | null;
}) {
  const timing = readTiming(input.timing);
  const notes = input.notes.trim();
  if (notes.length > 4000) throw new SalesError('Notes are too long.');
  if (!input.customerId.trim()) throw new SalesError('Choose a customer.');
  const entryDate = parseUtcDate(input.date);
  assertNotAfterToday(input.date);
  const { cleaned, subtotalFils, vatFils } = await totalsFor(input.companyId, input.lines, input.includeVat);
  const customer = await prisma.customer.findFirst({
    where: { id: input.customerId, companyId: input.companyId },
    select: { id: true, name: true },
  });
  if (!customer) throw new SalesError('Choose a customer.', 404);

  const id = randomUUID();
  try {
    await ensureAccountingDefaults(prisma, input.companyId);
    await prisma.$transaction(async (tx) => {
      const issued = directInvoiceIdentity();
      const posted = await postInvoiceBooks(tx, {
        companyId: input.companyId,
        userId: input.userId,
        invoiceId: id,
        customerId: customer.id,
        customerName: customer.name,
        subtotalFils,
        vatFils,
        timing,
        entryDate,
        receivableAccountId: input.receivableAccountId,
        paymentAccountId: input.method === 'CHEQUE' ? null : input.paymentAccountId,
        method: input.method === 'CHEQUE' ? 'CHEQUE' : 'CASH',
        bankAccountId: input.method === 'CHEQUE' ? input.bankAccountId ?? null : null,
        chequeNumber: input.method === 'CHEQUE' ? input.chequeNumber ?? null : null,
        chequeDate: input.method === 'CHEQUE' ? input.chequeDate ?? null : null,
        amount: input.amount ?? null,
      });
      await tx.salesInvoice.create({
        data: {
          id,
          companyId: input.companyId,
          customerId: customer.id,
          invoiceNumber: posted.number.invoiceNumber,
          invoiceNumberKey: posted.number.invoiceNumberKey,
          proformaNumber: issued.proformaNumber,
          status: issued.status,
          invoiceDate: entryDate,
          includeVat: input.includeVat,
          notes: notes || null,
          subtotal: filsToDecimalString(subtotalFils),
          vatAmount: filsToDecimalString(vatFils),
          originalSubtotal: filsToDecimalString(subtotalFils),
          originalVatAmount: filsToDecimalString(vatFils),
          receivableAccountId: posted.receivableAccountId,
          journalEntryId: posted.journalEntryId,
          createdById: input.userId,
          issuedAt: new Date(),
          lines: { create: lineRows(input.companyId, cleaned) },
        },
      });
      if (posted.receipt) {
        await savePostedReceipt(tx, {
          companyId: input.companyId,
          userId: input.userId,
          invoiceId: id,
          receipt: posted.receipt,
          cheque: posted.cheque,
        });
      }
    });
  } catch (error) {
    asSalesError(error);
  }
  return invoiceOrThrow(input.companyId, id);
}

export async function receiveInvoicePayment(input: {
  companyId: string;
  id: string;
  userId: string;
  date: string;
  paymentAccountId: string;
  method?: 'CASH' | 'CHEQUE' | null;
  bankAccountId?: string | null;
  chequeNumber?: string | null;
  chequeDate?: string | null;
  amount?: string | null;
}) {
  const method = input.method === 'CHEQUE' ? 'CHEQUE' : 'CASH';
  const entryDate = method === 'CHEQUE' ? dubaiDate() : parseUtcDate(input.date);
  const dateKey = dateInput(entryDate);
  if (method === 'CASH') assertNotAfterToday(input.date);
  try {
    await prisma.$transaction(async (tx) => {
      await lockInvoice(tx, input.companyId, input.id);
      const invoice = await tx.salesInvoice.findFirst({
        where: { id: input.id, companyId: input.companyId },
        include: { customer: { select: { name: true } }, receipts: { where: { voidedAt: null }, select: { amount: true } } },
      });
      if (!invoice) throw new SalesError('Invoice not found.', 404);
      if (invoice.status === 'VOID') throw new SalesError('A void invoice cannot take a receipt.');
      if (invoice.paymentJournalEntryId) return;
      if (invoice.status !== 'ISSUED' || !invoice.receivableAccountId || !invoice.journalEntryId) {
        throw new SalesError('Receive payment after the invoice is posted.');
      }
      try {
        assertReceiptOnOrAfterInvoice(dateInput(invoice.invoiceDate), dateKey);
      } catch (error) {
        asSalesError(error);
      }
      const totalFils = decimalToFils(invoice.subtotal) + decimalToFils(invoice.vatAmount);
      const paidFils = invoice.receipts.reduce((sum, receipt) => sum + decimalToFils(receipt.amount), 0);
      const openFils = Math.max(0, totalFils - paidFils);
      const amountFils = readReceiptAmount(input.amount ?? null, openFils);
      const cheque = method === 'CHEQUE'
        ? await prepareCustomerCheque(tx, {
          companyId: input.companyId,
          invoiceId: invoice.id,
          bankAccountId: input.bankAccountId,
          chequeNumber: input.chequeNumber,
          chequeDate: input.chequeDate,
        })
        : null;
      const paymentAccountId = cheque
        ? cheque.clearingAccountId
        : await assertCashAccount(tx, input.companyId, input.paymentAccountId);
      const receiptId = randomUUID();
      const receiptJournalEntryId = await insertSavedJournalTx(tx, {
        companyId: input.companyId,
        userId: input.userId,
        entryDate,
        idempotencyKey: `sales-invoice-receipt:${receiptId}`,
        lines: receiptJournalLines({
          totalFils: amountFils,
          paymentAccountId,
          receivableAccountId: invoice.receivableAccountId,
          memo: `Invoice ${invoice.invoiceNumber}`,
          partyName: invoice.customer.name,
        }),
      });
      await savePostedReceipt(tx, {
        companyId: input.companyId,
        userId: input.userId,
        invoiceId: invoice.id,
        cheque,
        receipt: {
          id: receiptId,
          journalEntryId: receiptJournalEntryId,
          amountFils,
          receiptDate: entryDate,
          method,
          cashAccountId: cheque ? null : paymentAccountId,
        },
      });
      await assertReceivableNotInCredit(tx, input.companyId, invoice.receivableAccountId, [
        invoice.journalEntryId,
        receiptJournalEntryId,
      ]);
    });
  } catch (error) {
    asSalesError(error);
  }
  return invoiceOrThrow(input.companyId, input.id);
}

export async function receiveInvoiceBatch(input: {
  companyId: string;
  userId: string;
  invoiceIds: string[];
  batchKey: string;
  date: string;
  paymentAccountId: string;
  method?: 'CASH' | 'CHEQUE' | null;
  bankAccountId?: string | null;
  chequeNumber?: string | null;
  chequeDate?: string | null;
}) {
  try {
    const batchKey = requireBatchKey(input.batchKey);
    const invoiceIds = dedupeDocumentIds(input.invoiceIds);
    const method = input.method === 'CHEQUE' ? 'CHEQUE' : 'CASH';
    const entryDate = method === 'CHEQUE' ? dubaiDate() : parseUtcDate(input.date);
    const dateKey = dateInput(entryDate);
    if (method === 'CASH') assertNotAfterToday(input.date);
    await prisma.$transaction(async (tx) => {
      for (const id of invoiceIds) await lockInvoice(tx, input.companyId, id);
      const stored = await tx.salesInvoiceReceipt.findMany({
        where: { companyId: input.companyId, batchKey },
        select: { invoiceId: true },
      });
      if (batchReplay(stored.length > 0 ? stored.map((row) => row.invoiceId) : null, invoiceIds) === 'replay') return;
      const invoices = await tx.salesInvoice.findMany({
        where: { id: { in: invoiceIds }, companyId: input.companyId },
        include: {
          customer: { select: { id: true, name: true } },
          receipts: { where: { voidedAt: null }, select: { amount: true } },
        },
      });
      if (invoices.length !== invoiceIds.length) throw new SalesError('Invoice not found.', 404);
      assertOneParty(invoices.map((invoice) => invoice.customer.id), 'customer');
      const opens: Array<{ invoice: (typeof invoices)[number]; openFils: number }> = [];
      for (const invoice of invoices) {
        if (invoice.paymentJournalEntryId) throw new SalesError('This invoice was already paid and cannot be included.');
        if (invoice.status === 'VOID') throw new SalesError('A void invoice cannot take a receipt.');
        if (invoice.status !== 'ISSUED' || !invoice.receivableAccountId || !invoice.journalEntryId) {
          throw new SalesError('Receive payment after the invoice is posted.');
        }
        try {
          assertReceiptOnOrAfterInvoice(dateInput(invoice.invoiceDate), dateKey);
        } catch (error) {
          asSalesError(error);
        }
        const totalFils = decimalToFils(invoice.subtotal) + decimalToFils(invoice.vatAmount);
        const paidFils = invoice.receipts.reduce((sum, receipt) => sum + decimalToFils(receipt.amount), 0);
        const openFils = Math.max(0, totalFils - paidFils);
        if (openFils <= 0) throw new SalesError('One of these documents is no longer open.');
        opens.push({ invoice, openFils });
      }
      assertDocumentsOpen(opens.map((row) => row.openFils));
      opens.sort((a, b) => a.invoice.id.localeCompare(b.invoice.id));
      const cheque = method === 'CHEQUE'
        ? await prepareCustomerCheque(tx, {
          companyId: input.companyId,
          invoiceId: opens[0].invoice.id,
          bankAccountId: input.bankAccountId,
          chequeNumber: input.chequeNumber,
          chequeDate: input.chequeDate,
        })
        : null;
      const paymentAccountId = cheque
        ? cheque.clearingAccountId
        : await assertCashAccount(tx, input.companyId, input.paymentAccountId);
      const posted: Array<{ id: string; journalEntryId: string; amountFils: number }> = [];
      for (const { invoice, openFils } of opens) {
        const receiptId = randomUUID();
        const journalEntryId = await insertSavedJournalTx(tx, {
          companyId: input.companyId,
          userId: input.userId,
          entryDate,
          idempotencyKey: `sales-invoice-receipt:${receiptId}`,
          lines: customerSliceJournal({
            openFils,
            paymentAccountId,
            receivableAccountId: invoice.receivableAccountId!,
            memo: `Invoice ${invoice.invoiceNumber}`,
            partyName: invoice.customer.name,
          }),
        });
        await tx.salesInvoiceReceipt.create({
          data: {
            id: receiptId,
            companyId: input.companyId,
            invoiceId: invoice.id,
            journalEntryId,
            receiptDate: entryDate,
            amount: filsToDecimalString(openFils),
            method,
            cashAccountId: cheque ? null : paymentAccountId,
            batchKey,
          },
        });
        await assertReceivableNotInCredit(
          tx,
          input.companyId,
          invoice.receivableAccountId!,
          creditCheckJournalIds(invoice.journalEntryId!, journalEntryId),
        );
        posted.push({ id: receiptId, journalEntryId, amountFils: openFils });
      }
      if (cheque && posted[0]) {
        await insertCustomerCheque(tx, {
          ...cheque,
          companyId: input.companyId,
          invoiceId: opens[0].invoice.id,
          amountFils: sumFils(posted.map((row) => row.amountFils)),
          receiptId: posted[0].id,
        });
      }
      await rememberPaymentAccount(tx, {
        userId: input.userId,
        companyId: input.companyId,
        method,
        accountId: cheque?.bankAccountId ?? paymentAccountId,
      });
    });
  } catch (error) {
    asSalesError(error);
  }
}

async function reverseSaved(tx: Tx, input: {
  companyId: string;
  userId: string;
  sourceId: string;
  idempotencyKey: string;
  entryDate: Date;
}) {
  const existing = await tx.journalEntry.findFirst({
    where: { companyId: input.companyId, idempotencyKey: input.idempotencyKey },
    select: { id: true },
  });
  if (existing) return existing.id;
  const source = await tx.journalEntry.findFirst({
    where: { id: input.sourceId, companyId: input.companyId },
    select: { id: true, reversedById: true },
  });
  if (!source) throw new SalesError('This invoice has no journal to reverse.', 404);
  if (source.reversedById) return source.reversedById;
  return insertSavedReversalTx(tx, input);
}

async function lockInvoiceCheques(tx: Tx, companyId: string, invoiceId: string) {
  await tx.$queryRaw`
    SELECT id FROM "CustomerCheque"
    WHERE "invoiceId" = ${invoiceId} AND "companyId" = ${companyId}
    ORDER BY id
    FOR UPDATE
  `;
  return tx.customerCheque.findMany({
    where: { companyId, invoiceId },
    select: { id: true, status: true },
  });
}

function clearedChequeError(cheques: Array<{ status: string }>) {
  if (cheques.some((cheque) => cheque.status === 'CLEARED')) {
    throw new SalesError('A cleared cheque cannot be voided here.');
  }
}

export async function voidInvoiceReceipt(input: { companyId: string; id: string; receiptId: string; userId: string }) {
  const entryDate = dubaiDate();
  const peek = await prisma.salesInvoiceReceipt.findFirst({
    where: { id: input.receiptId, companyId: input.companyId, invoiceId: input.id },
    select: { voidedAt: true, method: true, batchKey: true },
  });
  if (!peek) throw new SalesError('Receipt not found.', 404);
  if (peek.method === 'CHEQUE' && peek.batchKey) {
    try {
      const handled = await prisma.$transaction((tx) => closeCustomerChequeBatch(tx, {
        companyId: input.companyId,
        userId: input.userId,
        batchKey: peek.batchKey!,
        entryDate,
        mode: 'VOID',
      }));
      if (handled || peek.voidedAt) return invoiceOrThrow(input.companyId, input.id);
    } catch (error) {
      asSalesError(error);
    }
  } else if (peek.voidedAt) {
    return invoiceOrThrow(input.companyId, input.id);
  }
  try {
    await prisma.$transaction(async (tx) => {
      await lockInvoice(tx, input.companyId, input.id);
      const receipt = await tx.salesInvoiceReceipt.findFirst({
        where: { id: input.receiptId, companyId: input.companyId, invoiceId: input.id },
        include: { cheque: true },
      });
      if (!receipt) throw new SalesError('Receipt not found.', 404);
      if (receipt.voidedAt) return;
      let chequeStatus = receipt.cheque?.status ?? null;
      if (receipt.cheque) {
        await tx.$queryRaw`
          SELECT id FROM "CustomerCheque" WHERE id = ${receipt.cheque.id} AND "companyId" = ${input.companyId} FOR UPDATE
        `;
        const cheque = await tx.customerCheque.findFirst({
          where: { id: receipt.cheque.id, companyId: input.companyId },
          select: { status: true },
        });
        chequeStatus = cheque?.status ?? null;
        if (chequeStatus === 'CLEARED') throw new SalesError('A cleared cheque cannot be voided here.');
      }
      const reversalId = await reverseSaved(tx, {
        companyId: input.companyId,
        userId: input.userId,
        sourceId: receipt.journalEntryId,
        idempotencyKey: `sales-invoice-receipt-void:${receipt.id}`,
        entryDate,
      });
      await tx.salesInvoiceReceipt.update({
        where: { id: receipt.id },
        data: { voidedAt: new Date(), voidJournalEntryId: reversalId },
      });
      if (receipt.cheque && chequeStatus === 'PENDING') {
        await tx.customerCheque.update({
          where: { id: receipt.cheque.id },
          data: { status: 'VOID' },
        });
      }
    });
  } catch (error) {
    asSalesError(error);
  }
  return invoiceOrThrow(input.companyId, input.id);
}

export async function voidInvoice(input: { companyId: string; id: string; userId: string }) {
  const entryDate = dubaiDate();
  try {
    await prisma.$transaction(async (tx) => {
      const batchReceipts = await tx.salesInvoiceReceipt.findMany({
        where: { companyId: input.companyId, invoiceId: input.id, method: 'CHEQUE', batchKey: { not: null } },
        select: { batchKey: true },
      });
      const batchKeys = [...new Set(batchReceipts.flatMap((receipt) => (receipt.batchKey ? [receipt.batchKey] : [])))];
      for (const batchKey of batchKeys) {
        await closeCustomerChequeBatch(tx, {
          companyId: input.companyId,
          userId: input.userId,
          batchKey,
          entryDate,
          mode: 'VOID',
        });
      }
      await lockInvoice(tx, input.companyId, input.id);
      const invoice = await tx.salesInvoice.findFirst({
        where: { id: input.id, companyId: input.companyId },
        select: {
          id: true,
          status: true,
          journalEntryId: true,
          paymentJournalEntryId: true,
          receivableAccountId: true,
          voidJournalEntryId: true,
        },
      });
      if (!invoice) throw new SalesError('Invoice not found.', 404);
      if (invoice.status === 'VOID') return;
      try {
        assertVoidAllowed(invoice.status as InvoiceStatusName);
      } catch (error) {
        asSalesError(error);
      }
      if (!invoice.journalEntryId) throw new SalesError('This invoice has no journal to reverse.');
      const cheques = await lockInvoiceCheques(tx, input.companyId, invoice.id);
      clearedChequeError(cheques);
      const receipts = await tx.salesInvoiceReceipt.findMany({
        where: { companyId: input.companyId, invoiceId: invoice.id },
      });
      const reversed: string[] = [];
      const live = receipts.filter((receipt) => !receipt.voidedAt);
      if (receipts.length > 0) {
        for (const receipt of live) {
          reversed.push(await reverseSaved(tx, {
            companyId: input.companyId,
            userId: input.userId,
            sourceId: receipt.journalEntryId,
            idempotencyKey: `sales-invoice-receipt-void:${receipt.id}`,
            entryDate,
          }));
          await tx.salesInvoiceReceipt.update({
            where: { id: receipt.id },
            data: { voidedAt: new Date(), voidJournalEntryId: reversed[reversed.length - 1] },
          });
        }
      } else {
        const pending = cheques.find((cheque) => cheque.status === 'PENDING');
        for (const step of journalsToReverse(Boolean(invoice.paymentJournalEntryId))) {
          const sourceId = step === 'receipt' ? invoice.paymentJournalEntryId : invoice.journalEntryId;
          if (!sourceId) continue;
          reversed.push(await reverseSaved(tx, {
            companyId: input.companyId,
            userId: input.userId,
            sourceId,
            idempotencyKey: step === 'receipt'
              ? (pending ? `sales-invoice-receipt-void:${pending.id}` : invoiceReceiptVoidKey(invoice.id))
              : invoiceVoidKey(invoice.id),
            entryDate,
          }));
        }
      }
      const pendingIds = cheques.filter((cheque) => cheque.status === 'PENDING').map((cheque) => cheque.id);
      if (pendingIds.length > 0) {
        await tx.customerCheque.updateMany({
          where: { id: { in: pendingIds }, companyId: input.companyId },
          data: { status: 'VOID' },
        });
      }
      const invoiceReversal = receipts.length > 0
        ? await reverseSaved(tx, {
          companyId: input.companyId,
          userId: input.userId,
          sourceId: invoice.journalEntryId,
          idempotencyKey: invoiceVoidKey(invoice.id),
          entryDate,
        })
        : reversed[reversed.length - 1];
      if (!invoiceReversal) throw new SalesError('This invoice has no journal to reverse.');
      if (receipts.length > 0) reversed.push(invoiceReversal);
      await tx.salesInvoice.update({
        where: { id: invoice.id },
        data: {
          status: 'VOID',
          voidJournalEntryId: invoice.voidJournalEntryId ?? invoiceReversal,
          voidedAt: new Date(),
        },
      });
      if (invoice.receivableAccountId) {
        await assertReceivableNotInCredit(tx, input.companyId, invoice.receivableAccountId, [
          invoice.journalEntryId,
          ...(receipts.length > 0 ? live.map((receipt) => receipt.journalEntryId) : [invoice.paymentJournalEntryId ?? '']),
          ...reversed,
        ]);
      }
    });
  } catch (error) {
    asSalesError(error);
  }
  return invoiceOrThrow(input.companyId, input.id);
}
