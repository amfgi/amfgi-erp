import type { Prisma, PrismaClient } from '@prisma/client';

export const CHEQUE_BANK_FILTER_KEY = 'cheque-bank-filter';

/** Filter choice for received cheques that are still pending and have no bank yet. */
export const NOT_DEPOSITED = 'NOT_DEPOSITED';

type FilterDb = Prisma.TransactionClient | PrismaClient;

export type ChequeBankFacts = {
  type: 'PAYABLE' | 'RECEIVABLE';
  status: 'PENDING' | 'CLEARED' | 'VOID' | 'BOUNCED';
  bankAccountId: string | null;
};

export function normalizeChequeBankFilter(value: unknown): string[] {
  const record = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  if (!Array.isArray(record.bankIds)) return [];
  const ids = record.bankIds.flatMap((id) => (typeof id === 'string' && id.trim() ? [id.trim()] : []));
  return [...new Set(ids)];
}

/** No bank chosen means every cheque. */
export function matchesChequeBankFilter(row: ChequeBankFacts, bankIds: readonly string[]): boolean {
  if (bankIds.length === 0) return true;
  if (row.bankAccountId) return bankIds.includes(row.bankAccountId);
  return row.type === 'RECEIVABLE' && row.status === 'PENDING' && bankIds.includes(NOT_DEPOSITED);
}

export async function readChequeBankFilter(db: FilterDb, userId: string | null | undefined, companyId: string): Promise<string[]> {
  if (!userId) return [];
  const row = await db.userTablePreference.findUnique({
    where: { userId_companyId_key: { userId, companyId, key: CHEQUE_BANK_FILTER_KEY } },
    select: { state: true },
  });
  return normalizeChequeBankFilter(row?.state);
}

export async function saveChequeBankFilter(db: FilterDb, userId: string, companyId: string, bankIds: string[]): Promise<string[]> {
  const state = { bankIds: normalizeChequeBankFilter({ bankIds }) };
  await db.userTablePreference.upsert({
    where: { userId_companyId_key: { userId, companyId, key: CHEQUE_BANK_FILTER_KEY } },
    update: { state },
    create: { userId, companyId, key: CHEQUE_BANK_FILTER_KEY, state },
  });
  return state.bankIds;
}
