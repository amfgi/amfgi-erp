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
  amountDueFils,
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
  draftInvoiceIdentity,
  invoiceListWhere,
  journalsToReverse,
  lineTotalFils,
  proformaVatFils,
  type InvoiceListScope,
  salesAccountProblem,
  vatAccountProblem,
  type InvoiceKindName,
  type InvoiceListLabel,
  type InvoiceStatusName,
} from '@/lib/sales/invoicePosting';
import { deductionsFromDocument, invoiceSheetFrom, linesFromDocument, readProformaDocument, richLines } from '@/lib/sales/proformaDocument';
import { plainText } from '@/lib/sales/quotationDocument';
import { SalesError } from '@/lib/sales/service';

const invoiceInclude = {
  customer: { select: { id: true, name: true } },
  salesQuery: { select: { id: true, poNumber: true } },
  job: { select: { id: true, jobNumber: true } },
  sourceProforma: { select: { id: true, invoiceNumber: true } },
  proformaInvoices: {
    where: { status: { not: 'VOID' as const } },
    select: { id: true, invoiceNumber: true, status: true },
    take: 1,
  },
  lines: { orderBy: { sortOrder: 'asc' as const } },
  deductions: { orderBy: { sortOrder: 'asc' as const } },
  receipts: {
    orderBy: { createdAt: 'asc' as const },
    include: { cheque: { select: { chequeNumber: true, status: true } } },
  },
  journalEntry: { select: { id: true, entryNumber: true } },
  paymentJournal: { select: { id: true, entryNumber: true } },
  voidJournalEntry: { select: { id: true, entryNumber: true } },
} satisfies Prisma.SalesInvoiceInclude;

type InvoiceRow = Prisma.SalesInvoiceGetPayload<{ include: typeof invoiceInclude }>;
/** Lists leave the sheet layout out: it can hold pictures and is only needed when one document opens. */
type InvoiceListRow = Omit<InvoiceRow, 'document'> & { document?: InvoiceRow['document'] };
type Tx = Prisma.TransactionClient;

export type SalesInvoiceLineView = {
  id: string;
  item: string;
  description: string | null;
  unit: string | null;
  quantity: number;
  unitPrice: number;
  percent: number;
  lineTotal: number;
};

export type SalesInvoiceDeductionView = {
  id: string;
  label: string;
  amount: number;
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
  /** A draft is a proforma or an invoice not posted yet. */
  kind: InvoiceKindName;
  /** On an invoice made from a proforma: that proforma. */
  sourceProforma: { id: string; number: string } | null;
  /** On a proforma: the invoice made from it, unless that invoice was voided. */
  invoicedBy: { id: string; invoiceNumber: string; status: InvoiceStatusName } | null;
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
  job: { id: string; jobNumber: string } | null;
  lpoNumber: string | null;
  /** Sum of the "payment received" rows. */
  deductionTotal: number;
  /** Subtotal + VAT - payment received, never below zero. Shown on the sheet; posting uses the gross total. */
  amountDue: number;
  /** Sheet layout from the proforma editor. Null in lists and for proformas made in the old form. */
  document: unknown | null;
  receivableAccountId: string | null;
  paymentAccountId: string | null;
  paymentJournalEntryId: string | null;
  journalEntryId: string | null;
  lines: SalesInvoiceLineView[];
  deductions: SalesInvoiceDeductionView[];
  receipts: SalesInvoiceReceiptView[];
};

export type ProformaLineInput = {
  item: string;
  description: string | null;
  quantity: number;
  unitPrice: number;
  /** Optional unit such as m2 or nos. */
  unit?: string | null;
  /** Billed share of the line, 100 when left out. */
  percent?: number;
};

export type ProformaDeductionInput = {
  label: string;
  amount: number;
};

/** Left-out optional fields keep what is saved on an update, and are empty on a new proforma. */
export type ProformaInput = {
  companyId: string;
  userId: string;
  customerId: string;
  invoiceDate: string;
  notes: string;
  includeVat: boolean;
  lines: ProformaLineInput[];
  jobId?: string | null;
  lpoNumber?: string | null;
  deductions?: ProformaDeductionInput[];
  document?: unknown;
};

const MAX_DEDUCTIONS = 50;
const MAX_DOCUMENT_CHARS = 8_000_000;
const MAX_PERCENT = 1000;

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

function present(invoice: InvoiceListRow, shared: Map<string, SharedCheque> = new Map()): SalesInvoiceView {
  const status = invoice.status as InvoiceStatusName;
  const totalFils = decimalToFils(invoice.subtotal) + decimalToFils(invoice.vatAmount);
  const deductionFils = decimalToFils(invoice.deductionTotal);
  const receiptPaidFils = invoice.receipts
    .filter((receipt) => !receipt.voidedAt)
    .reduce((sum, receipt) => sum + decimalToFils(receipt.amount), 0);
  const legacyPaid = Boolean(invoice.paymentJournalEntryId);
  const balance = invoiceOpenBalance({ totalFils, receiptPaidFils, legacyPaid });
  const kind = invoice.kind as InvoiceKindName;
  const madeInvoice = kind === 'PROFORMA' ? invoice.proformaInvoices[0] ?? null : null;
  return {
    id: invoice.id,
    invoiceNumber: invoice.invoiceNumber,
    proformaNumber: invoice.proformaNumber,
    status,
    kind,
    sourceProforma: invoice.sourceProforma ? { id: invoice.sourceProforma.id, number: invoice.sourceProforma.invoiceNumber } : null,
    invoicedBy: madeInvoice ? { id: madeInvoice.id, invoiceNumber: madeInvoice.invoiceNumber, status: madeInvoice.status as InvoiceStatusName } : null,
    listStatus: invoiceListLabel({
      status,
      receivableAccountId: invoice.receivableAccountId,
      totalFils,
      receiptPaidFils,
      legacyPaid,
      kind,
      invoiced: Boolean(madeInvoice),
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
    job: invoice.job,
    lpoNumber: invoice.lpoNumber,
    deductionTotal: moneyNumber(invoice.deductionTotal),
    amountDue: amountDueFils(totalFils, deductionFils) / 100,
    document: invoice.document ?? null,
    receivableAccountId: invoice.receivableAccountId,
    paymentAccountId: invoice.paymentAccountId,
    paymentJournalEntryId: invoice.paymentJournalEntryId,
    journalEntryId: invoice.journalEntryId,
    lines: invoice.lines.map((line) => ({
      id: line.id,
      item: line.item,
      description: line.description,
      unit: line.unit,
      quantity: moneyNumber(line.quantity),
      unitPrice: moneyNumber(line.unitPrice),
      percent: moneyNumber(line.percent),
      lineTotal: moneyNumber(line.lineTotal),
    })),
    deductions: invoice.deductions.map((row) => ({
      id: row.id,
      label: row.label,
      amount: moneyNumber(row.amount),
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

async function sharedCheques(companyId: string, rows: InvoiceListRow[]) {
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

async function presentMany(companyId: string, rows: InvoiceListRow[]) {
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
  const unit = line.unit?.trim() ?? '';
  return !item && !description && !unit && (!Number.isFinite(quantity) || quantity === 0) && (!Number.isFinite(price) || price === 0);
}

function readPercent(value: number | undefined): number {
  if (value == null) return 100;
  if (!Number.isFinite(value) || value <= 0) throw new SalesError('Each line needs a percent above zero.');
  const percent = Math.round(value * 1000) / 1000;
  if (percent <= 0) throw new SalesError('Each line needs a percent above zero.');
  if (percent > MAX_PERCENT) throw new SalesError(`Percent cannot be more than ${MAX_PERCENT}.`);
  return percent;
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
    const unit = line.unit?.trim() ?? '';
    if (unit.length > 20) throw new SalesError('Unit is too long.');
    const percent = readPercent(line.percent);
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
    const lineTotal = lineTotalFils(quantity, unitPriceFils, percent);
    if (lineTotal <= 0) throw new SalesError('Each line needs a total above zero.');
    return {
      item,
      description: description || null,
      unit: unit || null,
      quantity,
      unitPriceFils,
      percent,
      lineTotalFils: lineTotal,
    };
  });
}

/** Blank rows are dropped. Each kept row needs a label and an amount above zero. */
function cleanDeductions(rows: ProformaDeductionInput[]) {
  const kept = rows.filter((row) => row.label.trim() || (Number.isFinite(row.amount) && row.amount !== 0));
  if (kept.length > MAX_DEDUCTIONS) throw new SalesError(`Use at most ${MAX_DEDUCTIONS} payment received rows.`);
  return kept.map((row) => {
    const label = row.label.trim();
    if (!label) throw new SalesError('Each payment received row needs a description.');
    if (label.length > 300) throw new SalesError('Payment received description is too long.');
    let amountFils: number;
    try {
      amountFils = decimalToFils(row.amount);
    } catch (error) {
      asSalesError(error);
    }
    if (amountFils <= 0) throw new SalesError('Each payment received row needs an amount above zero.');
    return { label, amountFils };
  });
}

type CleanDeduction = ReturnType<typeof cleanDeductions>[number];

/**
 * A proforma sheet is the source for the lines, payment received rows, LPO, VAT choice and date:
 * the server rebuilds them from it, so a sheet and its saved totals cannot drift apart.
 */
function withSheet<T extends ProformaInput>(input: T): T {
  if (input.document == null) return input;
  const sheet = readProformaDocument(input.document);
  // Only a proforma sheet is kept; anything else would open as an empty sheet later.
  if (!sheet) throw new SalesError('The proforma layout could not be read.');
  return {
    ...input,
    document: sheet,
    lines: linesFromDocument(sheet),
    deductions: deductionsFromDocument(sheet),
    lpoNumber: plainText(sheet.lpoNumber).slice(0, 100),
    includeVat: sheet.includeVat,
    invoiceDate: sheet.date || input.invoiceDate,
    notes: richLines(sheet.notes).join('\n').slice(0, 4000),
  };
}

/** The sheet layout is kept as sent. Undefined keeps the saved one; null clears it. */
function readDocument(value: unknown): Prisma.InputJsonValue | typeof Prisma.DbNull | undefined {
  if (value === undefined) return undefined;
  if (value === null) return Prisma.DbNull;
  if (typeof value !== 'object' || Array.isArray(value)) throw new SalesError('The proforma layout could not be read.');
  let text: string;
  try {
    text = JSON.stringify(value);
  } catch {
    throw new SalesError('The proforma layout could not be read.');
  }
  if (text.length > MAX_DOCUMENT_CHARS) throw new SalesError('The proforma is too large. Remove some pictures and try again.');
  return value as Prisma.InputJsonValue;
}

function readLpoNumber(value: string | null | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  const lpo = value?.trim() ?? '';
  if (lpo.length > 100) throw new SalesError('LPO number is too long.');
  return lpo || null;
}

/** A job must belong to the same company and customer. Undefined keeps the saved job; null or '' clears it. */
async function readJob(companyId: string, customerId: string, jobId: string | null | undefined) {
  if (jobId === undefined) return undefined;
  const id = jobId?.trim() ?? '';
  if (!id) return null;
  const job = await prisma.job.findFirst({
    where: { id, companyId },
    select: { id: true, customerId: true },
  });
  if (!job) throw new SalesError('Choose a job.', 404);
  if (job.customerId !== customerId) throw new SalesError('This job belongs to another customer.');
  return job.id;
}

function deductionRows(companyId: string, deductions: CleanDeduction[]) {
  return deductions.map((row, index) => ({
    id: randomUUID(),
    companyId,
    label: row.label,
    amount: filsToDecimalString(row.amountFils),
    sortOrder: index,
  }));
}

async function totalsFor(
  companyId: string,
  lines: ProformaLineInput[],
  includeVat: boolean,
  deductions: ProformaDeductionInput[] = [],
) {
  const cleaned = cleanLines(lines);
  const cleanedDeductions = cleanDeductions(deductions);
  const subtotalFils = cleaned.reduce((sum, line) => sum + line.lineTotalFils, 0);
  if (subtotalFils <= 0) throw new SalesError('The invoice total must be greater than zero.');
  const hundredths = await readVatHundredths(prisma, companyId);
  let vatAmountFils = 0;
  try {
    vatAmountFils = proformaVatFils(subtotalFils, includeVat, hundredths);
  } catch (error) {
    asSalesError(error);
  }
  const deductionFils = cleanedDeductions.reduce((sum, row) => sum + row.amountFils, 0);
  if (deductionFils > subtotalFils + vatAmountFils) {
    throw new SalesError('Payment received cannot be more than the total.');
  }
  return { cleaned, subtotalFils, vatFils: vatAmountFils, deductions: cleanedDeductions, deductionFils };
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
    unit: line.unit,
    unitPrice: filsToDecimalString(line.unitPriceFils),
    quantity: line.quantity.toFixed(3),
    sourceQuantity: line.quantity.toFixed(3),
    percent: line.percent.toFixed(3),
    lineTotal: filsToDecimalString(line.lineTotalFils),
    sortOrder: index,
  }));
}

export async function listInvoices(companyId: string, scope: InvoiceListScope): Promise<SalesInvoiceView[]> {
  const rows = await prisma.salesInvoice.findMany({
    where: { companyId, ...invoiceListWhere(scope) },
    include: invoiceInclude,
    omit: { document: true },
    orderBy: { createdAt: 'desc' },
    take: 200,
  });
  const views = await presentMany(companyId, rows);
  // An older proforma that was converted in place is the invoice itself; on the proforma list it reads as Invoiced.
  return scope === 'proforma'
    ? views.map((view) => (view.status === 'DRAFT' ? view : { ...view, invoiceNumber: view.proformaNumber ?? view.invoiceNumber, listStatus: 'Invoiced' as const }))
    : views;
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

export type ProformaSheetSource = {
  customer: { id: string; name: string; address: string; trn: string; contact: string; phone: string; email: string } | null;
  jobs: Array<{ id: string; jobNumber: string; lpoNumber: string; projectName: string; projectDetails: string; site: string; status: string }>;
  letterheadUrl: string | null;
  companyName: string;
};

/** What the proforma sheet fills in when a customer is chosen: their details and their jobs. No customer gives only the pad. */
export async function proformaSheetSource(companyId: string, customerId: string): Promise<ProformaSheetSource> {
  const [customer, jobs, company] = await Promise.all([
    customerId
      ? prisma.customer.findFirst({
          where: { id: customerId, companyId },
          select: { id: true, name: true, address: true, trnNumber: true, contactPerson: true, phone: true, email: true },
        })
      : Promise.resolve(null),
    !customerId ? Promise.resolve([]) : prisma.job.findMany({
      where: { companyId, customerId },
      select: { id: true, jobNumber: true, lpoNumber: true, projectName: true, projectDetails: true, site: true, status: true },
      orderBy: [{ createdAt: 'desc' }],
      take: 300,
    }),
    prisma.company.findUnique({ where: { id: companyId }, select: { letterheadUrl: true, name: true } }),
  ]);
  if (customerId && !customer) throw new SalesError('Choose a customer.', 404);
  return {
    customer: !customer ? null : {
      id: customer.id,
      name: customer.name,
      address: customer.address ?? '',
      trn: customer.trnNumber ?? '',
      contact: customer.contactPerson ?? '',
      phone: customer.phone ?? '',
      email: customer.email ?? '',
    },
    jobs: jobs.map((job) => ({
      id: job.id,
      jobNumber: job.jobNumber,
      lpoNumber: job.lpoNumber ?? '',
      projectName: job.projectName ?? '',
      projectDetails: job.projectDetails ?? '',
      site: job.site ?? '',
      status: job.status,
    })),
    letterheadUrl: company?.letterheadUrl ?? null,
    companyName: company?.name ?? '',
  };
}

/**
 * Money already received for a job, offered to the proforma as "Less: Payment received" rows.
 * Today that is receipts on issued invoices for the job, including older purchase-order invoices.
 * Advances taken against a job (not built yet) join this list as another kind, so the sheet does not change.
 */
export type JobPaymentReceived = {
  /** Stable id of the payment, kept on the sheet row so the row follows the payment. */
  key: string;
  kind: 'invoice-receipt';
  date: string;
  amountFils: number;
  /** Where the payment was taken, such as the invoice number. */
  reference: string;
};

export type ProformaJobSource = {
  job: { id: string; jobNumber: string; lpoNumber: string; quotationNumber: string; projectName: string; projectDetails: string; site: string; contactPerson: string };
  /** Priced lines of the job's accepted quotation, in order. Empty when the job has none. */
  items: Array<{ item: string; description: string; quantity: number; unitPrice: number }>;
  payments: JobPaymentReceived[];
};

/** What the proforma sheet fills in when a job is chosen: its details, its quoted items and the money received for it. */
export async function proformaJobSource(companyId: string, jobId: string, excludeInvoiceId = ''): Promise<ProformaJobSource> {
  const job = await prisma.job.findFirst({
    where: { id: jobId, companyId },
    select: {
      id: true,
      jobNumber: true,
      lpoNumber: true,
      quotationNumber: true,
      projectName: true,
      projectDetails: true,
      site: true,
      contactPerson: true,
      salesQueries: {
        take: 1,
        select: {
          quotationNumber: true,
          acceptedOptionId: true,
          options: {
            orderBy: { sortOrder: 'asc' },
            select: { id: true, lines: { orderBy: { sortOrder: 'asc' }, select: { item: true, description: true, quantity: true, unitPrice: true } } },
          },
        },
      },
    },
  });
  if (!job) throw new SalesError('Choose a job.', 404);
  const receipts = await prisma.salesInvoiceReceipt.findMany({
    where: {
      companyId,
      voidedAt: null,
      invoice: {
        status: 'ISSUED',
        ...(excludeInvoiceId ? { id: { not: excludeInvoiceId } } : {}),
        // New proformas store the job on the invoice. Older invoices store it on the purchase order.
        OR: [
          { jobId: job.id },
          { salesQuery: { jobId: job.id } },
        ],
      },
    },
    select: { id: true, receiptDate: true, amount: true, invoice: { select: { invoiceNumber: true } } },
    orderBy: [{ receiptDate: 'asc' }, { createdAt: 'asc' }],
  });
  const query = job.salesQueries[0];
  const option = query ? query.options.find((entry) => entry.id === query.acceptedOptionId) ?? (query.options.length === 1 ? query.options[0] : undefined) : undefined;
  return {
    job: {
      id: job.id,
      jobNumber: job.jobNumber,
      lpoNumber: job.lpoNumber ?? '',
      quotationNumber: job.quotationNumber || query?.quotationNumber || '',
      projectName: job.projectName ?? '',
      projectDetails: job.projectDetails ?? '',
      site: job.site ?? '',
      contactPerson: job.contactPerson ?? '',
    },
    items: (option?.lines ?? []).map((line) => ({
      item: line.item,
      description: line.description ?? '',
      quantity: moneyNumber(line.quantity),
      unitPrice: moneyNumber(line.unitPrice),
    })),
    payments: receipts
      .map((receipt) => ({
        key: `receipt:${receipt.id}`,
        kind: 'invoice-receipt' as const,
        date: receipt.receiptDate.toISOString().slice(0, 10),
        amountFils: decimalToFils(receipt.amount),
        reference: receipt.invoice.invoiceNumber,
      }))
      .filter((payment) => payment.amountFils > 0),
  };
}

/** Saves a new proforma, or a new invoice draft (kind INVOICE): same sheet, nothing posted. */
export async function createProforma(raw: ProformaInput & { kind?: InvoiceKindName }) {
  const input = withSheet(raw);
  if (input.lines.length === 0 && input.document != null) throw new SalesError('Add an item with a quantity and unit price.');
  const notes = input.notes.trim();
  if (notes.length > 4000) throw new SalesError('Notes are too long.');
  if (!input.customerId.trim()) throw new SalesError('Choose a customer.');
  const invoiceDate = parseUtcDate(input.invoiceDate);
  assertNotAfterToday(input.invoiceDate);
  const totals = await totalsFor(input.companyId, input.lines, input.includeVat, input.deductions ?? []);
  const { cleaned, subtotalFils, vatFils } = totals;
  const document = readDocument(input.document);
  const lpoNumber = readLpoNumber(input.lpoNumber);
  const customer = await prisma.customer.findFirst({
    where: { id: input.customerId, companyId: input.companyId },
    select: { id: true },
  });
  if (!customer) throw new SalesError('Choose a customer.', 404);
  const jobId = await readJob(input.companyId, customer.id, input.jobId);

  const id = randomUUID();
  try {
    await prisma.$transaction(async (tx) => {
      const kind = raw.kind === 'INVOICE' ? 'INVOICE' : 'PROFORMA';
      const number = kind === 'INVOICE' ? draftInvoiceIdentity(id) : await allocateProformaNumber(tx, input.companyId);
      await tx.salesInvoice.create({
        data: {
          id,
          companyId: input.companyId,
          customerId: customer.id,
          invoiceNumber: number.invoiceNumber,
          invoiceNumberKey: number.invoiceNumberKey,
          status: 'DRAFT',
          kind,
          invoiceDate,
          includeVat: input.includeVat,
          notes: notes || null,
          jobId: jobId ?? null,
          lpoNumber: lpoNumber ?? null,
          document: document ?? Prisma.DbNull,
          subtotal: filsToDecimalString(subtotalFils),
          vatAmount: filsToDecimalString(vatFils),
          deductionTotal: filsToDecimalString(totals.deductionFils),
          originalSubtotal: filsToDecimalString(subtotalFils),
          originalVatAmount: filsToDecimalString(vatFils),
          createdById: input.userId,
          lines: { create: lineRows(input.companyId, cleaned) },
          deductions: { create: deductionRows(input.companyId, totals.deductions) },
        },
      });
    });
  } catch (error) {
    asSalesError(error);
  }
  return invoiceOrThrow(input.companyId, id);
}

export async function updateProforma(raw: ProformaInput & { id: string }) {
  // Say so plainly before checking the sheet: a posted or void invoice is never changed.
  const saved = await prisma.salesInvoice.findFirst({ where: { id: raw.id, companyId: raw.companyId }, select: { status: true } });
  if (saved && saved.status !== 'DRAFT') throw new SalesError(saved.status === 'VOID' ? 'This invoice is void.' : 'A posted invoice cannot be changed.');
  const input = withSheet(raw);
  if (input.lines.length === 0 && input.document != null) throw new SalesError('Add an item with a quantity and unit price.');
  const notes = input.notes.trim();
  if (notes.length > 4000) throw new SalesError('Notes are too long.');
  if (!input.customerId.trim()) throw new SalesError('Choose a customer.');
  const invoiceDate = parseUtcDate(input.invoiceDate);
  assertNotAfterToday(input.invoiceDate);
  const savedDeductions = input.deductions === undefined
    ? await prisma.salesInvoiceDeduction.findMany({
        where: { companyId: input.companyId, invoiceId: input.id },
        orderBy: { sortOrder: 'asc' },
        select: { label: true, amount: true },
      })
    : null;
  const deductionInput = input.deductions
    ?? (savedDeductions ?? []).map((row) => ({ label: row.label, amount: moneyNumber(row.amount) }));
  const totals = await totalsFor(input.companyId, input.lines, input.includeVat, deductionInput);
  const { cleaned, subtotalFils, vatFils } = totals;
  const document = readDocument(input.document);
  const lpoNumber = readLpoNumber(input.lpoNumber);
  const customer = await prisma.customer.findFirst({
    where: { id: input.customerId, companyId: input.companyId },
    select: { id: true },
  });
  if (!customer) throw new SalesError('Choose a customer.', 404);
  const jobId = await readJob(input.companyId, customer.id, input.jobId);

  try {
    await prisma.$transaction(async (tx) => {
      await lockInvoice(tx, input.companyId, input.id);
      const invoice = await tx.salesInvoice.findFirst({
        where: { id: input.id, companyId: input.companyId },
        select: { id: true, status: true, salesQueryId: true, journalEntryId: true, customerId: true, jobId: true },
      });
      if (!invoice) throw new SalesError('Invoice not found.', 404);
      if (invoice.salesQueryId) throw new SalesError('This invoice is tied to a purchase order and cannot be changed.');
      if (invoice.status !== 'DRAFT' || invoice.journalEntryId) {
        throw new SalesError('A posted invoice cannot be changed.');
      }
      await assertNotInvoiced(tx, input.companyId, invoice.id);
      if (jobId === undefined && invoice.jobId && invoice.customerId !== customer.id) {
        throw new SalesError('This job belongs to another customer.');
      }
      await tx.salesInvoiceLine.deleteMany({ where: { invoiceId: invoice.id, companyId: input.companyId } });
      await tx.salesInvoiceLine.createMany({
        data: lineRows(input.companyId, cleaned).map((line) => ({ ...line, invoiceId: invoice.id })),
      });
      if (input.deductions !== undefined) {
        await tx.salesInvoiceDeduction.deleteMany({ where: { invoiceId: invoice.id, companyId: input.companyId } });
        await tx.salesInvoiceDeduction.createMany({
          data: deductionRows(input.companyId, totals.deductions).map((row) => ({ ...row, invoiceId: invoice.id })),
        });
      }
      await tx.salesInvoice.update({
        where: { id: invoice.id },
        data: {
          customerId: customer.id,
          invoiceDate,
          includeVat: input.includeVat,
          notes: notes || null,
          ...(jobId !== undefined ? { jobId } : {}),
          ...(lpoNumber !== undefined ? { lpoNumber } : {}),
          ...(document !== undefined ? { document } : {}),
          subtotal: filsToDecimalString(subtotalFils),
          vatAmount: filsToDecimalString(vatFils),
          deductionTotal: filsToDecimalString(totals.deductionFils),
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
      if (invoice.status !== 'DRAFT' || invoice.journalEntryId) {
        throw new SalesError('A posted invoice cannot be deleted. Void it instead.');
      }
      if (invoice.salesQueryId) throw new SalesError('Only a proforma with no purchase order can be deleted.');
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
      if (invoice.status !== 'DRAFT' || invoice.journalEntryId) {
        throw new SalesError('A posted invoice cannot be deleted. Void it instead.');
      }
      if (invoice.salesQueryId) throw new SalesError('Only a proforma with no purchase order can be deleted.');
      const made = await tx.salesInvoice.count({ where: { companyId, sourceProformaId: invoice.id } });
      if (made > 0) throw new SalesError('An invoice was made from this proforma, so it cannot be deleted.');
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

/** A proforma that has an invoice made from it (not void) stays as it was. */
async function assertNotInvoiced(tx: Tx, companyId: string, proformaId: string) {
  const made = await tx.salesInvoice.findFirst({
    where: { companyId, sourceProformaId: proformaId, status: { not: 'VOID' } },
    select: { id: true },
  });
  if (made) throw new SalesError('This proforma is invoiced and cannot be changed.');
}

/**
 * Makes an invoice draft from a proforma: a copy of its sheet, lines and payment rows, titled as an invoice
 * and dated today. The proforma stays as it was and shows as Invoiced. Nothing is posted until the draft is
 * posted. Asking again returns the same draft (or invoice) while it is not void.
 */
export async function convertProforma(input: { companyId: string; id: string; userId: string; date?: string }) {
  const date = input.date?.trim() || dubaiTodayYmd();
  const invoiceDate = parseUtcDate(date);
  assertNotAfterToday(date);
  const newId = randomUUID();
  let resultId: string = newId;
  try {
    await prisma.$transaction(async (tx) => {
      await lockInvoice(tx, input.companyId, input.id);
      const proforma = await tx.salesInvoice.findFirst({
        where: { id: input.id, companyId: input.companyId },
        include: {
          lines: { orderBy: { sortOrder: 'asc' } },
          deductions: { orderBy: { sortOrder: 'asc' } },
        },
      });
      if (!proforma) throw new SalesError('Proforma not found.', 404);
      if (proforma.status !== 'DRAFT' || proforma.kind !== 'PROFORMA') throw new SalesError('Only a proforma can be converted.');
      if (proforma.salesQueryId) {
        throw new SalesError('This proforma is tied to a purchase order and cannot be converted.');
      }
      if (proforma.lines.length === 0) throw new SalesError('Add an item with a quantity and unit price.');
      const made = await tx.salesInvoice.findFirst({
        where: { companyId: input.companyId, sourceProformaId: proforma.id, status: { not: 'VOID' } },
        select: { id: true },
      });
      if (made) {
        resultId = made.id;
        return;
      }
      const number = draftInvoiceIdentity(newId);
      await tx.salesInvoice.create({
        data: {
          id: newId,
          companyId: input.companyId,
          customerId: proforma.customerId,
          invoiceNumber: number.invoiceNumber,
          invoiceNumberKey: number.invoiceNumberKey,
          status: 'DRAFT',
          kind: 'INVOICE',
          sourceProformaId: proforma.id,
          invoiceDate,
          includeVat: proforma.includeVat,
          notes: proforma.notes,
          jobId: proforma.jobId,
          lpoNumber: proforma.lpoNumber,
          document: convertedSheet(proforma.document, date).document ?? Prisma.DbNull,
          subtotal: proforma.subtotal,
          vatAmount: proforma.vatAmount,
          deductionTotal: proforma.deductionTotal,
          originalSubtotal: proforma.subtotal,
          originalVatAmount: proforma.vatAmount,
          createdById: input.userId,
          lines: {
            create: proforma.lines.map((line) => ({
              id: randomUUID(),
              companyId: input.companyId,
              item: line.item,
              description: line.description,
              unit: line.unit,
              unitPrice: line.unitPrice,
              quantity: line.quantity,
              sourceQuantity: line.sourceQuantity,
              percent: line.percent,
              lineTotal: line.lineTotal,
              sortOrder: line.sortOrder,
            })),
          },
          deductions: {
            create: proforma.deductions.map((row) => ({
              id: randomUUID(),
              companyId: input.companyId,
              label: row.label,
              amount: row.amount,
              sortOrder: row.sortOrder,
            })),
          },
        },
      });
    });
  } catch (error) {
    asSalesError(error);
  }
  return invoiceOrThrow(input.companyId, resultId);
}

/**
 * Posts an invoice draft: it gets the next invoice number and goes to the customer's receivable ledger as
 * unpaid (Dr receivable, Cr sales, Cr VAT) on the invoice date. After this the invoice is locked; payments
 * are taken on it, and a change means voiding it.
 */
export async function postDraftInvoice(input: { companyId: string; id: string; userId: string }) {
  try {
    await ensureAccountingDefaults(prisma, input.companyId);
    await prisma.$transaction(async (tx) => {
      await lockInvoice(tx, input.companyId, input.id);
      const invoice = await tx.salesInvoice.findFirst({
        where: { id: input.id, companyId: input.companyId },
        include: { customer: { select: { name: true } }, _count: { select: { lines: true } } },
      });
      if (!invoice) throw new SalesError('Invoice not found.', 404);
      if (invoice.status === 'ISSUED') return;
      if (invoice.status === 'VOID') throw new SalesError('This invoice is void.');
      if (invoice.kind !== 'INVOICE') throw new SalesError('Convert the proforma to an invoice first.');
      if (invoice._count.lines === 0) throw new SalesError('Add an item with a quantity and unit price.');
      const date = dateInput(invoice.invoiceDate);
      assertNotAfterToday(date);
      const posted = await postInvoiceBooks(tx, {
        companyId: input.companyId,
        userId: input.userId,
        invoiceId: invoice.id,
        customerId: invoice.customerId,
        customerName: invoice.customer.name,
        subtotalFils: decimalToFils(invoice.subtotal),
        vatFils: decimalToFils(invoice.vatAmount),
        timing: 'later',
        entryDate: invoice.invoiceDate,
        receivableAccountId: '',
        paymentAccountId: null,
        method: 'CASH',
        bankAccountId: null,
        chequeNumber: null,
        chequeDate: null,
        amount: null,
      });
      await tx.salesInvoice.update({
        where: { id: invoice.id },
        data: {
          status: 'ISSUED',
          invoiceNumber: posted.number.invoiceNumber,
          invoiceNumberKey: posted.number.invoiceNumberKey,
          receivableAccountId: posted.receivableAccountId,
          journalEntryId: posted.journalEntryId,
          issuedAt: new Date(),
        },
      });
    });
  } catch (error) {
    asSalesError(error);
  }
  return invoiceOrThrow(input.companyId, input.id);
}

/** The proforma's sheet as the invoice's: invoice title and date. Older proformas without a sheet keep none. */
function convertedSheet(document: Prisma.JsonValue | null, invoiceDate: string): { document?: Prisma.InputJsonValue } {
  const sheet = readProformaDocument(document);
  return sheet ? { document: invoiceSheetFrom(sheet, invoiceDate) as unknown as Prisma.InputJsonValue } : {};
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
