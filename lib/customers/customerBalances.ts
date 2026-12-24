import type { Prisma, PrismaClient } from '@prisma/client';

import { epsilonToFils } from '@/lib/accounting/vatRate';
import { supplierBalanceLabel } from '@/lib/suppliers/supplierPayable';
import { decimalToNumberOrZero } from '@/lib/utils/decimal';

type Db = PrismaClient | Prisma.TransactionClient;

export type CustomerBalanceRow = { accountId: string; customerName: string; balanceFils: number };

/** Full ledger balance of every receivable ledger a customer uses, manual journal entries included. */
export async function customerBalanceReport(db: Db, companyId: string): Promise<CustomerBalanceRow[]> {
  const customers = await db.customer.findMany({
    where: { companyId, receivableAccountId: { not: null } },
    select: { name: true, receivableAccountId: true },
  });
  const pointerIds = customers.flatMap((customer) => (customer.receivableAccountId ? [customer.receivableAccountId] : []));
  const accounts = await db.ledgerAccount.findMany({
    where: {
      companyId,
      OR: [
        { customerId: { not: null } },
        { id: { in: pointerIds } },
        // A ledger the customers have moved away from can still hold what they owe.
        { invoiceReceivables: { some: {} } },
        { accountType: { systemKey: 'accounts_receivable' }, journalLines: { some: { customerId: { not: null } } } },
      ],
    },
    select: { id: true, name: true, customer: { select: { name: true } } },
    orderBy: { name: 'asc' },
  });
  if (accounts.length === 0) return [];
  const sums = await db.journalLine.groupBy({
    by: ['accountId'],
    where: { companyId, accountId: { in: accounts.map((account) => account.id) }, journalEntry: { status: 'SAVED' } },
    _sum: { debit: true, credit: true },
  });
  const balances = new Map(sums.map((row) => [
    row.accountId,
    epsilonToFils(decimalToNumberOrZero(row._sum.debit)) - epsilonToFils(decimalToNumberOrZero(row._sum.credit)),
  ]));
  return accounts.map((account) => ({
    accountId: account.id,
    customerName: supplierBalanceLabel(account.name, [
      ...(account.customer ? [account.customer.name] : []),
      ...customers.filter((customer) => customer.receivableAccountId === account.id).map((customer) => customer.name),
    ]),
    balanceFils: balances.get(account.id) ?? 0,
  }));
}
