import { Prisma, type PrismaClient } from '@prisma/client';

import { lpoReceiveStatesForSupplier, type LpoReceiveState } from '@/lib/stock/localPurchaseOrderService';
import { decimalToNumberOrZero } from '@/lib/utils/decimal';
import {
  SUPPLIER_HISTORY_PAGE_SIZE,
  SUPPLIER_HISTORY_SHOW_SUBCONTRACT,
  historyFilterTypes,
  historyOffset,
  historyRange,
  historyType,
  localDayEnd,
  localDayStart,
  localTodayYmd,
  paymentStatus,
  receiptStatus,
  transitStatusLabel,
  type SupplierHistoryType,
} from '@/lib/suppliers/supplierHistoryRules';
import { loadSupplierLedgerScope } from '@/lib/suppliers/supplierLedger';

type Db = PrismaClient | Prisma.TransactionClient;

export type SupplierHistoryRow = {
  type: SupplierHistoryType;
  id: string;
  occurredOn: string;
  reference: string;
  detail: string;
  amount: number | null;
  status: string;
  href: string;
  payHref: string | null;
};

type RawHistory = {
  type: string;
  id: string;
  occurred_on: string;
  reference: string;
  detail: string | null;
  cancelled: boolean;
  live_count: number | string;
  void_count: number | string;
  live_total: number | string | null;
  paid: number | string | null;
  cost_total: number | string | null;
  amount: number | string | null;
  cheque_status: string | null;
  payment_void: boolean;
  transit_status: string | null;
};

function num(value: number | string | null | undefined): number {
  if (value == null) return 0;
  return decimalToNumberOrZero(value);
}

function payHref(receiptNumber: string): string {
  return `/accounting/pay-bill?receipt=${encodeURIComponent(receiptNumber)}`;
}

const LPO_STATE_LABEL: Record<LpoReceiveState, string> = {
  unprocessed: 'Ordered',
  part_received: 'Partially received',
  processed: 'Received',
};

export function presentHistoryRow(raw: RawHistory, lpoStates?: Map<string, LpoReceiveState>): SupplierHistoryRow {
  const type = raw.type as SupplierHistoryType;
  const reference = raw.reference ?? '';
  if (type === 'lpo') {
    const lpoState = lpoStates?.get(raw.id);
    return {
      type,
      id: raw.id,
      occurredOn: raw.occurred_on,
      reference,
      detail: raw.detail?.trim() || 'Local purchase order',
      amount: num(raw.amount),
      status: lpoState ? LPO_STATE_LABEL[lpoState] : 'Ordered',
      href: `/stock/local-purchase-orders?view=${encodeURIComponent(raw.id)}`,
      payHref: null,
    };
  }
  if (type === 'receipt') {
    const liveCount = num(raw.live_count);
    const status = receiptStatus({
      cancelled: Boolean(raw.cancelled),
      liveCount,
      voidCount: num(raw.void_count),
      liveTotal: num(raw.live_total),
      paid: num(raw.paid),
    });
    const orphan = raw.id.startsWith('bill:');
    return {
      type,
      id: raw.id,
      occurredOn: raw.occurred_on,
      reference,
      detail: raw.detail?.trim() || (orphan ? 'Bill' : 'Goods receipt'),
      amount: liveCount > 0 ? num(raw.live_total) : num(raw.cost_total ?? raw.amount),
      status,
      href: orphan ? payHref(reference) : `/stock/goods-receipt/receive?edit=${encodeURIComponent(reference)}`,
      payHref: status === 'Open' ? payHref(reference) : null,
    };
  }
  if (type === 'unpaid') {
    return {
      type,
      id: raw.id,
      occurredOn: raw.occurred_on,
      reference,
      detail: raw.detail?.trim() || 'Bill',
      amount: num(raw.amount),
      status: num(raw.paid) > 0 ? 'Part paid' : 'Unpaid',
      href: payHref(reference),
      payHref: payHref(reference),
    };
  }
  if (type === 'journal') {
    // A credit raises what is owed to the supplier, a debit lowers it.
    const amount = num(raw.amount);
    return {
      type,
      id: raw.id,
      occurredOn: raw.occurred_on,
      reference: `Journal ${reference}`,
      detail: raw.detail?.trim() || 'Manual journal entry',
      amount: Math.abs(amount),
      status: amount < 0 ? 'Manual debit' : 'Manual credit',
      href: `/accounting/journal?id=${encodeURIComponent(raw.id.split(':')[0])}`,
      payHref: null,
    };
  }
  if (type === 'payment') {
    return {
      type,
      id: raw.id,
      occurredOn: raw.occurred_on,
      reference,
      detail: raw.detail?.trim() || 'Payment',
      amount: num(raw.amount),
      status: paymentStatus({ voided: Boolean(raw.payment_void), chequeStatus: raw.cheque_status }),
      href: payHref(reference),
      payHref: null,
    };
  }
  return {
    type: 'subcontract',
    id: raw.id,
    occurredOn: raw.occurred_on,
    reference,
    detail: 'Subcontract',
    amount: null,
    status: transitStatusLabel(raw.transit_status),
    href: `/stock/dispatch/delivery-note?deliveryNoteId=${encodeURIComponent(raw.id)}`,
    payHref: null,
  };
}

export async function loadSupplierHistory(
  db: Db,
  input: {
    companyId: string;
    supplierId: string;
    supplierName: string;
    searchParams: URLSearchParams;
    now?: Date;
  },
): Promise<{ ok: true; rows: SupplierHistoryRow[]; hasMore: boolean } | { ok: false; error: string; status: number }> {
  const range = historyRange({
    all: input.searchParams.get('all') === '1',
    from: input.searchParams.get('from'),
    to: input.searchParams.get('to'),
    today: localTodayYmd(input.now ?? new Date()),
  });
  if (!range.ok) return { ok: false, error: range.error, status: 400 };
  const typeResult = historyType(input.searchParams.get('type'));
  if (!typeResult.ok) return { ok: false, error: typeResult.error, status: 400 };

  const offset = historyOffset(input.searchParams.get('offset'));
  const search = input.searchParams.get('q')?.trim() || null;
  const fromStart = range.from ? localDayStart(range.from) : null;
  const toEnd = range.to ? localDayEnd(range.to) : null;
  const fromYmd = range.from;
  const toYmd = range.to;
  const { companyId, supplierId, supplierName } = input;
  const types = historyFilterTypes(typeResult.type);
  const parts: Prisma.Sql[] = [];

  // A fully received LPO is already shown through its goods receipts, so the LPO row
  // itself is left out. A partly received LPO stays, since part of it is still due.
  const lpoStates = types.has('lpo') ? await lpoReceiveStatesForSupplier(companyId, supplierId) : new Map<string, LpoReceiveState>();
  const receivedLpoIds = [...lpoStates].filter(([, state]) => state === 'processed').map(([id]) => id);

  if (types.has('lpo')) {
    parts.push(Prisma.sql`
      SELECT
        'lpo' AS type,
        lpo.id AS id,
        to_char(lpo."orderDate" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS occurred_on,
        lpo."orderDate" AS sort_at,
        lpo."lpoNumber" AS reference,
        (SELECT COUNT(*)::text FROM "LocalPurchaseOrderLine" line WHERE line."localPurchaseOrderId" = lpo.id) || ' lines' AS detail,
        FALSE AS cancelled,
        0::int AS live_count,
        0::int AS void_count,
        NULL::numeric AS live_total,
        NULL::numeric AS paid,
        NULL::numeric AS cost_total,
        (
          COALESCE((
            SELECT SUM(line.quantity * line."unitCost")
            FROM "LocalPurchaseOrderLine" line
            WHERE line."localPurchaseOrderId" = lpo.id
          ), 0)
          + CASE WHEN lpo."includeTax" THEN COALESCE(lpo."taxAmount", 0) ELSE 0 END
        ) AS amount,
        NULL::text AS cheque_status,
        FALSE AS payment_void,
        NULL::text AS transit_status
      FROM "LocalPurchaseOrder" lpo
      WHERE lpo."companyId" = ${companyId}
        AND lpo."supplierId" = ${supplierId}
        AND NOT lpo."isDraft"
        AND (${fromStart}::timestamptz IS NULL OR lpo."orderDate" >= ${fromStart})
        AND (${toEnd}::timestamptz IS NULL OR lpo."orderDate" <= ${toEnd})
        AND (${search}::text IS NULL OR lpo."lpoNumber" ILIKE '%' || ${search} || '%')
        ${receivedLpoIds.length > 0 ? Prisma.sql`AND lpo.id NOT IN (${Prisma.join(receivedLpoIds)})` : Prisma.empty}
    `);
  }

  if (types.has('receipt')) {
    parts.push(Prisma.sql`
      SELECT
        'receipt' AS type,
        'receipt:' || g."receiptNumber" AS id,
        to_char(MIN(g."receivedDate") AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS occurred_on,
        MIN(g."receivedDate") AS sort_at,
        g."receiptNumber" AS reference,
        COALESCE(MAX(bills.invoice), '') AS detail,
        bool_or(position('[RECEIPT_CANCELLED_AT:' in coalesce(g.notes, '')) > 0) AS cancelled,
        COALESCE(MAX(bills.live_count), 0)::int AS live_count,
        COALESCE(MAX(bills.void_count), 0)::int AS void_count,
        MAX(bills.live_total) AS live_total,
        MAX(bills.paid) AS paid,
        SUM(g."totalCost") AS cost_total,
        NULL::numeric AS amount,
        NULL::text AS cheque_status,
        FALSE AS payment_void,
        NULL::text AS transit_status
      FROM "StockBatch" g
      LEFT JOIN (
        SELECT
          sb."receiptNumber" AS receipt_number,
          COUNT(*) FILTER (WHERE sb."voidedAt" IS NULL)::int AS live_count,
          COUNT(*) FILTER (WHERE sb."voidedAt" IS NOT NULL)::int AS void_count,
          SUM(CASE WHEN sb."voidedAt" IS NULL THEN sb.total ELSE 0 END) AS live_total,
          COALESCE(SUM(CASE WHEN sb."voidedAt" IS NULL THEN pay.paid ELSE 0 END), 0) AS paid,
          MAX(sb."supplierInvoiceNumber") FILTER (WHERE sb."voidedAt" IS NULL) AS invoice
        FROM "SupplierBill" sb
        LEFT JOIN (
          SELECT "billId", SUM(CASE WHEN "voidedAt" IS NULL THEN amount ELSE 0 END) AS paid
          FROM "SupplierPayment"
          GROUP BY "billId"
        ) pay ON pay."billId" = sb.id
        WHERE sb."companyId" = ${companyId} AND sb."supplierId" = ${supplierId}
        GROUP BY sb."receiptNumber"
      ) bills ON bills.receipt_number = g."receiptNumber"
      WHERE g."companyId" = ${companyId}
        AND g."receiptNumber" IS NOT NULL
        AND btrim(g."receiptNumber") <> ''
        AND (
          g."supplierId" = ${supplierId}
          OR (g."supplierId" IS NULL AND g."supplier" = ${supplierName})
        )
      GROUP BY g."receiptNumber"
      HAVING (${fromStart}::timestamptz IS NULL OR MIN(g."receivedDate") >= ${fromStart})
        AND (${toEnd}::timestamptz IS NULL OR MIN(g."receivedDate") <= ${toEnd})
        AND (
          ${search}::text IS NULL
          OR g."receiptNumber" ILIKE '%' || ${search} || '%'
          OR COALESCE(MAX(bills.invoice), '') ILIKE '%' || ${search} || '%'
        )
    `);

    parts.push(Prisma.sql`
      SELECT
        'receipt' AS type,
        'bill:' || sb.id AS id,
        to_char(sb."billDate", 'YYYY-MM-DD') AS occurred_on,
        sb."billDate"::timestamp AT TIME ZONE 'UTC' AS sort_at,
        sb."receiptNumber" AS reference,
        COALESCE(sb."supplierInvoiceNumber", '') AS detail,
        FALSE AS cancelled,
        CASE WHEN sb."voidedAt" IS NULL THEN 1 ELSE 0 END AS live_count,
        CASE WHEN sb."voidedAt" IS NULL THEN 0 ELSE 1 END AS void_count,
        CASE WHEN sb."voidedAt" IS NULL THEN sb.total ELSE 0 END AS live_total,
        COALESCE(pay.paid, 0) AS paid,
        CASE WHEN sb."voidedAt" IS NULL THEN sb.total ELSE 0 END AS cost_total,
        NULL::numeric AS amount,
        NULL::text AS cheque_status,
        FALSE AS payment_void,
        NULL::text AS transit_status
      FROM "SupplierBill" sb
      LEFT JOIN (
        SELECT "billId", SUM(CASE WHEN "voidedAt" IS NULL THEN amount ELSE 0 END) AS paid
        FROM "SupplierPayment"
        GROUP BY "billId"
      ) pay ON pay."billId" = sb.id
      WHERE sb."companyId" = ${companyId}
        AND sb."supplierId" = ${supplierId}
        AND NOT EXISTS (
          SELECT 1
          FROM "StockBatch" b
          WHERE b."companyId" = sb."companyId"
            AND b."receiptNumber" = sb."receiptNumber"
            AND btrim(COALESCE(b."receiptNumber", '')) <> ''
            AND (
              b."supplierId" = ${supplierId}
              OR (b."supplierId" IS NULL AND b."supplier" = ${supplierName})
            )
        )
        AND (${fromYmd}::date IS NULL OR sb."billDate" >= ${fromYmd}::date)
        AND (${toYmd}::date IS NULL OR sb."billDate" <= ${toYmd}::date)
        AND (
          ${search}::text IS NULL
          OR sb."receiptNumber" ILIKE '%' || ${search} || '%'
          OR COALESCE(sb."supplierInvoiceNumber", '') ILIKE '%' || ${search} || '%'
        )
    `);
  }

  if (types.has('payment')) {
    parts.push(Prisma.sql`
      SELECT
        'payment' AS type,
        p.id AS id,
        to_char(p."paymentDate", 'YYYY-MM-DD') AS occurred_on,
        p."paymentDate"::timestamp AT TIME ZONE 'UTC' AS sort_at,
        sb."receiptNumber" AS reference,
        COALESCE(ch."chequeNumber", '') AS detail,
        FALSE AS cancelled,
        0::int AS live_count,
        0::int AS void_count,
        NULL::numeric AS live_total,
        NULL::numeric AS paid,
        NULL::numeric AS cost_total,
        p.amount AS amount,
        COALESCE(ch.status::text, CASE WHEN p.method::text = 'DEPOSIT' THEN 'DEPOSIT' END) AS cheque_status,
        p."voidedAt" IS NOT NULL AS payment_void,
        NULL::text AS transit_status
      FROM "SupplierPayment" p
      JOIN "SupplierBill" sb ON sb.id = p."billId"
      LEFT JOIN LATERAL (
        -- One cheque can pay several bills. It is saved on one of their payments and shared by the batch.
        SELECT cheque."chequeNumber", cheque.status
        FROM "SupplierCheque" cheque
        JOIN "SupplierPayment" owner ON owner.id = cheque."paymentId"
        WHERE cheque."companyId" = p."companyId"
          AND p.method::text = 'CHEQUE'
          AND (
            cheque."paymentId" = p.id
            OR (p."batchKey" IS NOT NULL AND owner."batchKey" = p."batchKey")
          )
        ORDER BY (cheque."paymentId" = p.id) DESC
        LIMIT 1
      ) ch ON TRUE
      WHERE sb."companyId" = ${companyId}
        AND sb."supplierId" = ${supplierId}
        AND (${fromYmd}::date IS NULL OR p."paymentDate" >= ${fromYmd}::date)
        AND (${toYmd}::date IS NULL OR p."paymentDate" <= ${toYmd}::date)
        AND (
          ${search}::text IS NULL
          OR sb."receiptNumber" ILIKE '%' || ${search} || '%'
          OR COALESCE(ch."chequeNumber", '') ILIKE '%' || ${search} || '%'
        )
    `);
  }

  if (types.has('unpaid')) {
    // A live bill with money still owed. A partly paid bill shows only what is left to pay.
    parts.push(Prisma.sql`
      SELECT
        'unpaid' AS type,
        'unpaid:' || sb.id AS id,
        to_char(sb."billDate", 'YYYY-MM-DD') AS occurred_on,
        sb."billDate"::timestamp AT TIME ZONE 'UTC' AS sort_at,
        sb."receiptNumber" AS reference,
        COALESCE(sb."supplierInvoiceNumber", '') AS detail,
        FALSE AS cancelled,
        0::int AS live_count,
        0::int AS void_count,
        NULL::numeric AS live_total,
        COALESCE(pay.paid, 0) AS paid,
        NULL::numeric AS cost_total,
        sb.total - COALESCE(pay.paid, 0) AS amount,
        NULL::text AS cheque_status,
        FALSE AS payment_void,
        NULL::text AS transit_status
      FROM "SupplierBill" sb
      LEFT JOIN (
        SELECT "billId", SUM(CASE WHEN "voidedAt" IS NULL THEN amount ELSE 0 END) AS paid
        FROM "SupplierPayment"
        GROUP BY "billId"
      ) pay ON pay."billId" = sb.id
      WHERE sb."companyId" = ${companyId}
        AND sb."supplierId" = ${supplierId}
        AND sb."voidedAt" IS NULL
        AND sb.total - COALESCE(pay.paid, 0) >= 0.01
        AND (${fromYmd}::date IS NULL OR sb."billDate" >= ${fromYmd}::date)
        AND (${toYmd}::date IS NULL OR sb."billDate" <= ${toYmd}::date)
        AND (
          ${search}::text IS NULL
          OR sb."receiptNumber" ILIKE '%' || ${search} || '%'
          OR COALESCE(sb."supplierInvoiceNumber", '') ILIKE '%' || ${search} || '%'
        )
    `);
  }

  if (types.has('journal')) {
    const scope = await loadSupplierLedgerScope(db, { companyId, supplierId });
    const theirs: Prisma.Sql[] = [];
    if (scope.ownIds.length > 0) theirs.push(Prisma.sql`line."accountId" IN (${Prisma.join(scope.ownIds)})`);
    if (scope.sharedIds.length > 0) {
      theirs.push(Prisma.sql`(line."accountId" IN (${Prisma.join(scope.sharedIds)}) AND (line."supplierId" = ${supplierId} OR (line."supplierId" IS NULL AND line."accountId" IN (SELECT id FROM "LedgerAccount" WHERE "supplierId" = ${supplierId}))))`);
    }
    // A key with a colon was posted by a bill, payment or cheque, which this list already shows.
    if (theirs.length > 0) {
      parts.push(Prisma.sql`
        SELECT
          'journal' AS type,
          entry.id || ':' || line.id AS id,
          to_char(entry."entryDate", 'YYYY-MM-DD') AS occurred_on,
          entry."entryDate"::timestamp AT TIME ZONE 'UTC' AS sort_at,
          entry."entryNumber"::text AS reference,
          COALESCE(line.memo, '') AS detail,
          FALSE AS cancelled,
          0::int AS live_count,
          0::int AS void_count,
          NULL::numeric AS live_total,
          NULL::numeric AS paid,
          NULL::numeric AS cost_total,
          line.credit - line.debit AS amount,
          NULL::text AS cheque_status,
          FALSE AS payment_void,
          NULL::text AS transit_status
        FROM "JournalLine" line
        JOIN "JournalEntry" entry ON entry.id = line."journalEntryId"
        WHERE line."companyId" = ${companyId}
          AND entry.status = 'SAVED'::"JournalEntryStatus"
          AND position(':' in COALESCE(entry."idempotencyKey", '')) = 0
          AND (${Prisma.join(theirs, ' OR ')})
          AND (${fromYmd}::date IS NULL OR entry."entryDate" >= ${fromYmd}::date)
          AND (${toYmd}::date IS NULL OR entry."entryDate" <= ${toYmd}::date)
          AND (
            ${search}::text IS NULL
            OR ('Journal ' || entry."entryNumber"::text) ILIKE '%' || ${search} || '%'
            OR COALESCE(line.memo, '') ILIKE '%' || ${search} || '%'
          )
      `);
    }
  }

  if (SUPPLIER_HISTORY_SHOW_SUBCONTRACT && types.has('subcontract')) {
    parts.push(Prisma.sql`
      SELECT
        'subcontract' AS type,
        dn.id AS id,
        to_char(dn.date AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS occurred_on,
        dn.date AS sort_at,
        dn.number::text AS reference,
        '' AS detail,
        FALSE AS cancelled,
        0::int AS live_count,
        0::int AS void_count,
        NULL::numeric AS live_total,
        NULL::numeric AS paid,
        NULL::numeric AS cost_total,
        NULL::numeric AS amount,
        NULL::text AS cheque_status,
        FALSE AS payment_void,
        dn."transitStatus"::text AS transit_status
      FROM "DeliveryNote" dn
      WHERE dn."companyId" = ${companyId}
        AND dn."supplierId" = ${supplierId}
        AND dn."deliveryType" = 'SUBCONTRACT'::"DeliveryNoteType"
        AND (${fromStart}::timestamptz IS NULL OR dn.date >= ${fromStart})
        AND (${toEnd}::timestamptz IS NULL OR dn.date <= ${toEnd})
        AND (${search}::text IS NULL OR dn.number::text ILIKE '%' || ${search} || '%')
    `);
  }

  const limit = SUPPLIER_HISTORY_PAGE_SIZE + 1;
  const union = Prisma.join(parts, ' UNION ALL ');
  const raw = await db.$queryRaw<RawHistory[]>(Prisma.sql`
    SELECT type, id, occurred_on, reference, detail, cancelled, live_count, void_count, live_total, paid, cost_total, amount, cheque_status, payment_void, transit_status
    FROM (${union}) AS history
    ORDER BY sort_at DESC NULLS LAST, type ASC, id ASC
    LIMIT ${limit} OFFSET ${offset}
  `);
  const hasMore = raw.length > SUPPLIER_HISTORY_PAGE_SIZE;
  return {
    ok: true,
    rows: raw.slice(0, SUPPLIER_HISTORY_PAGE_SIZE).map((row) => presentHistoryRow(row, lpoStates)),
    hasMore,
  };
}
