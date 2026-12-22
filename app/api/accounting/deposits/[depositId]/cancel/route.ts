import { accountingErrorResponse, requireAccountingCompany } from '@/lib/accounting/http';
import { cancelPettyCashDeposit } from '@/lib/accounting/pettyCashDeposits';
import { prisma } from '@/lib/db/prisma';
import { successResponse } from '@/lib/utils/apiResponse';

export async function POST(_req: Request, { params }: { params: Promise<{ depositId: string }> }) {
  const ctx = await requireAccountingCompany();
  if ('error' in ctx) return ctx.error;
  const { depositId } = await params;
  try {
    await prisma.$transaction((tx) => cancelPettyCashDeposit(tx, {
      companyId: ctx.companyId,
      userId: ctx.userId,
      depositId,
    }));
    return successResponse({ cancelled: true });
  } catch (error) {
    return accountingErrorResponse(error);
  }
}
