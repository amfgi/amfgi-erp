import type { Prisma, PrismaClient } from '@prisma/client';

type Db = PrismaClient | Prisma.TransactionClient;

export type AccountPathRow = { id: string; name: string; parentId: string | null };

/** One child account under its parent, such as "Accounts Payable (A/P):Asif Ali". */
export function childAccountName(parentName: string, childName: string): string {
  return `${parentName}:${childName}`;
}

/**
 * The account name after the names of every account above it, joined with a colon.
 * Every screen that shows an account by name uses this form.
 */
export function accountPathName(accountId: string, accounts: ReadonlyArray<AccountPathRow>): string {
  return pathFrom(accountId, new Map(accounts.map((row) => [row.id, row])));
}

/** Builds the lookup once, for lists that name many accounts. */
export function accountPathNames(accounts: ReadonlyArray<AccountPathRow>): Map<string, string> {
  const byId = new Map(accounts.map((row) => [row.id, row]));
  return new Map(accounts.map((row) => [row.id, pathFrom(row.id, byId)]));
}

export async function loadAccountPathNames(db: Db, companyId: string): Promise<Map<string, string>> {
  return accountPathNames(await db.ledgerAccount.findMany({
    where: { companyId },
    select: { id: true, name: true, parentId: true },
  }));
}

/** The same name for one account, for messages. */
export async function loadAccountPathName(db: Db, companyId: string, account: { id: string; name: string }): Promise<string> {
  return (await loadAccountPathNames(db, companyId)).get(account.id) ?? account.name;
}

function pathFrom(accountId: string, byId: ReadonlyMap<string, AccountPathRow>): string {
  const names: string[] = [];
  const seen = new Set<string>();
  let current: string | null = accountId;
  while (current && !seen.has(current)) {
    seen.add(current);
    const account = byId.get(current);
    if (!account) break;
    names.unshift(account.name);
    current = account.parentId;
  }
  return names.join(':');
}
