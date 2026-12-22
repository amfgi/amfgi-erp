import { z } from 'zod';

import { accountingErrorResponse, requireAccountingCompany } from '@/lib/accounting/http';
import { depositPettyCashReceipt, listPettyCashReceipts } from '@/lib/accounting/pettyCashDeposits';
import { listPaymentAccounts } from '@/lib/accounting/supplierPayables';
import { prisma } from '@/lib/db/prisma';
import { errorResponse, successResponse } from '@/lib/utils/apiResponse';

const DepositSchema = z.object({
  receiptId: z.string().min(1),
  bankAccountId: z.string().min(1, 'Choose the bank the money was deposited to.'),
  date: z.string().min(1, 'Enter the deposit date.'),
});

export async function GET(req: Request) {
  const ctx = await requireAccountingCompany();
  if ('error' in ctx) return ctx.error;
  const status = new URL(req.url).searchParams.get('status') === 'DEPOSITED' ? 'DEPOSITED' : 'WAITING';
  try {
    const [rows, { bankAccounts }] = await Promise.all([
      listPettyCashReceipts(prisma, ctx.companyId, status),
      listPaymentAccounts(prisma, ctx.companyId),
    ]);
    return successResponse({ rows, bankAccounts });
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
    const result = await prisma.$transaction((tx) => depositPettyCashReceipt(tx, {
      companyId: ctx.companyId,
      userId: ctx.userId,
      receiptId: parsed.data.receiptId,
      bankAccountId: parsed.data.bankAccountId,
      depositDate: parsed.data.date,
    }));
    return successResponse(result, 201);
  } catch (error) {
    return accountingErrorResponse(error);
  }
}
