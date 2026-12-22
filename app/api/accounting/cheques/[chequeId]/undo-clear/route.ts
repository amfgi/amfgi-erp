import { z } from 'zod';

import { undoCustomerChequeClear } from '@/lib/accounting/customerCheques';
import { accountingErrorResponse, requireAccountingCompany } from '@/lib/accounting/http';
import { undoSupplierChequeClear } from '@/lib/accounting/supplierPayables';
import { prisma } from '@/lib/db/prisma';
import { errorResponse, successResponse } from '@/lib/utils/apiResponse';

const UndoSchema = z.object({
  type: z.enum(['PAYABLE', 'RECEIVABLE']),
});

export async function POST(
  req: Request,
  { params }: { params: Promise<{ chequeId: string }> },
) {
  const ctx = await requireAccountingCompany();
  if ('error' in ctx) return ctx.error;
  const parsed = UndoSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message ?? 'Validation error', 422);
  const { chequeId } = await params;
  try {
    const undo = parsed.data.type === 'RECEIVABLE' ? undoCustomerChequeClear : undoSupplierChequeClear;
    await prisma.$transaction((tx) => undo(tx, { companyId: ctx.companyId, userId: ctx.userId, chequeId }));
    return successResponse({ undone: true });
  } catch (error) {
    return accountingErrorResponse(error);
  }
}
