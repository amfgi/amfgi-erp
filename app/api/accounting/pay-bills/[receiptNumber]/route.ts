import { prisma } from '@/lib/db/prisma';
import { accountingErrorResponse, requireAccountingCompany } from '@/lib/accounting/http';
import { paySupplierBill, previewReceiptBill } from '@/lib/accounting/supplierPayables';
import { PAYMENT_METHODS } from '@/lib/accounting/paymentMethod';
import { loadSupplierPayable } from '@/lib/suppliers/supplierLedger';
import { errorResponse, successResponse } from '@/lib/utils/apiResponse';
import { z } from 'zod';

const PaySchema = z.object({
  method: z.enum(PAYMENT_METHODS),
  date: z.string().min(1),
  amount: z.string().min(1),
  openBefore: z.string().optional(),
  cashAccountId: z.string().optional(),
  bankAccountId: z.string().optional(),
  chequeNumber: z.string().optional(),
  chequeDate: z.string().optional(),
});

export async function GET(
  _: Request,
  { params }: { params: Promise<{ receiptNumber: string }> },
) {
  const ctx = await requireAccountingCompany();
  if ('error' in ctx) return ctx.error;
  const { receiptNumber } = await params;
  try {
    const preview = await previewReceiptBill(prisma, ctx.companyId, decodeURIComponent(receiptNumber));
    if (!preview) return errorResponse('Receipt not found', 404);
    const supplierPayable = preview.supplierId
      ? await loadSupplierPayable(prisma, {
          companyId: ctx.companyId,
          supplierId: preview.supplierId,
        })
      : null;
    return successResponse({ ...preview, supplierPayable });
  } catch (error) {
    return accountingErrorResponse(error);
  }
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ receiptNumber: string }> },
) {
  const ctx = await requireAccountingCompany();
  if ('error' in ctx) return ctx.error;
  const parsed = PaySchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message ?? 'Validation error', 422);
  const { receiptNumber } = await params;
  try {
    const result = await prisma.$transaction((tx) => paySupplierBill(tx, {
      companyId: ctx.companyId,
      userId: ctx.userId,
      receiptNumber: decodeURIComponent(receiptNumber),
      method: parsed.data.method,
      paymentDate: parsed.data.date,
      amount: parsed.data.amount,
      openBefore: parsed.data.openBefore,
      cashAccountId: parsed.data.cashAccountId,
      bankAccountId: parsed.data.bankAccountId,
      chequeNumber: parsed.data.method === 'CHEQUE' ? parsed.data.chequeNumber : undefined,
      chequeDate: parsed.data.method === 'CHEQUE' ? parsed.data.chequeDate : undefined,
    }));
    return successResponse(result, 201);
  } catch (error) {
    return accountingErrorResponse(error);
  }
}
