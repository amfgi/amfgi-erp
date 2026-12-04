import { prisma } from '@/lib/db/prisma';
import { accountingErrorResponse, requireAccountingCompany } from '@/lib/accounting/http';
import { clearSupplierCheque } from '@/lib/accounting/supplierPayables';
import { errorResponse, successResponse } from '@/lib/utils/apiResponse';
import { z } from 'zod';

const ClearSchema = z.object({
  clearedOn: z.string().min(1),
});

export async function POST(
  req: Request,
  { params }: { params: Promise<{ chequeId: string }> },
) {
  const ctx = await requireAccountingCompany();
  if ('error' in ctx) return ctx.error;
  const parsed = ClearSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message ?? 'Validation error', 422);
  const { chequeId } = await params;
  try {
    await prisma.$transaction((tx) => clearSupplierCheque(tx, {
      companyId: ctx.companyId,
      userId: ctx.userId,
      chequeId,
      clearedOn: parsed.data.clearedOn,
    }));
    return successResponse({ cleared: true });
  } catch (error) {
    return accountingErrorResponse(error);
  }
}
