import { prisma } from '@/lib/db/prisma';
import { accountingErrorResponse, requireAccountingCompany } from '@/lib/accounting/http';
import { readPaymentAccountMemory } from '@/lib/accounting/paymentAccountMemory';
import { listPaymentAccounts } from '@/lib/accounting/supplierPayables';
import { successResponse } from '@/lib/utils/apiResponse';

export async function GET() {
  const ctx = await requireAccountingCompany();
  if ('error' in ctx) return ctx.error;
  try {
    const [accounts, paymentAccountMemory] = await Promise.all([
      listPaymentAccounts(prisma, ctx.companyId),
      readPaymentAccountMemory(prisma, ctx.userId, ctx.companyId),
    ]);
    return successResponse({ ...accounts, paymentAccountMemory });
  } catch (error) {
    return accountingErrorResponse(error);
  }
}
