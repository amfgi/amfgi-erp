import { prisma } from '@/lib/db/prisma';
import { accountingErrorResponse, requireAccountingCompany } from '@/lib/accounting/http';
import { customerBalanceReport } from '@/lib/customers/customerBalances';
import { successResponse } from '@/lib/utils/apiResponse';

export async function GET() {
  const ctx = await requireAccountingCompany();
  if ('error' in ctx) return ctx.error;
  try {
    return successResponse(await customerBalanceReport(prisma, ctx.companyId));
  } catch (error) {
    return accountingErrorResponse(error);
  }
}
