import { readVatHundredths, saveVatPercent, vatRatePayload } from '@/lib/accounting/companyVat';
import { accountingErrorResponse, requireAccountingCompany } from '@/lib/accounting/http';
import { parseVatPercent } from '@/lib/accounting/vatRate';
import { prisma } from '@/lib/db/prisma';
import { errorResponse, successResponse } from '@/lib/utils/apiResponse';
import { z } from 'zod';

const SaveSchema = z.object({
  percent: z.string(),
});

export async function GET() {
  const ctx = await requireAccountingCompany();
  if ('error' in ctx) return ctx.error;
  try {
    const hundredths = await readVatHundredths(prisma, ctx.companyId);
    return successResponse(vatRatePayload(hundredths));
  } catch (error) {
    return accountingErrorResponse(error);
  }
}

export async function PUT(req: Request) {
  const ctx = await requireAccountingCompany();
  if ('error' in ctx) return ctx.error;
  const parsed = SaveSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return errorResponse('Enter the VAT percent.', 422);
  const rate = parseVatPercent(parsed.data.percent);
  if (!rate.ok) return errorResponse(rate.error, 422);
  try {
    await saveVatPercent(ctx.companyId, rate.hundredths);
    return successResponse(vatRatePayload(rate.hundredths));
  } catch (error) {
    return accountingErrorResponse(error);
  }
}
