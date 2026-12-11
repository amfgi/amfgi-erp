import { randomUUID } from 'crypto';
import { Prisma } from '@prisma/client';

import { AccountingError, insertSavedJournalTx, insertSavedReversalTx } from '@/lib/accounting/service';
import { insertCustomerCheque, prepareCustomerCheque } from '@/lib/accounting/customerCheques';
import { convertChoiceProblem, receivableLinksForCustomers, resolveReceivableForPosting } from '@/lib/customers/customerReceivable';
import { readVatHundredths } from '@/lib/accounting/companyVat';
import { ensureAccountingDefaults } from '@/lib/accounting/defaults';
import { filsToDecimalString, type PostingSideFacts } from '@/lib/accounting/rules';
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
  receiptJournalLines,
  invoiceReceiptKey,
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
  salesQueryId: string | null;
  purchaseOrderNumber: string | null;
  customer: { id: string; name: string };
  receivableAccountId: string | null;
  paymentAccountId: string | null;
  paymentJournalEntryId: string | null;
  journalEntryId: string | null;
  lines: SalesInvoiceLineView[];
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
  if (error instanceof AccountingError) throw new SalesError(error.message, error.status);
  if (error instanceof Error && error.message) throw new SalesError(error.message);
  throw new SalesError('Something went wrong', 500);
}

function moneyNumber(value: { toString(): string } | number): number {
  return Number(value.toString());
}

function present(invoice: InvoiceRow): SalesInvoiceView {
  const status = invoice.status as InvoiceStatusName;
  return {
    id: invoice.id,
    invoiceNumber: invoice.invoiceNumber,
    proformaNumber: invoice.proformaNumber,
    status,
    listStatus: invoiceListLabel({
      status,
      receivableAccountId: invoice.receivableAccountId,
      paymentJournalEntryId: invoice.paymentJournalEntryId,
    }),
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
  };
}

async function invoiceOrThrow(companyId: string, id: string): Promise<SalesInvoiceView> {
  const invoice = await prisma.salesInvoice.findFirst({
    where: { id, companyId },
    include: invoiceInclude,
  });
  if (!invoice) throw new SalesError('Invoice not found.', 404);
  return present(invoice);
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
  return rows.map(present);
}

export function getInvoice(companyId: string, id: string) {
  return invoiceOrThrow(companyId, id);
}

export async function invoiceFormOptions(companyId: string) {
  await ensureAccountingDefaults(prisma, companyId);
  const [customers, payments, parent] = await Promise.all([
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
  let paymentJournalEntryId: string | null = null;
  if (receiptAccountId) {
    paymentJournalEntryId = await insertSavedJournalTx(tx, {
      companyId: input.companyId,
      userId: input.userId,
      entryDate: input.entryDate,
      idempotencyKey: cheque ? `sales-invoice-receipt:${cheque.id}` : invoiceReceiptKey(input.invoiceId),
      lines: receiptJournalLines({
        totalFils: input.subtotalFils + input.vatFils,
        paymentAccountId: receiptAccountId,
        receivableAccountId,
        memo,
        partyName: input.customerName,
      }),
    });
  }
  await assertReceivableNotInCredit(tx, input.companyId, receivableAccountId, [
    journalEntryId,
    paymentJournalEntryId ?? '',
  ]);
  return {
    number,
    receivableAccountId,
    paymentAccountId: receiptAccountId,
    journalEntryId,
    paymentJournalEntryId,
    cheque,
  };
}

function readTiming(timing: string): 'later' | 'now' {
  if (timing !== 'later' && timing !== 'now') throw new SalesError('Choose Pay later or Paid now.');
  return timing;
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
          paymentAccountId: posted.paymentAccountId,
          journalEntryId: posted.journalEntryId,
          paymentJournalEntryId: posted.paymentJournalEntryId,
          issuedAt: new Date(),
        },
      });
      if (posted.cheque) {
        await insertCustomerCheque(tx, {
          ...posted.cheque,
          companyId: input.companyId,
          invoiceId: invoice.id,
          amountFils: decimalToFils(invoice.subtotal) + decimalToFils(invoice.vatAmount),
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
          paymentAccountId: posted.paymentAccountId,
          journalEntryId: posted.journalEntryId,
          paymentJournalEntryId: posted.paymentJournalEntryId,
          createdById: input.userId,
          issuedAt: new Date(),
          lines: { create: lineRows(input.companyId, cleaned) },
        },
      });
      if (posted.cheque) {
        await insertCustomerCheque(tx, {
          ...posted.cheque,
          companyId: input.companyId,
          invoiceId: id,
          amountFils: subtotalFils + vatFils,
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
}) {
  const entryDate = parseUtcDate(input.date);
  const dateKey = dateInput(entryDate);
  const method = input.method === 'CHEQUE' ? 'CHEQUE' : 'CASH';
  try {
    await prisma.$transaction(async (tx) => {
      await lockInvoice(tx, input.companyId, input.id);
      const invoice = await tx.salesInvoice.findFirst({
        where: { id: input.id, companyId: input.companyId },
        include: { customer: { select: { name: true } } },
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
      const paymentJournalEntryId = await insertSavedJournalTx(tx, {
        companyId: input.companyId,
        userId: input.userId,
        entryDate,
        idempotencyKey: cheque ? `sales-invoice-receipt:${cheque.id}` : invoiceReceiptKey(invoice.id),
        lines: receiptJournalLines({
          totalFils,
          paymentAccountId,
          receivableAccountId: invoice.receivableAccountId,
          memo: `Invoice ${invoice.invoiceNumber}`,
          partyName: invoice.customer.name,
        }),
      });
      await tx.salesInvoice.update({
        where: { id: invoice.id },
        data: { paymentAccountId, paymentJournalEntryId },
      });
      if (cheque) {
        await insertCustomerCheque(tx, {
          ...cheque,
          companyId: input.companyId,
          invoiceId: invoice.id,
          amountFils: totalFils,
        });
      }
      await assertReceivableNotInCredit(tx, input.companyId, invoice.receivableAccountId, [
        invoice.journalEntryId,
        paymentJournalEntryId,
      ]);
    });
  } catch (error) {
    asSalesError(error);
  }
  return invoiceOrThrow(input.companyId, input.id);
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

export async function voidInvoice(input: { companyId: string; id: string; userId: string }) {
  const entryDate = dubaiDate();
  try {
    await prisma.$transaction(async (tx) => {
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
      const activeCheque = await tx.customerCheque.findFirst({
        where: { companyId: input.companyId, invoiceId: invoice.id, status: { in: ['PENDING', 'CLEARED'] } },
        select: { id: true, status: true },
      });
      if (activeCheque?.status === 'CLEARED') throw new SalesError('A cleared cheque cannot be voided here.');
      const reversed: string[] = [];
      for (const step of journalsToReverse(Boolean(invoice.paymentJournalEntryId))) {
        const sourceId = step === 'receipt' ? invoice.paymentJournalEntryId : invoice.journalEntryId;
        if (!sourceId) continue;
        reversed.push(await reverseSaved(tx, {
          companyId: input.companyId,
          userId: input.userId,
          sourceId,
          idempotencyKey: step === 'receipt'
            ? (activeCheque ? `sales-invoice-receipt-void:${activeCheque.id}` : invoiceReceiptVoidKey(invoice.id))
            : invoiceVoidKey(invoice.id),
          entryDate,
        }));
      }
      const invoiceReversal = reversed[reversed.length - 1];
      if (!invoiceReversal) throw new SalesError('This invoice has no journal to reverse.');
      await tx.salesInvoice.update({
        where: { id: invoice.id },
        data: {
          status: 'VOID',
          voidJournalEntryId: invoice.voidJournalEntryId ?? invoiceReversal,
          voidedAt: new Date(),
        },
      });
      if (activeCheque?.status === 'PENDING') {
        await tx.customerCheque.update({
          where: { id: activeCheque.id },
          data: { status: 'VOID' },
        });
      }
      if (invoice.receivableAccountId) {
        await assertReceivableNotInCredit(tx, input.companyId, invoice.receivableAccountId, [
          invoice.journalEntryId,
          invoice.paymentJournalEntryId ?? '',
          ...reversed,
        ]);
      }
    });
  } catch (error) {
    asSalesError(error);
  }
  return invoiceOrThrow(input.companyId, input.id);
}
