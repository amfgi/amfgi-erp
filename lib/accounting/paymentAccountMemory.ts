import type { Prisma, PrismaClient } from '@prisma/client';

import { readPaymentMethod, type PaymentMethod } from '@/lib/accounting/paymentMethod';

export const PAYMENT_ACCOUNT_MEMORY_KEY = 'payment-account-memory';

export type PaymentAccountMethod = PaymentMethod;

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
    method: readPaymentMethod(record.method),
    cashAccountId: textOrNull(record.cashAccountId),
    bankAccountId: textOrNull(record.bankAccountId),
  };
}

/** Cash updates only the cash account. Deposit and cheque update only the bank. A received cheque has no bank yet, so it updates only the method. */
export function nextPaymentAccountMemory(
  current: PaymentAccountMemory | null | undefined,
  method: PaymentAccountMethod,
  accountId: string,
): PaymentAccountMemory {
  const base = normalizePaymentAccountMemory(current);
  const id = accountId.trim();
  if (!id) return method === 'CHEQUE' ? { ...base, method: 'CHEQUE' } : base;
  if (method === 'CASH') return { ...base, method, cashAccountId: id };
  return { ...base, method, bankAccountId: id };
}

/**
 * Drop a remembered id that is no longer in the account list. An empty string leaves that picker blank.
 * A company with one petty cash account has nothing to choose, so that one is filled in.
 */
export function selectionFromPaymentAccountMemory(
  memory: PaymentAccountMemory | null | undefined,
  cashAccountIds: readonly string[],
  bankAccountIds: readonly string[],
): { method: PaymentAccountMethod; cashAccountId: string; bankAccountId: string } {
  const normalized = normalizePaymentAccountMemory(memory);
  const cash = new Set(cashAccountIds);
  const banks = new Set(bankAccountIds);
  const onlyCash = cashAccountIds.length === 1 ? cashAccountIds[0] : '';
  return {
    method: normalized.method,
    cashAccountId: normalized.cashAccountId && cash.has(normalized.cashAccountId) ? normalized.cashAccountId : onlyCash,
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
  if (!userId || (!accountId && input.method !== 'CHEQUE')) return;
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
