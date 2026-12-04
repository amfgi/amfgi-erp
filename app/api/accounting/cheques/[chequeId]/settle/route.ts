import { prisma } from '@/lib/db/prisma';
import { accountingErrorResponse, requireAccountingCompany } from '@/lib/accounting/http';
import { bounceSupplierCheque, clearSupplierCheque } from '@/lib/accounting/supplierPayables';
import { errorResponse, successResponse } from '@/lib/utils/apiResponse';
import { z } from 'zod';

const SettleSchema = z.object({
  outcome: z.enum(['CLEAR', 'BOUNCE']),
  date: z.string().min(1),
});

export async function POST(
  req: Request,
  { params }: { params: Promise<{ chequeId: string }> },
) {
  const ctx = await requireAccountingCompany();
  if ('error' in ctx) return ctx.error;
  const parsed = SettleSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message ?? 'Validation error', 422);
  const { chequeId } = await params;
  try {
    await prisma.$transaction((tx) => (
      parsed.data.outcome === 'CLEAR'
        ? clearSupplierCheque(tx, {
            companyId: ctx.companyId,
            userId: ctx.userId,
            chequeId,
            clearedOn: parsed.data.date,
          })
        : bounceSupplierCheque(tx, {
            companyId: ctx.companyId,
            userId: ctx.userId,
            chequeId,
            bouncedOn: parsed.data.date,
          })
    ));
    return successResponse({ outcome: parsed.data.outcome });
  } catch (error) {
    return accountingErrorResponse(error);
  }
}
