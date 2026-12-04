import { prisma } from '@/lib/db/prisma';
import { accountingErrorResponse, requireAccountingCompany } from '@/lib/accounting/http';
import { listUnpaidReceipts } from '@/lib/accounting/supplierPayables';
import { successResponse } from '@/lib/utils/apiResponse';

export async function GET(req: Request) {
  const ctx = await requireAccountingCompany();
  if ('error' in ctx) return ctx.error;
  const query = new URL(req.url).searchParams.get('q') ?? '';
  try {
    return successResponse(await listUnpaidReceipts(prisma, ctx.companyId, query));
  } catch (error) {
    return accountingErrorResponse(error);
  }
}
