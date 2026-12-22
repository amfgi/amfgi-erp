import { z } from 'zod';

import { saveChequeBankFilter } from '@/lib/accounting/chequeBankFilter';
import { accountingErrorResponse, requireAccountingCompany } from '@/lib/accounting/http';
import { prisma } from '@/lib/db/prisma';
import { errorResponse, successResponse } from '@/lib/utils/apiResponse';

const FilterSchema = z.object({
  bankIds: z.array(z.string().min(1)).max(200),
});

export async function PUT(req: Request) {
  const ctx = await requireAccountingCompany();
  if ('error' in ctx) return ctx.error;
  const parsed = FilterSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message ?? 'Validation error', 422);
  if (!ctx.userId) return errorResponse('Unauthorized', 401);
  try {
    return successResponse({ bankIds: await saveChequeBankFilter(prisma, ctx.userId, ctx.companyId, parsed.data.bankIds) });
  } catch (error) {
    return accountingErrorResponse(error);
  }
}
