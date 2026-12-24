import type { Prisma, PrismaClient } from '@prisma/client';

import { epsilonToFils } from '@/lib/accounting/vatRate';
import { invoiceOpenBalance } from '@/lib/sales/invoicePosting';
import { MANUAL_JOURNAL_WHERE } from '@/lib/suppliers/supplierLedger';
import { decimalToNumberOrZero } from '@/lib/utils/decimal';

type Db = PrismaClient | Prisma.TransactionClient;

export type CustomerLedgerScope = {
  /** Ledgers only this customer uses. Everything posted there is theirs. */
  ownIds: string[];
  /** Ledgers other customers use too. Theirs are the lines linked to them, and the unlinked ones when the ledger was made for them. */
  sharedIds: string[];
};

export type CustomerReceivable = {
  /** Everything the customer owes: unpaid invoices and manual journal entries. */
  receivableFils: number;
  unpaidInvoicesFils: number;
  /** What journal entries outside invoices and receipts add to, or take off, the unpaid invoices. */
  otherEntriesFils: number;
};

/** A manual journal line on a receivable ledger. A customer can also be named on other accounts, which owe nothing. */
const MANUAL_RECEIVABLE_LINE = {
  account: { accountType: { systemKey: 'accounts_receivable' } },
  journalEntry: MANUAL_JOURNAL_WHERE,
} satisfies Prisma.JournalLineWhereInput;

type PostedInvoice = {
  receivableAccountId: string | null;
  subtotal: unknown;
  vatAmount: unknown;
  paymentJournalEntryId: string | null;
  receipts: Array<{ amount: unknown; voidedAt: Date | string | null }>;
};

function amountFils(value: unknown): number {
  return Math.round(decimalToNumberOrZero(value as Parameters<typeof decimalToNumberOrZero>[0]) * 100);
}

/** Open balance by the same rule as the Invoices page. */
export function openInvoicesFils(invoices: PostedInvoice[]): number {
  return invoices.reduce((sum, invoice) => {
    const receiptPaidFils = invoice.receipts
      .filter((receipt) => !receipt.voidedAt)
      .reduce((paid, receipt) => paid + amountFils(receipt.amount), 0);
    return sum + invoiceOpenBalance({
      totalFils: amountFils(invoice.subtotal) + amountFils(invoice.vatAmount),
      receiptPaidFils,
      legacyPaid: Boolean(invoice.paymentJournalEntryId),
    }).openFils;
  }, 0);
}

export function splitCustomerReceivable(input: {
  scope: CustomerLedgerScope;
  /** Debit less credit on the ledgers only this customer uses. */
  ownLedgerFils: number;
  /** Debit less credit of the manual lines that are this customer's on shared ledgers. */
  sharedManualFils: number;
  invoices: PostedInvoice[];
}): CustomerReceivable {
  const own = new Set(input.scope.ownIds);
  const unpaidInvoicesFils = openInvoicesFils(input.invoices);
  const unpaidOnSharedFils = openInvoicesFils(
    input.invoices.filter((invoice) => !invoice.receivableAccountId || !own.has(invoice.receivableAccountId)),
  );
  const receivableFils = input.ownLedgerFils + unpaidOnSharedFils + input.sharedManualFils;
  return { receivableFils, unpaidInvoicesFils, otherEntriesFils: receivableFils - unpaidInvoicesFils };
}

/**
 * The receivable ledgers a customer has entries on: the one in use, their own one, and any an earlier
 * invoice or a manual journal line for them used.
 */
export async function loadCustomerLedgerScope(
  db: Db,
  input: { companyId: string; customerId: string },
): Promise<CustomerLedgerScope> {
  const { companyId, customerId } = input;
  const [customer, owned, invoiced, linked] = await Promise.all([
    db.customer.findFirst({ where: { id: customerId, companyId }, select: { receivableAccountId: true } }),
    db.ledgerAccount.findMany({ where: { companyId, customerId }, select: { id: true } }),
    db.salesInvoice.findMany({
      where: { companyId, customerId, receivableAccountId: { not: null } },
      select: { receivableAccountId: true },
      distinct: ['receivableAccountId'],
    }),
    db.journalLine.findMany({
      where: { companyId, customerId, ...MANUAL_RECEIVABLE_LINE },
      select: { accountId: true },
      distinct: ['accountId'],
    }),
  ]);
  const ids = [...new Set([
    customer?.receivableAccountId,
    ...owned.map((row) => row.id),
    ...invoiced.map((row) => row.receivableAccountId),
    ...linked.map((row) => row.accountId),
  ].filter((id): id is string => Boolean(id)))];
  if (ids.length === 0) return { ownIds: [], sharedIds: [] };
  const [otherPointers, otherOwners, otherInvoices, otherLines] = await Promise.all([
    db.customer.findMany({
      where: { companyId, id: { not: customerId }, receivableAccountId: { in: ids } },
      select: { receivableAccountId: true },
    }),
    db.ledgerAccount.findMany({
      where: { companyId, id: { in: ids }, AND: [{ customerId: { not: null } }, { customerId: { not: customerId } }] },
      select: { id: true },
    }),
    db.salesInvoice.findMany({
      where: { companyId, customerId: { not: customerId }, receivableAccountId: { in: ids } },
      select: { receivableAccountId: true },
      distinct: ['receivableAccountId'],
    }),
    db.journalLine.findMany({
      where: { companyId, accountId: { in: ids }, AND: [{ customerId: { not: null } }, { customerId: { not: customerId } }], ...MANUAL_RECEIVABLE_LINE },
      select: { accountId: true },
      distinct: ['accountId'],
    }),
  ]);
  const shared = new Set([
    ...otherPointers.map((row) => row.receivableAccountId),
    ...otherOwners.map((row) => row.id),
    ...otherInvoices.map((row) => row.receivableAccountId),
    ...otherLines.map((row) => row.accountId),
  ]);
  return {
    ownIds: ids.filter((id) => !shared.has(id)),
    sharedIds: ids.filter((id) => shared.has(id)),
  };
}

async function debitLessCreditFils(db: Db, where: Prisma.JournalLineWhereInput): Promise<number> {
  const sum = await db.journalLine.aggregate({ where, _sum: { debit: true, credit: true } });
  return epsilonToFils(decimalToNumberOrZero(sum._sum.debit)) - epsilonToFils(decimalToNumberOrZero(sum._sum.credit));
}

/** What a customer owes, read from the ledger so a manual journal entry counts too. */
export async function loadCustomerReceivable(
  db: Db,
  input: { companyId: string; customerId: string },
): Promise<CustomerReceivable> {
  const { companyId, customerId } = input;
  const [scope, invoices] = await Promise.all([
    loadCustomerLedgerScope(db, { companyId, customerId }),
    // Older invoices without a receivable ledger were never posted, so they owe nothing here.
    db.salesInvoice.findMany({
      where: { companyId, customerId, status: 'ISSUED', receivableAccountId: { not: null } },
      select: {
        receivableAccountId: true,
        subtotal: true,
        vatAmount: true,
        paymentJournalEntryId: true,
        receipts: { select: { amount: true, voidedAt: true } },
      },
    }),
  ]);
  const [ownLedgerFils, sharedManualFils] = await Promise.all([
    scope.ownIds.length > 0
      ? debitLessCreditFils(db, { companyId, accountId: { in: scope.ownIds }, journalEntry: { status: 'SAVED' } })
      : 0,
    scope.sharedIds.length > 0
      ? debitLessCreditFils(db, {
          companyId,
          accountId: { in: scope.sharedIds },
          // A line without a customer belongs to the customer the ledger was made for.
          OR: [{ customerId }, { customerId: null, account: { customerId } }],
          journalEntry: MANUAL_JOURNAL_WHERE,
        })
      : 0,
  ]);
  return splitCustomerReceivable({ scope, ownLedgerFils, sharedManualFils, invoices });
}

/** Open receivable of many customers at once, for the customer list. The same rule as loadCustomerReceivable. */
export async function loadReceivablesForCustomers(
  db: Db,
  companyId: string,
  customers: Array<{ id: string }>,
): Promise<Map<string, number>> {
  const ids = customers.map((customer) => customer.id);
  if (ids.length === 0) return new Map();
  const [pointers, owned, invoiced, linked] = await Promise.all([
    db.customer.findMany({ where: { companyId, receivableAccountId: { not: null } }, select: { id: true, receivableAccountId: true } }),
    db.ledgerAccount.findMany({ where: { companyId, customerId: { not: null } }, select: { id: true, customerId: true } }),
    db.salesInvoice.groupBy({ by: ['customerId', 'receivableAccountId'], where: { companyId, receivableAccountId: { not: null } } }),
    db.journalLine.groupBy({ by: ['customerId', 'accountId'], where: { companyId, customerId: { not: null }, ...MANUAL_RECEIVABLE_LINE } }),
  ]);
  const scopes = customerLedgerScopes([
    ...pointers.map((row) => ({ customerId: row.id, accountId: row.receivableAccountId })),
    ...owned.map((row) => ({ customerId: row.customerId, accountId: row.id })),
    ...invoiced.map((row) => ({ customerId: row.customerId, accountId: row.receivableAccountId })),
    ...linked,
  ]);
  const madeFor = new Map(owned.map((row) => [row.id, row.customerId]));
  const scopeOf = (id: string) => scopes.get(id) ?? { ownIds: [], sharedIds: [] };
  const ownIds = ids.flatMap((id) => scopeOf(id).ownIds);
  const sharedIds = [...new Set(ids.flatMap((id) => scopeOf(id).sharedIds))];
  const [ownSums, sharedSums, sharedInvoices] = await Promise.all([
    ownIds.length > 0
      ? db.journalLine.groupBy({
          by: ['accountId'],
          where: { companyId, accountId: { in: ownIds }, journalEntry: { status: 'SAVED' } },
          _sum: { debit: true, credit: true },
        })
      : [],
    sharedIds.length > 0
      ? db.journalLine.groupBy({
          by: ['accountId', 'customerId'],
          where: { companyId, accountId: { in: sharedIds }, OR: [{ customerId: { in: ids } }, { customerId: null }], journalEntry: MANUAL_JOURNAL_WHERE },
          _sum: { debit: true, credit: true },
        })
      : [],
    sharedIds.length > 0
      ? db.salesInvoice.findMany({
          where: { companyId, customerId: { in: ids }, status: 'ISSUED', receivableAccountId: { in: sharedIds } },
          select: {
            customerId: true,
            receivableAccountId: true,
            subtotal: true,
            vatAmount: true,
            paymentJournalEntryId: true,
            receipts: { select: { amount: true, voidedAt: true } },
          },
        })
      : [],
  ]);
  const netFils = (row: { _sum: { debit: unknown; credit: unknown } }) =>
    epsilonToFils(decimalToNumberOrZero(row._sum.debit as Parameters<typeof decimalToNumberOrZero>[0]))
    - epsilonToFils(decimalToNumberOrZero(row._sum.credit as Parameters<typeof decimalToNumberOrZero>[0]));
  return new Map(customers.map((customer) => {
    const scope = scopeOf(customer.id);
    return [customer.id, splitCustomerReceivable({
      scope,
      ownLedgerFils: ownSums.filter((row) => scope.ownIds.includes(row.accountId)).reduce((sum, row) => sum + netFils(row), 0),
      sharedManualFils: sharedSums
        .filter((row) => scope.sharedIds.includes(row.accountId) && (row.customerId ?? madeFor.get(row.accountId)) === customer.id)
        .reduce((sum, row) => sum + netFils(row), 0),
      invoices: sharedInvoices.filter((invoice) => invoice.customerId === customer.id),
    }).receivableFils];
  }));
}

/** Splits each customer's ledgers into those only they use and those other customers use too. */
export function customerLedgerScopes(
  links: Array<{ customerId: string | null; accountId: string | null }>,
): Map<string, CustomerLedgerScope> {
  const users = new Map<string, Set<string>>();
  for (const { customerId, accountId } of links) {
    if (!customerId || !accountId) continue;
    users.set(accountId, (users.get(accountId) ?? new Set()).add(customerId));
  }
  const scopes = new Map<string, CustomerLedgerScope>();
  for (const [accountId, customerIds] of users) {
    for (const customerId of customerIds) {
      const scope = scopes.get(customerId) ?? { ownIds: [], sharedIds: [] };
      (customerIds.size > 1 ? scope.sharedIds : scope.ownIds).push(accountId);
      scopes.set(customerId, scope);
    }
  }
  return scopes;
}
