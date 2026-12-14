import type { Prisma, PrismaClient } from '@prisma/client';

export const PAYMENT_ACCOUNT_MEMORY_KEY = 'payment-account-memory';

export type PaymentAccountMethod = 'CASH' | 'CHEQUE';

export type PaymentAccountMemory = {
  method: PaymentAccountMethod;
  cashAccountId: string | null;
  bankAccountId: string | null;
};

type MemoryDb = Prisma.TransactionClient | PrismaClient;

function textOrNull(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed || null;
}

export function normalizePaymentAccountMemory(value: unknown): PaymentAccountMemory {
  const record = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  return {
    method: record.method === 'CHEQUE' ? 'CHEQUE' : 'CASH',
    cashAccountId: textOrNull(record.cashAccountId),
    bankAccountId: textOrNull(record.bankAccountId),
  };
}

/** Cash updates only the cash account. Cheque updates only the bank. The other account stays. */
export function nextPaymentAccountMemory(
  current: PaymentAccountMemory | null | undefined,
  method: PaymentAccountMethod,
  accountId: string,
): PaymentAccountMemory {
  const base = normalizePaymentAccountMemory(current);
  const id = accountId.trim();
  if (!id) return base;
  if (method === 'CHEQUE') return { ...base, method: 'CHEQUE', bankAccountId: id };
  return { ...base, method: 'CASH', cashAccountId: id };
}

/** Drop a remembered id that is no longer in the account list. An empty string leaves that picker blank. */
export function selectionFromPaymentAccountMemory(
  memory: PaymentAccountMemory | null | undefined,
  cashAccountIds: readonly string[],
  bankAccountIds: readonly string[],
): { method: PaymentAccountMethod; cashAccountId: string; bankAccountId: string } {
  const normalized = normalizePaymentAccountMemory(memory);
  const cash = new Set(cashAccountIds);
  const banks = new Set(bankAccountIds);
  return {
    method: normalized.method,
    cashAccountId: normalized.cashAccountId && cash.has(normalized.cashAccountId) ? normalized.cashAccountId : '',
    bankAccountId: normalized.bankAccountId && banks.has(normalized.bankAccountId) ? normalized.bankAccountId : '',
  };
}

export async function readPaymentAccountMemory(
  db: MemoryDb,
  userId: string | null | undefined,
  companyId: string,
): Promise<PaymentAccountMemory> {
  const id = userId?.trim() ?? '';
  if (!id) return normalizePaymentAccountMemory(null);
  const row = await db.userTablePreference.findUnique({
    where: {
      userId_companyId_key: {
        userId: id,
        companyId,
        key: PAYMENT_ACCOUNT_MEMORY_KEY,
      },
    },
    select: { state: true },
  });
  return normalizePaymentAccountMemory(row?.state);
}

export async function rememberPaymentAccount(
  db: MemoryDb,
  input: {
    userId: string | null | undefined;
    companyId: string;
    method: PaymentAccountMethod;
    accountId: string;
  },
): Promise<void> {
  const userId = input.userId?.trim() ?? '';
  const accountId = input.accountId.trim();
  if (!userId || !accountId) return;
  const state = nextPaymentAccountMemory(
    await readPaymentAccountMemory(db, userId, input.companyId),
    input.method,
    accountId,
  );
  await db.userTablePreference.upsert({
    where: {
      userId_companyId_key: {
        userId,
        companyId: input.companyId,
        key: PAYMENT_ACCOUNT_MEMORY_KEY,
      },
    },
    update: { state },
    create: {
      userId,
      companyId: input.companyId,
      key: PAYMENT_ACCOUNT_MEMORY_KEY,
      state,
    },
  });
}
