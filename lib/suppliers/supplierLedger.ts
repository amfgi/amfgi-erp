import type { Prisma, PrismaClient } from '@prisma/client';

import { epsilonToFils } from '@/lib/accounting/vatRate';
import { openPayableFils } from '@/lib/suppliers/supplierHistoryRules';
import { decimalToNumberOrZero } from '@/lib/utils/decimal';

type Db = PrismaClient | Prisma.TransactionClient;

/** Entries typed on the Journal page. Documents post with a `source:id` key, see `isSystemJournal`. */
export const MANUAL_JOURNAL_WHERE = {
  status: 'SAVED',
  OR: [{ idempotencyKey: null }, { NOT: { idempotencyKey: { contains: ':' } } }],
} satisfies Prisma.JournalEntryWhereInput;

/** A manual journal line on a payable ledger. A supplier can also be named on other accounts, which are not owed. */
const MANUAL_PAYABLE_LINE = {
  account: { accountType: { systemKey: 'accounts_payable' } },
  journalEntry: MANUAL_JOURNAL_WHERE,
} satisfies Prisma.JournalLineWhereInput;

export type SupplierLedgerScope = {
  /** Ledgers only this supplier uses. Everything posted there is theirs. */
  ownIds: string[];
  /** Ledgers other suppliers use too. Theirs are the lines linked to them, and the unlinked ones when the ledger was made for them. */
  sharedIds: string[];
};

export type SupplierPayable = {
  /** Everything owed to the supplier: unpaid bills and manual journal entries. */
  payableFils: number;
  unpaidBillsFils: number;
  /** What journal entries outside bills and payments add to, or take off, the unpaid bills. */
  otherEntriesFils: number;
};

type OpenBill = {
  payableAccountId: string;
  total: unknown;
  payments: Array<{ amount: unknown; voidedAt: Date | string | null }>;
};

export function splitSupplierPayable(input: {
  scope: SupplierLedgerScope;
  /** Credit less debit on the ledgers only this supplier uses. */
  ownLedgerFils: number;
  /** Credit less debit of the manual lines that are this supplier's on shared ledgers. */
  sharedManualFils: number;
  openBills: OpenBill[];
}): SupplierPayable {
  const own = new Set(input.scope.ownIds);
  const unpaidBillsFils = openPayableFils(input.openBills);
  const unpaidOnSharedFils = openPayableFils(input.openBills.filter((bill) => !own.has(bill.payableAccountId)));
  const payableFils = input.ownLedgerFils + unpaidOnSharedFils + input.sharedManualFils;
  return { payableFils, unpaidBillsFils, otherEntriesFils: payableFils - unpaidBillsFils };
}

/**
 * The payable ledgers a supplier has entries on: the one in use, its own one, and any an earlier bill or a
 * manual journal line for them used.
 */
export async function loadSupplierLedgerScope(
  db: Db,
  input: { companyId: string; supplierId: string },
): Promise<SupplierLedgerScope> {
  const { companyId, supplierId } = input;
  const [supplier, owned, billed, linked] = await Promise.all([
    db.supplier.findFirst({ where: { id: supplierId, companyId }, select: { payableAccountId: true } }),
    db.ledgerAccount.findMany({ where: { companyId, supplierId }, select: { id: true } }),
    db.supplierBill.findMany({
      where: { companyId, supplierId },
      select: { payableAccountId: true },
      distinct: ['payableAccountId'],
    }),
    db.journalLine.findMany({
      where: { companyId, supplierId, ...MANUAL_PAYABLE_LINE },
      select: { accountId: true },
      distinct: ['accountId'],
    }),
  ]);
  const ids = [...new Set([
    ...(supplier?.payableAccountId ? [supplier.payableAccountId] : []),
    ...owned.map((row) => row.id),
    ...billed.map((row) => row.payableAccountId),
    ...linked.map((row) => row.accountId),
  ])];
  if (ids.length === 0) return { ownIds: [], sharedIds: [] };
  const [otherPointers, otherOwners, otherBills, otherLines] = await Promise.all([
    db.supplier.findMany({
      where: { companyId, id: { not: supplierId }, payableAccountId: { in: ids } },
      select: { payableAccountId: true },
    }),
    db.ledgerAccount.findMany({
      where: { companyId, id: { in: ids }, AND: [{ supplierId: { not: null } }, { supplierId: { not: supplierId } }] },
      select: { id: true },
    }),
    db.supplierBill.findMany({
      where: { companyId, supplierId: { not: supplierId }, payableAccountId: { in: ids } },
      select: { payableAccountId: true },
      distinct: ['payableAccountId'],
    }),
    db.journalLine.findMany({
      where: { companyId, accountId: { in: ids }, AND: [{ supplierId: { not: null } }, { supplierId: { not: supplierId } }], ...MANUAL_PAYABLE_LINE },
      select: { accountId: true },
      distinct: ['accountId'],
    }),
  ]);
  const shared = new Set([
    ...otherPointers.map((row) => row.payableAccountId),
    ...otherOwners.map((row) => row.id),
    ...otherBills.map((row) => row.payableAccountId),
    ...otherLines.map((row) => row.accountId),
  ]);
  return {
    ownIds: ids.filter((id) => !shared.has(id)),
    sharedIds: ids.filter((id) => shared.has(id)),
  };
}

async function creditLessDebitFils(db: Db, where: Prisma.JournalLineWhereInput): Promise<number> {
  const sum = await db.journalLine.aggregate({ where, _sum: { debit: true, credit: true } });
  return epsilonToFils(decimalToNumberOrZero(sum._sum.credit)) - epsilonToFils(decimalToNumberOrZero(sum._sum.debit));
}

async function loadOpenBills(db: Db, companyId: string, supplierId: string): Promise<OpenBill[]> {
  return db.supplierBill.findMany({
    where: { companyId, supplierId, voidedAt: null },
    select: { payableAccountId: true, total: true, payments: { select: { amount: true, voidedAt: true } } },
  });
}

/** What is owed to a supplier, read from the ledger so a manual journal entry counts too. */
export async function loadSupplierPayable(
  db: Db,
  input: { companyId: string; supplierId: string; openBills?: OpenBill[] },
): Promise<SupplierPayable> {
  const { companyId, supplierId } = input;
  const [scope, openBills] = await Promise.all([
    loadSupplierLedgerScope(db, { companyId, supplierId }),
    input.openBills ?? loadOpenBills(db, companyId, supplierId),
  ]);
  const [ownLedgerFils, sharedManualFils] = await Promise.all([
    scope.ownIds.length > 0
      ? creditLessDebitFils(db, { companyId, accountId: { in: scope.ownIds }, journalEntry: { status: 'SAVED' } })
      : 0,
    scope.sharedIds.length > 0
      ? creditLessDebitFils(db, {
          companyId,
          accountId: { in: scope.sharedIds },
          // A line without a supplier belongs to the supplier the ledger was made for.
          OR: [{ supplierId }, { supplierId: null, account: { supplierId } }],
          journalEntry: MANUAL_JOURNAL_WHERE,
        })
      : 0,
  ]);
  return splitSupplierPayable({ scope, ownLedgerFils, sharedManualFils, openBills });
}
