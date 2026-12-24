import { prisma } from '@/lib/db/prisma';
import { accountingErrorResponse, requireAccountingCompany } from '@/lib/accounting/http';
import { paySupplierBills } from '@/lib/accounting/supplierPayables';
import { PAYMENT_METHODS } from '@/lib/accounting/paymentMethod';
import { errorResponse, successResponse } from '@/lib/utils/apiResponse';
import { z } from 'zod';

const BatchSchema = z.object({
  receiptNumbers: z.array(z.string().min(1)).min(2),
  shares: z.record(z.string(), z.object({ amount: z.string(), open: z.string() })).optional(),
  batchKey: z.string().min(1),
  method: z.enum(PAYMENT_METHODS),
  date: z.string().min(1),
  cashAccountId: z.string().optional(),
  bankAccountId: z.string().optional(),
  chequeNumber: z.string().optional(),
  chequeDate: z.string().optional(),
});

export async function POST(req: Request) {
  const ctx = await requireAccountingCompany();
  if ('error' in ctx) return ctx.error;
  const parsed = BatchSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message ?? 'Validation error', 422);
  try {
    await prisma.$transaction((tx) => paySupplierBills(tx, {
      companyId: ctx.companyId,
      userId: ctx.userId,
      receiptNumbers: parsed.data.receiptNumbers,
      shares: parsed.data.shares,
      batchKey: parsed.data.batchKey,
      method: parsed.data.method,
      paymentDate: parsed.data.date,
      cashAccountId: parsed.data.cashAccountId,
      bankAccountId: parsed.data.bankAccountId,
      chequeNumber: parsed.data.method === 'CHEQUE' ? parsed.data.chequeNumber : undefined,
      chequeDate: parsed.data.method === 'CHEQUE' ? parsed.data.chequeDate : undefined,
    }));
    return successResponse({ ok: true }, 201);
  } catch (error) {
    return accountingErrorResponse(error);
  }
}
