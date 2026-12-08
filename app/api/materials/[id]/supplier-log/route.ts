import { auth } from '@/auth';
import { prisma } from '@/lib/db/prisma';
import { buildMaterialSupplierLog } from '@/lib/stock/materialSupplierLog';
import { getDeliveryNoteTransferReceiptNumbers } from '@/lib/stock/receiptHistoryFilters';
import { successResponse, errorResponse } from '@/lib/utils/apiResponse';
import { decimalToNumberOrZero } from '@/lib/utils/decimal';

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);

  const { id } = await params;
  const companyId = session.user.activeCompanyId;

  try {
    const material = await prisma.material.findUnique({ where: { id } });
    if (!material || material.companyId !== companyId) {
      return errorResponse('Material not found', 404);
    }

    const batches = await prisma.stockBatch.findMany({
      where: {
        companyId,
        materialId: id,
        receiptNumber: { not: null },
      },
      select: {
        id: true,
        receiptNumber: true,
        warehouseId: true,
        unitCost: true,
        supplier: true,
        supplierId: true,
        receivedDate: true,
        createdAt: true,
        notes: true,
        warehouse: { select: { name: true } },
        supplierRef: { select: { name: true } },
      },
      orderBy: [{ receivedDate: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
    });

    const receiptNumbers = batches
      .map((batch) => batch.receiptNumber)
      .filter((receiptNumber): receiptNumber is string => Boolean(receiptNumber));
    const deliveryNoteTransfers = await getDeliveryNoteTransferReceiptNumbers(
      prisma,
      companyId,
      receiptNumbers
    );

    const suppliers = buildMaterialSupplierLog(
      batches.map((batch) => ({
        id: batch.id,
        receiptNumber: batch.receiptNumber,
        warehouseId: batch.warehouseId,
        warehouseName: batch.warehouse?.name ?? null,
        unitCost: decimalToNumberOrZero(batch.unitCost),
        supplier: batch.supplier,
        supplierId: batch.supplierId,
        supplierRefName: batch.supplierRef?.name ?? null,
        receivedDate: batch.receivedDate,
        createdAt: batch.createdAt,
        notes: batch.notes,
      })),
      deliveryNoteTransfers
    );

    return successResponse({ suppliers });
  } catch (err: unknown) {
    return errorResponse(err instanceof Error ? err.message : 'Failed to fetch supplier log', 400);
  }
}
