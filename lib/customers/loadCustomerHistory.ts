import { Prisma, type PrismaClient } from '@prisma/client';

import {
  CUSTOMER_HISTORY_PAGE_SIZE,
  canViewCustomerHistory,
  customerInvoiceHref,
  parseCustomerHistoryType,
  salesRecordHref,
  salesRecordStatus,
  type CustomerSalesFilter,
} from '@/lib/customers/customerHistoryRules';
import { loadCustomerLedgerScope } from '@/lib/customers/customerLedger';
import { canSeeStage, type SalesAccess, type SalesStageName } from '@/lib/sales/access';
import { formatQuotationNumber } from '@/lib/sales/format';
import { decimalToFils, invoiceListLabel, invoiceListWhere, invoiceOpenBalance } from '@/lib/sales/invoicePosting';
import { historyOffset, historyRange, localTodayYmd, paymentStatus } from '@/lib/suppliers/supplierHistoryRules';
import { decimalToNumberOrZero } from '@/lib/utils/decimal';

type Db = PrismaClient | Prisma.TransactionClient;

export type CustomerHistoryRow = {
  type: CustomerSalesFilter | 'payment' | 'unpaid' | 'journal';
  id: string;
  occurredOn: string;
  reference: string;
  detail: string;
  amount: number | null;
  /** Still to be received on an invoice. Null where it does not apply. */
  openAmount: number | null;
  status: string;
  href: string | null;
  /** The posted invoice money is still to be received on. */
  receiveInvoiceId: string | null;
};

type Range = { from: string | null; to: string | null };

type ListInput = {
  companyId: string;
  customerId: string;
  range: Range;
  search: string | null;
  offset: number;
};

type RawPayment = {
  type: 'payment' | 'unpaid' | 'journal';
  id: string;
  occurred_on: string;
  reference: string;
  detail: string | null;
  amount: number | string | null;
  invoice_id: string | null;
  cheque_status: string | null;
  payment_void: boolean;
  /** An unpaid row whose invoice already has money received on it. */
  part_paid?: boolean;
};

const TAKE = CUSTOMER_HISTORY_PAGE_SIZE + 1;

function utcDay(ymd: string): Date {
  return new Date(`${ymd}T00:00:00.000Z`);
}

function dateOnlyFilter(range: Range): Prisma.DateTimeFilter | undefined {
  if (!range.from && !range.to) return undefined;
  return { ...(range.from ? { gte: utcDay(range.from) } : {}), ...(range.to ? { lte: utcDay(range.to) } : {}) };
}

/** Dubai is always four hours ahead of UTC, so a timestamp is compared with that day's own start and end. */
function timestampFilter(range: Range): Prisma.DateTimeFilter | undefined {
  if (!range.from && !range.to) return undefined;
  return {
    ...(range.from ? { gte: new Date(`${range.from}T00:00:00.000+04:00`) } : {}),
    ...(range.to ? { lte: new Date(`${range.to}T23:59:59.999+04:00`) } : {}),
  };
}

function unpaidDetail(invoiceDate: string, today: string): string {
  const days = Math.round((utcDay(today).getTime() - utcDay(invoiceDate).getTime()) / 86400000);
  return days > 0 ? `Invoice, ${days} day${days === 1 ? '' : 's'} old` : 'Invoice';
}

export function presentPaymentRow(raw: RawPayment, today: string = localTodayYmd()): CustomerHistoryRow {
  const amount = decimalToNumberOrZero(raw.amount);
  const base = { type: raw.type, id: raw.id, occurredOn: raw.occurred_on, openAmount: null };
  if (raw.type === 'journal') {
    return {
      ...base,
      reference: `Journal ${raw.reference}`,
      detail: raw.detail?.trim() || 'Manual entry',
      amount: Math.abs(amount),
      status: amount < 0 ? 'Manual credit' : 'Manual debit',
      href: null,
      receiveInvoiceId: null,
    };
  }
  const href = raw.invoice_id ? customerInvoiceHref(raw.invoice_id) : null;
  if (raw.type === 'unpaid') {
    return { ...base, reference: raw.reference, detail: unpaidDetail(raw.occurred_on, today), amount, status: raw.part_paid ? 'Part paid' : 'Unpaid', href, receiveInvoiceId: raw.invoice_id };
  }
  const cheque = raw.detail?.trim();
  return {
    ...base,
    reference: raw.reference,
    detail: cheque ? `Cheque ${cheque}` : 'Payment received',
    amount,
    status: paymentStatus({ voided: Boolean(raw.payment_void), chequeStatus: raw.cheque_status }),
    href,
    receiveInvoiceId: null,
  };
}

async function loadInvoices(db: Db, input: ListInput, scope: 'invoice' | 'proforma'): Promise<CustomerHistoryRow[]> {
  const search = input.search ? { contains: input.search, mode: 'insensitive' as const } : null;
  const rows = await db.salesInvoice.findMany({
    where: {
      companyId: input.companyId,
      customerId: input.customerId,
      invoiceDate: dateOnlyFilter(input.range),
      AND: [
        invoiceListWhere(scope),
        search
          ? {
              OR: [
                { invoiceNumber: search },
                { proformaNumber: search },
                { lpoNumber: search },
                { job: { jobNumber: search } },
                { jobs: { some: { job: { jobNumber: search } } } },
              ],
            }
          : {},
      ],
    },
    select: {
      id: true,
      invoiceNumber: true,
      proformaNumber: true,
      status: true,
      kind: true,
      invoiceDate: true,
      subtotal: true,
      vatAmount: true,
      lpoNumber: true,
      receivableAccountId: true,
      paymentJournalEntryId: true,
      job: { select: { jobNumber: true } },
      jobs: { orderBy: { sortOrder: 'asc' }, select: { job: { select: { jobNumber: true } } } },
      receipts: { select: { amount: true, voidedAt: true } },
      proformaInvoices: { where: { status: { not: 'VOID' } }, select: { id: true }, take: 1 },
    },
    orderBy: [{ invoiceDate: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }],
    skip: input.offset,
    take: TAKE,
  });
  return rows.map((row) => {
    const totalFils = decimalToFils(row.subtotal) + decimalToFils(row.vatAmount);
    const receiptPaidFils = row.receipts
      .filter((receipt) => !receipt.voidedAt)
      .reduce((sum, receipt) => sum + decimalToFils(receipt.amount), 0);
    const legacyPaid = Boolean(row.paymentJournalEntryId);
    const status = scope === 'proforma' && row.status !== 'DRAFT'
      // An older proforma that was converted in place is the invoice itself.
      ? 'Invoiced'
      : invoiceListLabel({
          status: row.status,
          receivableAccountId: row.receivableAccountId,
          totalFils,
          receiptPaidFils,
          legacyPaid,
          kind: row.kind,
          invoiced: row.proformaInvoices.length > 0,
        });
    const posted = scope === 'invoice' && row.status === 'ISSUED' && Boolean(row.receivableAccountId);
    const openFils = posted ? invoiceOpenBalance({ totalFils, receiptPaidFils, legacyPaid }).openFils : 0;
    const jobNumbers = row.jobs.length > 0 ? row.jobs.map((item) => item.job.jobNumber) : row.job ? [row.job.jobNumber] : [];
    const href = scope === 'invoice' ? customerInvoiceHref(row.id) : `/sales/proformas/form?id=${encodeURIComponent(row.id)}`;
    return {
      type: scope,
      id: row.id,
      occurredOn: row.invoiceDate.toISOString().slice(0, 10),
      reference: scope === 'proforma' ? row.proformaNumber ?? row.invoiceNumber : row.invoiceNumber,
      detail: [jobNumbers.join(', '), row.lpoNumber ? `LPO ${row.lpoNumber}` : ''].filter(Boolean).join(' · '),
      amount: totalFils / 100,
      openAmount: posted ? openFils / 100 : null,
      status,
      href,
      receiveInvoiceId: openFils > 0 ? row.id : null,
    };
  });
}

async function loadSalesRecords(db: Db, input: ListInput, access: SalesAccess): Promise<CustomerHistoryRow[]> {
  const search = input.search ? { contains: input.search, mode: 'insensitive' as const } : null;
  const stages = (['QUERY', 'QUOTATION', 'PURCHASE_ORDER'] satisfies SalesStageName[]).filter((stage) => canSeeStage(access, stage));
  const rows = await db.salesQuery.findMany({
    where: {
      companyId: input.companyId,
      customerId: input.customerId,
      stage: { in: stages },
      createdAt: timestampFilter(input.range),
      ...(search
        ? {
            OR: [
              { queryNumber: search },
              { quotationNumber: search },
              { poNumber: search },
              { projectLocation: search },
              { projectDescription: search },
            ],
          }
        : {}),
    },
    select: {
      id: true,
      stage: true,
      closure: true,
      queryNumber: true,
      quotationNumber: true,
      quotationRevision: true,
      poNumber: true,
      projectLocation: true,
      createdAt: true,
      acceptedOptionId: true,
      options: {
        orderBy: { sortOrder: 'asc' },
        select: { id: true, vatAmount: true, lines: { select: { lineTotal: true } } },
      },
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    skip: input.offset,
    take: TAKE,
  });
  return rows.map((row) => {
    // The accepted option, or the first one, as on the Quotations page.
    const option = row.options.find((item) => item.id === row.acceptedOptionId) ?? row.options[0];
    const amount = option
      ? option.lines.reduce((sum, line) => sum + Number(line.lineTotal), 0) + Number(option.vatAmount)
      : 0;
    return {
      type: 'quotation',
      id: row.id,
      occurredOn: row.createdAt.toISOString(),
      reference: row.quotationNumber ? formatQuotationNumber(row.quotationNumber, row.quotationRevision) : row.queryNumber,
      detail: [row.projectLocation, row.stage === 'PURCHASE_ORDER' && row.poNumber ? `PO ${row.poNumber}` : ''].filter(Boolean).join(' · '),
      amount: amount > 0 ? amount : null,
      openAmount: null,
      status: salesRecordStatus(row.stage, row.closure),
      href: salesRecordHref(row.stage, row.id),
      receiveInvoiceId: null,
    };
  });
}

async function loadPayments(db: Db, input: ListInput): Promise<CustomerHistoryRow[]> {
  const { companyId, customerId, search } = input;
  const { from, to } = input.range;
  const scope = await loadCustomerLedgerScope(db, { companyId, customerId });
  const theirs: Prisma.Sql[] = [];
  if (scope.ownIds.length > 0) theirs.push(Prisma.sql`line."accountId" IN (${Prisma.join(scope.ownIds)})`);
  if (scope.sharedIds.length > 0) {
    theirs.push(Prisma.sql`(line."accountId" IN (${Prisma.join(scope.sharedIds)}) AND (line."customerId" = ${customerId} OR (line."customerId" IS NULL AND line."accountId" IN (SELECT id FROM "LedgerAccount" WHERE "customerId" = ${customerId}))))`);
  }

  const parts: Prisma.Sql[] = [
    // One cheque can pay several invoices. It is saved on one receipt, and the others share its batch key.
    Prisma.sql`
      SELECT
        'payment' AS type,
        receipt.id AS id,
        to_char(receipt."receiptDate", 'YYYY-MM-DD') AS occurred_on,
        receipt."receiptDate" AS sort_on,
        invoice."invoiceNumber" AS reference,
        cheque."chequeNumber" AS detail,
        receipt.amount AS amount,
        invoice.id AS invoice_id,
        COALESCE(cheque.status::text, CASE WHEN receipt.method::text = 'CASH' THEN NULL ELSE receipt.method::text END) AS cheque_status,
        receipt."voidedAt" IS NOT NULL AS payment_void,
        FALSE AS part_paid
      FROM "SalesInvoiceReceipt" receipt
      JOIN "SalesInvoice" invoice ON invoice.id = receipt."invoiceId"
      LEFT JOIN LATERAL (
        SELECT ch."chequeNumber", ch.status
        FROM "CustomerCheque" ch
        LEFT JOIN "SalesInvoiceReceipt" owner ON owner.id = ch."receiptId"
        WHERE ch."companyId" = receipt."companyId"
          AND receipt.method::text = 'CHEQUE'
          AND (
            ch."receiptId" = receipt.id
            OR (receipt."batchKey" IS NOT NULL AND owner."batchKey" = receipt."batchKey")
          )
        ORDER BY (ch."receiptId" = receipt.id) DESC NULLS LAST
        LIMIT 1
      ) cheque ON TRUE
      WHERE invoice."companyId" = ${companyId}
        AND invoice."customerId" = ${customerId}
        AND (${from}::date IS NULL OR receipt."receiptDate" >= ${from}::date)
        AND (${to}::date IS NULL OR receipt."receiptDate" <= ${to}::date)
        AND (
          ${search}::text IS NULL
          OR invoice."invoiceNumber" ILIKE '%' || ${search} || '%'
          OR COALESCE(cheque."chequeNumber", '') ILIKE '%' || ${search} || '%'
        )
    `,
    // Older invoices were marked paid with one journal entry and have no receipt row.
    Prisma.sql`
      SELECT
        'payment' AS type,
        'paid:' || invoice.id AS id,
        to_char(entry."entryDate", 'YYYY-MM-DD') AS occurred_on,
        entry."entryDate" AS sort_on,
        invoice."invoiceNumber" AS reference,
        NULL::text AS detail,
        invoice.subtotal + invoice."vatAmount" AS amount,
        invoice.id AS invoice_id,
        NULL::text AS cheque_status,
        invoice.status::text = 'VOID' AS payment_void,
        FALSE AS part_paid
      FROM "SalesInvoice" invoice
      JOIN "JournalEntry" entry ON entry.id = invoice."paymentJournalEntryId"
      WHERE invoice."companyId" = ${companyId}
        AND invoice."customerId" = ${customerId}
        AND NOT EXISTS (SELECT 1 FROM "SalesInvoiceReceipt" receipt WHERE receipt."invoiceId" = invoice.id)
        AND (${from}::date IS NULL OR entry."entryDate" >= ${from}::date)
        AND (${to}::date IS NULL OR entry."entryDate" <= ${to}::date)
        AND (${search}::text IS NULL OR invoice."invoiceNumber" ILIKE '%' || ${search} || '%')
    `,
    // A posted invoice with money still to come. A partly paid invoice shows only what is left.
    Prisma.sql`
      SELECT
        'unpaid' AS type,
        'unpaid:' || invoice.id AS id,
        to_char(invoice."invoiceDate", 'YYYY-MM-DD') AS occurred_on,
        invoice."invoiceDate" AS sort_on,
        invoice."invoiceNumber" AS reference,
        NULL::text AS detail,
        invoice.subtotal + invoice."vatAmount" - COALESCE(received.total, 0) AS amount,
        invoice.id AS invoice_id,
        NULL::text AS cheque_status,
        FALSE AS payment_void,
        COALESCE(received.total, 0) > 0 AS part_paid
      FROM "SalesInvoice" invoice
      LEFT JOIN (
        SELECT "invoiceId", SUM(amount) AS total
        FROM "SalesInvoiceReceipt"
        WHERE "voidedAt" IS NULL
        GROUP BY "invoiceId"
      ) received ON received."invoiceId" = invoice.id
      WHERE invoice."companyId" = ${companyId}
        AND invoice."customerId" = ${customerId}
        AND invoice.status::text = 'ISSUED'
        AND invoice."receivableAccountId" IS NOT NULL
        AND invoice."paymentJournalEntryId" IS NULL
        AND invoice.subtotal + invoice."vatAmount" - COALESCE(received.total, 0) >= 0.01
        AND (${from}::date IS NULL OR invoice."invoiceDate" >= ${from}::date)
        AND (${to}::date IS NULL OR invoice."invoiceDate" <= ${to}::date)
        AND (${search}::text IS NULL OR invoice."invoiceNumber" ILIKE '%' || ${search} || '%')
    `,
  ];

  // A key with a colon was posted by an invoice, receipt or cheque, which this list already shows.
  if (theirs.length > 0) {
    parts.push(Prisma.sql`
      SELECT
        'journal' AS type,
        entry.id || ':' || line.id AS id,
        to_char(entry."entryDate", 'YYYY-MM-DD') AS occurred_on,
        entry."entryDate" AS sort_on,
        entry."entryNumber"::text AS reference,
        line.memo AS detail,
        line.debit - line.credit AS amount,
        NULL::text AS invoice_id,
        NULL::text AS cheque_status,
        FALSE AS payment_void,
        FALSE AS part_paid
      FROM "JournalLine" line
      JOIN "JournalEntry" entry ON entry.id = line."journalEntryId"
      WHERE line."companyId" = ${companyId}
        AND entry.status::text = 'SAVED'
        AND position(':' in COALESCE(entry."idempotencyKey", '')) = 0
        AND (${Prisma.join(theirs, ' OR ')})
        AND (${from}::date IS NULL OR entry."entryDate" >= ${from}::date)
        AND (${to}::date IS NULL OR entry."entryDate" <= ${to}::date)
        AND (
          ${search}::text IS NULL
          OR ('Journal ' || entry."entryNumber"::text) ILIKE '%' || ${search} || '%'
          OR COALESCE(line.memo, '') ILIKE '%' || ${search} || '%'
        )
    `);
  }

  const rows = await db.$queryRaw<RawPayment[]>(Prisma.sql`
    SELECT type, id, occurred_on, reference, detail, amount, invoice_id, cheque_status, payment_void, part_paid
    FROM (${Prisma.join(parts, ' UNION ALL ')}) AS history
    ORDER BY sort_on DESC, type ASC, id ASC
    LIMIT ${TAKE} OFFSET ${input.offset}
  `);
  const today = localTodayYmd();
  return rows.map((row) => presentPaymentRow(row, today));
}

export async function loadCustomerHistory(
  db: Db,
  input: {
    companyId: string;
    customerId: string;
    access: SalesAccess;
    canManageAccounting: boolean;
    searchParams: URLSearchParams;
  },
): Promise<{ ok: true; rows: CustomerHistoryRow[]; hasMore: boolean } | { ok: false; error: string; status: number }> {
  const params = input.searchParams;
  const type = parseCustomerHistoryType(params.get('type'));
  if (!type) return { ok: false, error: 'Unknown history type.', status: 400 };
  if (!canViewCustomerHistory(type, input.access, input.canManageAccounting)) return { ok: false, error: 'Forbidden', status: 403 };
  const range = historyRange({
    all: params.get('all') === '1',
    from: params.get('from'),
    to: params.get('to'),
    today: localTodayYmd(),
  });
  if (!range.ok) return { ok: false, error: range.error, status: 400 };

  const list: ListInput = {
    companyId: input.companyId,
    customerId: input.customerId,
    range,
    search: params.get('q')?.trim() || null,
    offset: historyOffset(params.get('offset')),
  };
  const rows = type === 'payment'
    ? await loadPayments(db, list)
    : type === 'quotation'
      ? await loadSalesRecords(db, list, input.access)
      : await loadInvoices(db, list, type);
  return { ok: true, rows: rows.slice(0, CUSTOMER_HISTORY_PAGE_SIZE), hasMore: rows.length > CUSTOMER_HISTORY_PAGE_SIZE };
}
