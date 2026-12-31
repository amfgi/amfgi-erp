import { auth } from '@/auth';
import { costsFor } from '@/lib/permissions/materialCost';
import { prisma } from '@/lib/db/prisma';
import { batchStocklist } from '@/lib/stock/batchStocklist';
import { transferIdFromMeta, warehouseTransferRefs } from '@/lib/stock/warehouseTransferDocument';
import { successResponse, errorResponse } from '@/lib/utils/apiResponse';
import { readCompanyOperationalSettings } from '@/lib/utils/companyOperationalSettings';
import { decimalToNumberOrZero } from '@/lib/utils/decimal';

/** Today's stock by warehouse, item and batch. */
export async function GET(req: Request) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);

  const canView =
    session.user.isSuperAdmin ||
    session.user.permissions.includes('material.view') ||
    session.user.permissions.includes('transaction.stock_in') ||
    session.user.permissions.includes('transaction.stock_out');

  if (!canView) return errorResponse('Forbidden', 403);
  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);

  const companyId = session.user.activeCompanyId;
  const { searchParams } = new URL(req.url);
  const search = searchParams.get('search')?.trim() ?? '';
  const warehouseParam = searchParams.get('warehouseId');
  const warehouseId = warehouseParam && warehouseParam !== 'all' ? warehouseParam : null;

  try {
    const [company, warehouses, materials] = await Promise.all([
      prisma.company.findUnique({ where: { id: companyId }, select: { operationalSettings: true } }),
      prisma.warehouse.findMany({
        where: { companyId },
        orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
        select: { id: true, name: true, isActive: true },
      }),
      prisma.material.findMany({
        where: { companyId, isActive: true, ...(search ? { name: { contains: search, mode: 'insensitive' } } : {}) },
        orderBy: { name: 'asc' },
        select: {
          id: true,
          name: true,
          unit: true,
          stockType: true,
          unitCost: true,
          currentStock: true,
          materialWarehouseStocks: { select: { warehouseId: true, currentStock: true } },
          stockBatches: {
            where: { quantityAvailable: { not: 0 } },
            select: {
              id: true,
              batchNumber: true,
              warehouseId: true,
              quantityAvailable: true,
              unitCost: true,
              receiptNumber: true,
              supplier: true,
              meta: true,
              receivedDate: true,
              createdAt: true,
              supplierRef: { select: { name: true } },
            },
          },
        },
      }),
    ]);
    const transfers = await warehouseTransferRefs(
      prisma,
      companyId,
      materials
        .flatMap((material) => material.stockBatches.map((batch) => transferIdFromMeta(batch.meta)))
        .filter((id): id is string => id !== null),
    );
    const named = warehouses.map((row) => ({ id: row.id, name: row.isActive ? row.name : `${row.name} (inactive)` }));

    return successResponse(costsFor(session.user, {
      currencyCode: readCompanyOperationalSettings(company?.operationalSettings).currencyCode,
      ...batchStocklist({
        warehouses: named,
        warehouseId,
        materials: materials.map((material) => ({
          id: material.id,
          name: material.name,
          unit: material.unit,
          stockType: material.stockType,
          unitCost: decimalToNumberOrZero(material.unitCost),
          currentStock: decimalToNumberOrZero(material.currentStock),
          stocks: material.materialWarehouseStocks.map((stock) => ({
            warehouseId: stock.warehouseId,
            quantity: decimalToNumberOrZero(stock.currentStock),
          })),
          batches: material.stockBatches.map((batch) => ({
            id: batch.id,
            batchNumber: batch.batchNumber,
            warehouseId: batch.warehouseId,
            warehouseName: null,
            quantityAvailable: decimalToNumberOrZero(batch.quantityAvailable),
            unitCost: decimalToNumberOrZero(batch.unitCost),
            receiptNumber: batch.receiptNumber,
            supplierName: batch.supplierRef?.name ?? batch.supplier,
            transfer: transfers.get(transferIdFromMeta(batch.meta) ?? '') ?? null,
            receivedDate: batch.receivedDate,
            createdAt: batch.createdAt,
          })),
        })),
      }),
    }, ['value']));
  } catch (error) {
    console.error('[inventory-by-warehouse/batches]', error);
    return errorResponse('Failed to load stock by batch', 500);
  }
}
