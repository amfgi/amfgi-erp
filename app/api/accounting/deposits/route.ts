import { z } from 'zod';

import { accountingErrorResponse, requireAccountingCompany } from '@/lib/accounting/http';
import { depositPettyCashReceipts, listPettyCashBalances, listPettyCashDeposits, listPettyCashReceipts } from '@/lib/accounting/pettyCashDeposits';
import { listPaymentAccounts } from '@/lib/accounting/supplierPayables';
import { prisma } from '@/lib/db/prisma';
import { errorResponse, successResponse } from '@/lib/utils/apiResponse';

const DepositSchema = z.object({
  receiptIds: z.array(z.string().min(1)).min(1, 'Select a payment to deposit.').max(500),
  adjustment: z.string(),
  bankAccountId: z.string().min(1, 'Choose the bank the money was deposited to.'),
  date: z.string().min(1, 'Enter the deposit date.'),
});

export async function GET(req: Request) {
  const ctx = await requireAccountingCompany();
  if ('error' in ctx) return ctx.error;
  const deposited = new URL(req.url).searchParams.get('status') === 'DEPOSITED';
  try {
    const [receipts, deposits, { bankAccounts }, cashBalances] = await Promise.all([
      deposited ? [] : listPettyCashReceipts(prisma, ctx.companyId),
      deposited ? listPettyCashDeposits(prisma, ctx.companyId) : [],
      listPaymentAccounts(prisma, ctx.companyId),
      listPettyCashBalances(prisma, ctx.companyId),
    ]);
    return successResponse({ receipts, deposits, bankAccounts, cashBalances });
  } catch (error) {
    return accountingErrorResponse(error);
  }
}

export async function POST(req: Request) {
  const ctx = await requireAccountingCompany();
  if ('error' in ctx) return ctx.error;
  const parsed = DepositSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message ?? 'Validation error', 422);
  try {
    const result = await prisma.$transaction((tx) => depositPettyCashReceipts(tx, {
      companyId: ctx.companyId,
      userId: ctx.userId,
      receiptIds: parsed.data.receiptIds,
      adjustment: parsed.data.adjustment,
      bankAccountId: parsed.data.bankAccountId,
      depositDate: parsed.data.date,
    }));
    return successResponse(result, 201);
  } catch (error) {
    return accountingErrorResponse(error);
  }
}
