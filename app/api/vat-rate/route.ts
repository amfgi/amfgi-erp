import { readVatHundredths, vatRatePayload } from '@/lib/accounting/companyVat';
import { prisma } from '@/lib/db/prisma';
import { requireCompanySession } from '@/lib/hr/requireCompanySession';
import { successResponse } from '@/lib/utils/apiResponse';

export async function GET() {
  const ctx = await requireCompanySession();
  if (!ctx.ok) return ctx.response;
  const hundredths = await readVatHundredths(prisma, ctx.companyId);
  return successResponse(vatRatePayload(hundredths));
}
