import { auth } from '@/auth';
import { prisma } from '@/lib/db/prisma';
import type { AppSessionUser } from '@/lib/hr/requireCompanySession';
import { successResponse, errorResponse } from '@/lib/utils/apiResponse';
import { STOCK_BATCH_RECEIPT_LINE_META_KEY } from '@/lib/utils/receiptLineMetadata';

function canEdit(user: AppSessionUser) {
  return user.isSuperAdmin || user.permissions.includes('material.edit');
}

export async function DELETE(_: Request, ctx: { params: Promise<{ id: string; uomId: string }> }) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  if (!canEdit(session.user)) return errorResponse('Forbidden', 403);
  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);

  const { id: materialId, uomId } = await ctx.params;

  const mat = await prisma.material.findFirst({
    where: { id: materialId, companyId: session.user.activeCompanyId },
    select: { id: true, sellingUomId: true },
  });
  if (!mat) return errorResponse('Material not found', 404);
  // The sale price and its minimum are saved for this unit, so it cannot go before another one is chosen.
  if (mat.sellingUomId === uomId) {
    return errorResponse('This is the selling unit. Choose another selling unit and save first.', 409);
  }

  const row = await prisma.materialUom.findFirst({
    where: { id: uomId, materialId },
  });
  if (!row) return errorResponse('UOM not found', 404);

  const childCount = await prisma.materialUom.count({
    where: { parentUomId: uomId },
  });
  if (childCount > 0) {
    return errorResponse('Remove derived units that reference this UOM as parent first.', 409);
  }

  // Old orders and receipts keep their quantity in this unit, so without it they would read as base units.
  const [orderLine, receiptLine, deliveryLine] = await Promise.all([
    prisma.localPurchaseOrderLine.findFirst({ where: { materialId, quantityUomId: uomId }, select: { id: true } }),
    prisma.stockBatch.findFirst({ where: { materialId, meta: { path: [STOCK_BATCH_RECEIPT_LINE_META_KEY, 'quantityUomId'], equals: uomId } }, select: { id: true } }),
    prisma.deliveryNoteMaterialLine.findFirst({ where: { materialId, quantityUomId: uomId }, select: { id: true } }),
  ]);
  const usedOn = orderLine ? 'a local purchase order' : receiptLine ? 'a goods receipt' : deliveryLine ? 'a delivery note' : null;
  if (usedOn) return errorResponse(`This unit is used on ${usedOn}, so it cannot be removed.`, 409);

  await prisma.materialUom.delete({ where: { id: uomId } });

  return successResponse({ deleted: true });
}
