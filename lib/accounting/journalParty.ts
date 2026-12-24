import type { Prisma, PrismaClient } from '@prisma/client';

import type { PreparedJournalLine } from '@/lib/accounting/posting';

type Db = PrismaClient | Prisma.TransactionClient;

type Party = { id: string; name: string };
type PartyLink = { customerId: string | null; supplierId: string | null };

const NO_PARTY: PartyLink = { customerId: null, supplierId: null };

/** The name to show on a line. A linked line follows the customer or supplier, so a rename shows everywhere. */
export function journalLineName(line: {
  partyName?: string | null;
  customer?: { name: string } | null;
  supplier?: { name: string } | null;
}): string {
  return line.customer?.name ?? line.supplier?.name ?? line.partyName ?? '';
}

/**
 * Who a typed name means, when it fits exactly one customer or supplier.
 * A receivable line looks at customers first, and a payable line at suppliers first.
 */
export function matchJournalParty(input: {
  accountTypeKey: string | null;
  customerIds: string[];
  supplierIds: string[];
}): PartyLink {
  const { accountTypeKey } = input;
  const customerIds = accountTypeKey === 'accounts_payable' && input.supplierIds.length > 0 ? [] : input.customerIds;
  const supplierIds = accountTypeKey === 'accounts_receivable' && input.customerIds.length > 0 ? [] : input.supplierIds;
  if (customerIds.length + supplierIds.length !== 1) return NO_PARTY;
  return { customerId: customerIds[0] ?? null, supplierId: supplierIds[0] ?? null };
}

/**
 * Links each named line to its customer or supplier by id. A line keeps the one that was picked;
 * a typed name is linked when it fits only one, and otherwise stays plain text.
 */
export async function linkJournalParties(
  db: Db,
  companyId: string,
  lines: PreparedJournalLine[],
): Promise<PreparedJournalLine[]> {
  const named = lines.filter((line) => line.customerId || line.supplierId || line.partyName);
  if (named.length === 0) return lines;
  const ids = (values: Array<string | null>) => [...new Set(values.filter((id): id is string => Boolean(id)))];
  const names = ids(named.map((line) => line.partyName))
    .map((name) => ({ name: { equals: name, mode: 'insensitive' as const } }));
  const [customers, suppliers, accounts] = await Promise.all([
    db.customer.findMany({
      where: { companyId, OR: [{ id: { in: ids(named.map((line) => line.customerId)) } }, ...names] },
      select: { id: true, name: true },
    }),
    db.supplier.findMany({
      where: { companyId, OR: [{ id: { in: ids(named.map((line) => line.supplierId)) } }, ...names] },
      select: { id: true, name: true },
    }),
    db.ledgerAccount.findMany({
      where: { companyId, id: { in: ids(named.map((line) => line.accountId)) } },
      select: { id: true, accountType: { select: { systemKey: true } } },
    }),
  ]);
  const typeKeys = new Map(accounts.map((account) => [account.id, account.accountType.systemKey]));
  const sameName = (parties: Party[], name: string) =>
    parties.filter((party) => party.name.trim().toLowerCase() === name.toLowerCase()).map((party) => party.id);

  return lines.map((line) => {
    const customer = customers.find((row) => row.id === line.customerId);
    if (customer) return { ...line, customerId: customer.id, supplierId: null, partyName: customer.name };
    const supplier = suppliers.find((row) => row.id === line.supplierId);
    if (supplier) return { ...line, customerId: null, supplierId: supplier.id, partyName: supplier.name };
    if (!line.partyName) return { ...line, ...NO_PARTY };
    return {
      ...line,
      ...matchJournalParty({
        accountTypeKey: typeKeys.get(line.accountId) ?? null,
        customerIds: sameName(customers, line.partyName),
        supplierIds: sameName(suppliers, line.partyName),
      }),
    };
  });
}

/** Everyone the Name column on the Journal page can pick. */
export async function listJournalParties(db: Db, companyId: string) {
  const query = {
    where: { companyId },
    select: { id: true, name: true, isActive: true },
    orderBy: { name: 'asc' as const },
  };
  const [customers, suppliers] = await Promise.all([db.customer.findMany(query), db.supplier.findMany(query)]);
  return { customers, suppliers };
}
