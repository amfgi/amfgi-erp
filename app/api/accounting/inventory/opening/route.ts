import { z } from 'zod';

import { accountingErrorResponse, requireAccountingCompany } from '@/lib/accounting/http';
import { cancelOpeningStock, postOpeningStock } from '@/lib/accounting/inventoryLedger';
import { prisma } from '@/lib/db/prisma';
import { errorResponse, successResponse } from '@/lib/utils/apiResponse';

const OpeningSchema = z.object({
  date: z.string().min(1, 'Enter the opening date.'),
});

export async function POST(req: Request) {
  const ctx = await requireAccountingCompany();
  if ('error' in ctx) return ctx.error;
  const parsed = OpeningSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message ?? 'Validation error', 422);
  try {
    const result = await prisma.$transaction(
      (tx) => postOpeningStock(tx, { companyId: ctx.companyId, userId: ctx.userId, entryDate: parsed.data.date }),
      { timeout: 30_000 },
    );
    return successResponse(result, 201);
  } catch (error) {
    return accountingErrorResponse(error);
  }
}

export async function DELETE() {
  const ctx = await requireAccountingCompany();
  if ('error' in ctx) return ctx.error;
  try {
    await prisma.$transaction((tx) => cancelOpeningStock(tx, { companyId: ctx.companyId, userId: ctx.userId }));
    return successResponse({ cancelled: true });
  } catch (error) {
    return accountingErrorResponse(error);
  }
}
