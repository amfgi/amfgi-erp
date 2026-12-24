import type { Prisma, PrismaClient } from '@prisma/client';

type Db = PrismaClient | Prisma.TransactionClient;

/** The message to show when another customer already has this name, or null when it is free. */
export async function customerNameProblem(
  db: Db,
  input: { companyId: string; name: string; exceptCustomerId?: string },
): Promise<string | null> {
  const taken = await db.customer.findFirst({
    where: {
      companyId: input.companyId,
      name: { equals: input.name.trim(), mode: 'insensitive' },
      ...(input.exceptCustomerId ? { id: { not: input.exceptCustomerId } } : {}),
    },
    select: { name: true, isActive: true },
    orderBy: { isActive: 'desc' },
  });
  if (!taken) return null;
  return taken.isActive
    ? `A customer named ${taken.name} already exists.`
    : `A customer named ${taken.name} already exists but is inactive. Open it and reactivate it instead.`;
}

/** Carries a new customer name to their own ledger. Journal lines are linked by id, so they need nothing here. */
export async function carryCustomerRename(
  db: Db,
  input: { companyId: string; customerId: string; from: string; to: string },
): Promise<void> {
  const { companyId, customerId } = input;
  const from = input.from.trim();
  const to = input.to.trim();
  if (!from || !to || from === to) return;

  const owned = await db.ledgerAccount.findFirst({
    where: { companyId, customerId, name: { equals: from, mode: 'insensitive' } },
    select: { id: true, parentId: true },
  });
  if (owned) {
    const clash = await db.ledgerAccount.findFirst({
      where: { companyId, parentId: owned.parentId, id: { not: owned.id }, name: { equals: to, mode: 'insensitive' } },
      select: { id: true },
    });
    if (!clash) await db.ledgerAccount.update({ where: { id: owned.id }, data: { name: to } });
  }
}
