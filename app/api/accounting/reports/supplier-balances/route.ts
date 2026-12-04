import { prisma } from '@/lib/db/prisma';
import { accountingErrorResponse, requireAccountingCompany } from '@/lib/accounting/http';
import { supplierBalanceReport } from '@/lib/accounting/supplierPayables';
import { successResponse } from '@/lib/utils/apiResponse';

export async function GET() {
  const ctx = await requireAccountingCompany();
  if ('error' in ctx) return ctx.error;
  try {
    return successResponse(await supplierBalanceReport(prisma, ctx.companyId));
  } catch (error) {
    return accountingErrorResponse(error);
  }
}
