import { prisma } from '@/lib/db/prisma';
import { buildMaterialSupplierLog, type SupplierLogSupplier } from '@/lib/stock/materialSupplierLog';
import { getDeliveryNoteTransferReceiptNumbers } from '@/lib/stock/receiptHistoryFilters';
import { decimalToNumberOrZero } from '@/lib/utils/decimal';
import { parseReceiptLineMetadata } from '@/lib/utils/receiptLineMetadata';

/** Who supplied each material, latest supplier first, keyed by material id. */
export async function loadMaterialSupplierLogs(
  companyId: string,
  materialIds: string[],
  receiptLimit?: number,
): Promise<Map<string, SupplierLogSupplier[]>> {
  const batches = await prisma.stockBatch.findMany({
    where: {
      companyId,
      materialId: { in: materialIds },
      receiptNumber: { not: null },
    },
    select: {
      id: true,
      materialId: true,
      receiptNumber: true,
      warehouseId: true,
      unitCost: true,
      quantityReceived: true,
      supplier: true,
      supplierId: true,
      receivedDate: true,
      createdAt: true,
      notes: true,
      meta: true,
      warehouse: { select: { name: true } },
      supplierRef: { select: { name: true } },
    },
    orderBy: [{ receivedDate: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
  });

  const receiptNumbers = batches
    .map((batch) => batch.receiptNumber)
    .filter((receiptNumber): receiptNumber is string => Boolean(receiptNumber));
  const deliveryNoteTransfers = await getDeliveryNoteTransferReceiptNumbers(prisma, companyId, receiptNumbers);

  const rows = batches.map((batch) => ({ batch, meta: parseReceiptLineMetadata(batch.meta) }));
  const quantityUomIds = [...new Set(rows.map((row) => row.meta.quantityUomId).filter((id): id is string => Boolean(id)))];
  const purchaseUnits = quantityUomIds.length
    ? await prisma.materialUom.findMany({
        where: { id: { in: quantityUomIds } },
        select: { id: true, unit: { select: { name: true } } },
      })
    : [];
  const unitNameById = new Map(purchaseUnits.map((row) => [row.id, row.unit.name]));

  return new Map(materialIds.map((materialId) => [
    materialId,
    buildMaterialSupplierLog(
      rows.filter((row) => row.batch.materialId === materialId).map(({ batch, meta }) => ({
        id: batch.id,
        receiptNumber: batch.receiptNumber,
        warehouseId: batch.warehouseId,
        warehouseName: batch.warehouse?.name ?? null,
        unitCost: decimalToNumberOrZero(batch.unitCost),
        quantityReceived: decimalToNumberOrZero(batch.quantityReceived),
        displayQuantity: meta.displayQuantity,
        displayUnitCost: meta.displayUnitCost,
        displayUnit: meta.quantityUomId ? unitNameById.get(meta.quantityUomId) ?? null : null,
        supplier: batch.supplier,
        supplierId: batch.supplierId,
        supplierRefName: batch.supplierRef?.name ?? null,
        receivedDate: batch.receivedDate,
        createdAt: batch.createdAt,
        notes: batch.notes,
      })),
      deliveryNoteTransfers,
      receiptLimit,
    ),
  ]));
}
