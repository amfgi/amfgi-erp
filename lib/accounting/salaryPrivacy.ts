import type { Prisma, PrismaClient } from '@prisma/client';

type Db = PrismaClient | Prisma.TransactionClient;

export type PrivateAccount = { id: string; name: string; parentId: string | null; employeeId: string | null };

/**
 * What a user without the Compensation view permission sees instead of each employee account: the main account above it.
 * Null means the user may see everything.
 */
export type SalaryMask = { parentOf: ReadonlyMap<string, string> } | null;

export function salaryMaskFrom(accounts: ReadonlyArray<PrivateAccount>): NonNullable<SalaryMask> {
  const parentOf = new Map<string, string>();
  for (const account of accounts) {
    if (account.employeeId && account.parentId) parentOf.set(account.id, account.parentId);
  }
  return { parentOf };
}

export async function loadSalaryMask(db: Db, companyId: string, canViewSalaries: boolean): Promise<SalaryMask> {
  if (canViewSalaries) return null;
  return salaryMaskFrom(await db.ledgerAccount.findMany({
    where: { companyId, employeeId: { not: null } },
    select: { id: true, name: true, parentId: true, employeeId: true },
  }));
}

export function isHiddenAccount(mask: SalaryMask, accountId: string): boolean {
  return Boolean(mask?.parentOf.has(accountId));
}

export function touchesHiddenAccount(mask: SalaryMask, lines: ReadonlyArray<{ accountId: string }>): boolean {
  return Boolean(mask && lines.some((line) => mask.parentOf.has(line.accountId)));
}

/** Gives every employee account the name of the main account above it, so no employee name is left. */
export function maskedPaths(mask: SalaryMask, paths: ReadonlyMap<string, string>): ReadonlyMap<string, string> {
  if (!mask) return paths;
  const out = new Map(paths);
  for (const [id, parentId] of mask.parentOf) out.set(id, paths.get(parentId) ?? '');
  return out;
}

type MaskableLine = {
  accountId: string;
  debit: Prisma.Decimal;
  credit: Prisma.Decimal;
  memo: string | null;
  partyName: string | null;
};

/**
 * One line for each main account and side, holding the total. Memos and names go from every line of the entry, because
 * the bank line can name the employee too. An entry without an employee account is returned as it is.
 */
export function maskLines<T extends MaskableLine>(mask: SalaryMask, lines: T[]): T[] {
  if (!mask || !touchesHiddenAccount(mask, lines)) return lines;
  const totals = new Map<string, T>();
  const out: T[] = [];
  for (const line of lines) {
    const parentId = mask.parentOf.get(line.accountId);
    if (!parentId) {
      out.push({ ...line, memo: null, partyName: null });
      continue;
    }
    const key = `${parentId}:${line.debit.isZero() ? 'credit' : 'debit'}`;
    const total = totals.get(key);
    if (total) {
      total.debit = total.debit.add(line.debit);
      total.credit = total.credit.add(line.credit);
      continue;
    }
    const first = { ...line, memo: null, partyName: null };
    totals.set(key, first);
    out.push(first);
  }
  return out;
}
