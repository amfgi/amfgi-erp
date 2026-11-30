import { randomUUID } from 'crypto';
import { Prisma } from '@prisma/client';

import { AccountingError, recordJournal, reverseJournal, saveJournal } from '@/lib/accounting/service';
import { ensureInventoryAccount } from '@/lib/accounting/defaults';
import { filsToDecimalString } from '@/lib/accounting/rules';
import { prisma } from '@/lib/db/prisma';
import { formatDocumentNumber, queryNumberKey, salesYearCode } from '@/lib/sales/format';
import {
  assertDraftQuantity,
  assertIssueAllowed,
  assertVoidAllowed,
  decimalToFils,
  invoiceIssueKey,
  invoiceJournalLines,
  invoiceVoidKey,
  lineTotalFils,
  missingInvoiceAccountName,
  scaledVatFils,
  INVOICE_ACCOUNT_NAMES,
  type InvoiceStatusName,
} from '@/lib/sales/invoicePosting';
import { SalesError } from '@/lib/sales/service';

const invoiceInclude = {
  customer: { select: { id: true, name: true } },
  salesQuery: { select: { id: true, poNumber: true, queryNumber: true } },
  lines: { orderBy: { sortOrder: 'asc' as const } },
  journalEntry: { select: { id: true, entryNumber: true } },
  voidJournalEntry: { select: { id: true, entryNumber: true } },
} satisfies Prisma.SalesInvoiceInclude;

export type SalesInvoiceRecord = Prisma.SalesInvoiceGetPayload<{ include: typeof invoiceInclude }>;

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

function asSalesError(error: unknown): never {
  if (error instanceof SalesError) throw error;
  if (error instanceof AccountingError) throw new SalesError(error.message, error.status);
  if (error instanceof Error && error.message) throw new SalesError(error.message);
  throw new SalesError('Something went wrong', 500);
}

function isUniqueConflict(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

async function invoiceOrThrow(companyId: string, id: string): Promise<SalesInvoiceRecord> {
  const invoice = await prisma.salesInvoice.findFirst({
    where: { id, companyId },
    include: invoiceInclude,
  });
  if (!invoice) throw new SalesError('Invoice not found.', 404);
  return invoice;
}

async function allocateInvoiceNumber(companyId: string): Promise<{ invoiceNumber: string; invoiceNumberKey: string }> {
  const counter = await prisma.salesInvoiceCounter.upsert({
    where: { companyId },
    create: { companyId, lastNumber: 1 },
    update: { lastNumber: { increment: 1 } },
  });
  const invoiceNumber = formatDocumentNumber('INV', salesYearCode(), counter.lastNumber);
  return { invoiceNumber, invoiceNumberKey: queryNumberKey(invoiceNumber) };
}

export function listInvoices(companyId: string) {
  return prisma.salesInvoice.findMany({
    where: { companyId },
    include: invoiceInclude,
    orderBy: { createdAt: 'desc' },
    take: 200,
  });
}

export function getInvoice(companyId: string, id: string) {
  return invoiceOrThrow(companyId, id);
}

export async function createInvoiceFromPurchaseOrder(input: {
  companyId: string;
  salesQueryId: string;
  userId: string;
}) {
  const open = await prisma.salesInvoice.findFirst({
    where: {
      companyId: input.companyId,
      salesQueryId: input.salesQueryId,
      status: { in: ['DRAFT', 'ISSUED'] },
    },
    include: invoiceInclude,
  });
  if (open) return open;

  const record = await prisma.salesQuery.findFirst({
    where: { id: input.salesQueryId, companyId: input.companyId },
    include: {
      acceptedOption: { include: { lines: { orderBy: { sortOrder: 'asc' } } } },
    },
  });
  if (!record) throw new SalesError('Purchase order not found.', 404);
  if (record.stage !== 'PURCHASE_ORDER') {
    throw new SalesError('Create the invoice from a purchase order.');
  }
  const option = record.acceptedOption;
  if (!option || option.lines.length === 0) {
    throw new SalesError('Accept a quotation option on this purchase order before creating an invoice.');
  }

  const priced = option.lines.map((line) => {
    const totalFils = decimalToFils(line.lineTotal);
    return { line, totalFils };
  });
  const subtotalFils = priced.reduce((sum, row) => sum + row.totalFils, 0);
  const vatFils = decimalToFils(option.vatAmount);
  const invoiceDate = dubaiDate();
  const { invoiceNumber, invoiceNumberKey } = await allocateInvoiceNumber(input.companyId);
  const id = randomUUID();

  try {
    await prisma.salesInvoice.create({
      data: {
        id,
        companyId: input.companyId,
        salesQueryId: record.id,
        customerId: record.customerId,
        invoiceNumber,
        invoiceNumberKey,
        status: 'DRAFT',
        invoiceDate,
        subtotal: filsToDecimalString(subtotalFils),
        vatAmount: filsToDecimalString(vatFils),
        originalSubtotal: filsToDecimalString(subtotalFils),
        originalVatAmount: filsToDecimalString(vatFils),
        createdById: input.userId,
        lines: {
          create: priced.map(({ line, totalFils }, index) => ({
            id: randomUUID(),
            companyId: input.companyId,
            item: line.item,
            description: line.description,
            unitPrice: line.unitPrice,
            quantity: line.quantity,
            sourceQuantity: line.quantity,
            lineTotal: filsToDecimalString(totalFils),
            sortOrder: line.sortOrder || index,
          })),
        },
      },
    });
  } catch (error) {
    if (!isUniqueConflict(error)) throw error;
    const raced = await prisma.salesInvoice.findFirst({
      where: {
        companyId: input.companyId,
        salesQueryId: input.salesQueryId,
        status: { in: ['DRAFT', 'ISSUED'] },
      },
      include: invoiceInclude,
    });
    if (raced) return raced;
    throw error;
  }

  return invoiceOrThrow(input.companyId, id);
}

export async function updateInvoiceDraft(input: {
  companyId: string;
  id: string;
  lines: Array<{ id: string; quantity: number }>;
}) {
  try {
    return await prisma.$transaction(async (tx) => {
      const invoice = await tx.salesInvoice.findFirst({
        where: { id: input.id, companyId: input.companyId },
        include: { lines: true },
      });
      if (!invoice) throw new SalesError('Invoice not found.', 404);
      if (invoice.status !== 'DRAFT') throw new SalesError('Only a draft invoice can be changed.');
      if (input.lines.length === 0) throw new SalesError('Enter the line quantities.');

      const byId = new Map(invoice.lines.map((line) => [line.id, line]));
      const nextTotals = new Map<string, { quantity: number; totalFils: number }>();
      for (const row of input.lines) {
        const line = byId.get(row.id);
        if (!line) throw new SalesError('Invoice line not found.', 404);
        const quantity = Number(row.quantity);
        assertDraftQuantity(quantity, Number(line.sourceQuantity));
        nextTotals.set(line.id, {
          quantity,
          totalFils: lineTotalFils(quantity, decimalToFils(line.unitPrice)),
        });
      }

      let subtotalFils = 0;
      for (const line of invoice.lines) {
        const next = nextTotals.get(line.id);
        subtotalFils += next ? next.totalFils : decimalToFils(line.lineTotal);
      }
      const vatFils = scaledVatFils(
        decimalToFils(invoice.originalSubtotal),
        decimalToFils(invoice.originalVatAmount),
        subtotalFils,
      );

      for (const [lineId, next] of nextTotals) {
        await tx.salesInvoiceLine.update({
          where: { id: lineId },
          data: {
            quantity: next.quantity.toFixed(3),
            lineTotal: filsToDecimalString(next.totalFils),
          },
        });
      }
      await tx.salesInvoice.update({
        where: { id: invoice.id },
        data: {
          subtotal: filsToDecimalString(subtotalFils),
          vatAmount: filsToDecimalString(vatFils),
        },
      });
      return tx.salesInvoice.findFirstOrThrow({
        where: { id: invoice.id },
        include: invoiceInclude,
      });
    });
  } catch (error) {
    asSalesError(error);
  }
}

async function requireInvoiceAccounts(companyId: string) {
  const names = Object.values(INVOICE_ACCOUNT_NAMES);
  const rows = await prisma.ledgerAccount.findMany({
    where: {
      companyId,
      isActive: true,
      OR: names.map((name) => ({ name: { equals: name, mode: 'insensitive' as const } })),
    },
    select: { id: true, name: true },
  });
  const find = (name: string) => rows.find((row) => row.name.toLowerCase() === name.toLowerCase()) ?? null;
  const receivable = find(INVOICE_ACCOUNT_NAMES.receivable);
  const sales = find(INVOICE_ACCOUNT_NAMES.sales);
  const vat = find(INVOICE_ACCOUNT_NAMES.vat);
  const missing = missingInvoiceAccountName({
    receivable: Boolean(receivable),
    sales: Boolean(sales),
    vat: Boolean(vat),
  });
  if (missing || !receivable || !sales || !vat) {
    throw new SalesError(
      `The ${missing ?? 'required'} account is missing on the chart. Add it before issuing this invoice.`,
    );
  }
  return { receivableId: receivable.id, salesId: sales.id, vatId: vat.id };
}

export async function issueInvoice(input: { companyId: string; id: string; userId: string }) {
  const invoice = await invoiceOrThrow(input.companyId, input.id);
  const otherIssued = await prisma.salesInvoice.findFirst({
    where: {
      companyId: input.companyId,
      salesQueryId: invoice.salesQueryId,
      status: 'ISSUED',
      NOT: { id: invoice.id },
    },
    select: { id: true },
  });
  let decision: 'issue' | 'already-issued';
  try {
    decision = assertIssueAllowed({
      status: invoice.status as InvoiceStatusName,
      otherIssued: Boolean(otherIssued),
    });
  } catch (error) {
    asSalesError(error);
  }
  if (decision === 'already-issued') return invoice;

  await ensureInventoryAccount(prisma, input.companyId);
  const accounts = await requireInvoiceAccounts(input.companyId);
  const subtotalFils = decimalToFils(invoice.subtotal);
  const vatFils = decimalToFils(invoice.vatAmount);
  let lines;
  try {
    lines = invoiceJournalLines({
      subtotalFils,
      vatFils,
      receivableAccountId: accounts.receivableId,
      salesAccountId: accounts.salesId,
      vatAccountId: accounts.vatId,
      memo: `Invoice ${invoice.invoiceNumber}`,
      partyName: invoice.customer.name,
    });
  } catch (error) {
    asSalesError(error);
  }

  const invoiceDate = dubaiDate();
  let journal;
  try {
    journal = await recordJournal({
      companyId: input.companyId,
      userId: input.userId,
      entryDate: dateInput(invoiceDate),
      idempotencyKey: invoiceIssueKey(invoice.id),
      lines,
    });
  } catch (error) {
    asSalesError(error);
  }

  try {
    await prisma.salesInvoice.update({
      where: { id: invoice.id },
      data: {
        status: 'ISSUED',
        invoiceDate,
        journalEntryId: journal.id,
        issuedAt: new Date(),
      },
    });
  } catch (error) {
    if (isUniqueConflict(error)) {
      throw new SalesError('This purchase order already has an issued invoice. Void it before issuing another.', 409);
    }
    throw error;
  }
  return invoiceOrThrow(input.companyId, invoice.id);
}

export async function voidInvoice(input: { companyId: string; id: string; userId: string }) {
  const invoice = await invoiceOrThrow(input.companyId, input.id);
  try {
    assertVoidAllowed(invoice.status as InvoiceStatusName);
  } catch (error) {
    asSalesError(error);
  }
  if (!invoice.journalEntryId) throw new SalesError('This invoice has no journal to reverse.');

  const voidKey = invoiceVoidKey(invoice.id);
  const existingVoid = await prisma.journalEntry.findFirst({
    where: { companyId: input.companyId, idempotencyKey: voidKey },
    select: { id: true },
  });
  const original = await prisma.journalEntry.findFirst({
    where: { id: invoice.journalEntryId, companyId: input.companyId },
    select: { id: true, reversedById: true },
  });
  if (!original) throw new SalesError('This invoice has no journal to reverse.', 404);

  let voidJournalId = existingVoid?.id ?? original.reversedById;
  if (!voidJournalId) {
    let draft;
    try {
      draft = await reverseJournal(input.companyId, input.userId, invoice.journalEntryId);
      const saved = await saveJournal({
        companyId: input.companyId,
        id: draft.id,
        userId: input.userId,
        entryDate: dateInput(draft.entryDate),
        idempotencyKey: voidKey,
        lines: draft.lines.map((line) => ({
          accountId: line.accountId,
          debit: line.debit.toString(),
          credit: line.credit.toString(),
          memo: line.memo,
          partyName: line.partyName,
          vatItem: line.vatItem,
          billable: line.billable,
          jobLabel: line.jobLabel,
        })),
      });
      voidJournalId = saved.id;
    } catch (error) {
      asSalesError(error);
    }
  }

  await prisma.salesInvoice.update({
    where: { id: invoice.id },
    data: {
      status: 'VOID',
      voidJournalEntryId: voidJournalId,
      voidedAt: new Date(),
    },
  });
  return invoiceOrThrow(input.companyId, invoice.id);
}

export async function deleteInvoiceDraft(companyId: string, id: string) {
  const invoice = await invoiceOrThrow(companyId, id);
  if (invoice.status !== 'DRAFT') throw new SalesError('Only a draft invoice can be deleted.');
  await prisma.salesInvoice.delete({ where: { id: invoice.id } });
}
