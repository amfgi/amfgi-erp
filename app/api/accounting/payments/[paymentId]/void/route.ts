import { prisma } from '@/lib/db/prisma';
import { accountingErrorResponse, requireAccountingCompany } from '@/lib/accounting/http';
import { voidSupplierPayment } from '@/lib/accounting/supplierPayables';
import { successResponse } from '@/lib/utils/apiResponse';

export async function POST(
  _: Request,
  { params }: { params: Promise<{ paymentId: string }> },
) {
  const ctx = await requireAccountingCompany();
  if ('error' in ctx) return ctx.error;
  const { paymentId } = await params;
  try {
    await prisma.$transaction((tx) => voidSupplierPayment(tx, {
      companyId: ctx.companyId,
      userId: ctx.userId,
      paymentId,
    }));
    return successResponse({ voided: true });
  } catch (error) {
    return accountingErrorResponse(error);
  }
}
