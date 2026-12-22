import { accountingErrorResponse, requireAccountingCompany } from '@/lib/accounting/http';
import { loadInventoryCheck } from '@/lib/accounting/inventoryLedger';
import { prisma } from '@/lib/db/prisma';
import { successResponse } from '@/lib/utils/apiResponse';

export async function GET() {
  const ctx = await requireAccountingCompany();
  if ('error' in ctx) return ctx.error;
  try {
    return successResponse(await loadInventoryCheck(prisma, ctx.companyId));
  } catch (error) {
    return accountingErrorResponse(error);
  }
}
