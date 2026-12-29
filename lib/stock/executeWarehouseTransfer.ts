import { calculateFIFOConsumption, FIFO_BATCH_ORDER } from '@/lib/utils/fifoConsumption';
import { buildTransactionActorFields, type AuditActorUser } from '@/lib/utils/auditActor';
import { decimalToNumberOrZero, roundStockQty } from '@/lib/utils/decimal';
import { resolveQuantityToBase } from '@/lib/utils/materialUomDb';
import { createBatchData } from '@/lib/utils/stockBatchManagement';
import {
  consumeTransactionBatchQuantities,
  createTransactionBatchRecords,
  type TransactionBatchLinkInput,
} from '@/lib/utils/transactionBatchLinks';
import { dubaiToday } from '@/lib/stock/asOfStock';
import { lowestStockSince, type LowestStock } from '@/lib/stock/lowestStockSince';
import { formatDate } from '@/lib/utils/formatters';
import { applyMaterialWarehouseDelta, resolveEffectiveWarehouse } from '@/lib/warehouses/stockWarehouses';
import {
  WAREHOUSE_TRANSFER_REFERENCE_TYPE,
  warehouseTransferReceiptNumber,
} from '@/lib/stock/warehouseTransferConstants';
import { movementCost, movementLinks } from '@/lib/materials/nonStock';

type Tx = Parameters<Parameters<typeof import('@/lib/db/prisma').prisma.$transaction>[0]>[0];

export interface WarehouseTransferLineInput {
  materialId: string;
  quantity: number;
  quantityUomId?: string;
}

export interface WarehouseTransferLinkOptions {
  deliveryNoteId?: string;
  deliveryNoteLineId?: string;
  referenceType?: string;
  isDeliveryNote?: boolean;
}

export interface WarehouseTransferBatchInput {
  sourceWarehouseId: string;
  destinationWarehouseId: string;
  lines: WarehouseTransferLineInput[];
  notes?: string;
  date?: Date;
  transferGroupId?: string;
  link?: WarehouseTransferLinkOptions;
  /** Stock moved by the system itself. It gets no transfer number and stays out of the transfer list. */
  internal?: boolean;
  /** Per-line link overrides (same order as `lines`). */
  lineLinks?: WarehouseTransferLinkOptions[];
}

export interface WarehouseTransferLineResult {
  materialId: string;
  materialName: string;
  transferredQty: number;
  transferOutId: string;
  transferInId: string;
}

export interface WarehouseTransferBatchResult {
  transferGroupId: string;
  /** Set for a transfer somebody made; delivery note and internal movements have none. */
  transferNumber: number | null;
  sourceWarehouse: string;
  destinationWarehouse: string;
  lines: WarehouseTransferLineResult[];
}

/** Next number in the company. The lock makes a second transfer wait, so two never take the same number. */
async function nextWarehouseTransferNumber(tx: Tx, companyId: string): Promise<number> {
  await tx.$queryRaw`SELECT "id" FROM "Company" WHERE "id" = ${companyId} FOR NO KEY UPDATE`;
  const last = await tx.warehouseTransfer.aggregate({ where: { companyId }, _max: { number: true } });
  return (last._max.number ?? 0) + 1;
}

export async function executeWarehouseTransferBatch(
  tx: Tx,
  companyId: string,
  sessionUser: AuditActorUser,
  input: WarehouseTransferBatchInput,
): Promise<WarehouseTransferBatchResult> {
  const { sourceWarehouseId, destinationWarehouseId, lines, notes, date } = input;
  const transferGroupId = input.transferGroupId ?? crypto.randomUUID();
  const txDate = date ?? new Date();
  const actorFields = buildTransactionActorFields(sessionUser);

  const firstMaterial = await tx.material.findUnique({ where: { id: lines[0]!.materialId } });
  if (!firstMaterial) throw new Error('Material not found');

  const sourceWarehouse = await resolveEffectiveWarehouse(tx, {
    companyId,
    materialId: firstMaterial.id,
    warehouseId: sourceWarehouseId,
  });
  const destinationWarehouse = await resolveEffectiveWarehouse(tx, {
    companyId,
    materialId: firstMaterial.id,
    warehouseId: destinationWarehouseId,
  });

  const isDocument = !input.internal && !input.link && !input.lineLinks;
  const document = isDocument
    ? await tx.warehouseTransfer.create({
        data: {
          id: transferGroupId,
          companyId,
          number: await nextWarehouseTransferNumber(tx, companyId),
          date: txDate,
          sourceWarehouseId: sourceWarehouse.warehouseId,
          destinationWarehouseId: destinationWarehouse.warehouseId,
          sourceWarehouseName: sourceWarehouse.warehouseName,
          destinationWarehouseName: destinationWarehouse.warehouseName,
          notes: notes || null,
          createdById: actorFields.performedByUserId ?? null,
          createdByName: actorFields.performedByName ?? null,
        },
      })
    : null;

  const lowestSince = isDocument
    ? await lowestStockSince(tx, {
        companyId,
        warehouseId: sourceWarehouse.warehouseId,
        materialIds: lines.map((line) => line.materialId),
        day: dubaiToday(txDate),
      })
    : new Map<string, LowestStock>();

  const lineResults: WarehouseTransferLineResult[] = [];

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    const line = lines[lineIndex]!;
    const lineLink = input.lineLinks?.[lineIndex] ?? input.link;
    const material = await tx.material.findUnique({ where: { id: line.materialId } });
    if (!material) throw new Error('Material not found');
    if (material.companyId !== companyId) throw new Error('Material does not belong to active company');

    const qtyBase = roundStockQty(
      await resolveQuantityToBase(tx, line.materialId, line.quantity, line.quantityUomId),
    );
    if (qtyBase <= 0) {
      throw new Error(`The quantity of ${material.name} is too small. The smallest is 0.001 ${material.unit}.`);
    }

    const enteredUom = line.quantityUomId
      ? await tx.materialUom.findFirst({
          where: { id: line.quantityUomId, materialId: line.materialId },
          select: { unit: { select: { name: true } } },
        })
      : null;

    const sourceRow = await tx.materialWarehouseStock.findUnique({
      where: {
        companyId_materialId_warehouseId: {
          companyId,
          materialId: line.materialId,
          warehouseId: sourceWarehouse.warehouseId,
        },
      },
    });
    const availableAtSource = sourceRow ? decimalToNumberOrZero(sourceRow.currentStock) : 0;
    if (!material.allowNegativeConsumption && availableAtSource < qtyBase) {
      throw new Error(
        `Insufficient stock at ${sourceWarehouse.warehouseName} for ${material.name}. Available: ${availableAtSource} ${material.unit}`,
      );
    }

    const lowest = lowestSince.get(line.materialId);
    if (!material.allowNegativeConsumption && lowest && lowest.quantity < qtyBase) {
      throw new Error(
        `${sourceWarehouse.warehouseName} had only ${Math.max(0, lowest.quantity)} ${material.unit} of ${material.name} on ${formatDate(lowest.day)}. Choose a later date, or correct the date of the goods receipt first.`,
      );
    }

    let sourceBatches = await tx.stockBatch.findMany({
      where: {
        companyId,
        materialId: line.materialId,
        warehouseId: sourceWarehouse.warehouseId,
        quantityAvailable: { gt: 0 },
      },
      orderBy: FIFO_BATCH_ORDER,
    });

    // Stock from before layers were kept gets one opening layer, the same as on dispatch.
    if (sourceBatches.length === 0 && availableAtSource > 0) {
      const unitCost = decimalToNumberOrZero(material.unitCost);
      sourceBatches = [
        await tx.stockBatch.create({
          data: {
            companyId,
            materialId: line.materialId,
            warehouseId: sourceWarehouse.warehouseId,
            batchNumber: `OPENING-${line.materialId}-${Date.now()}`,
            quantityReceived: availableAtSource,
            quantityAvailable: availableAtSource,
            unitCost,
            totalCost: availableAtSource * unitCost,
            receivedDate: new Date('2020-01-01'),
            supplier: 'Opening Balance',
            notes: 'Auto-created opening balance for pre-FIFO warehouse stock',
          },
        }),
      ];
    }

    const availableFromBatches = sourceBatches.reduce(
      (sum, batch) => sum + decimalToNumberOrZero(batch.quantityAvailable),
      0,
    );
    const quantityFromBatches = material.allowNegativeConsumption
      ? Math.min(qtyBase, availableFromBatches)
      : qtyBase;
    const shortfallQuantity = Math.max(0, qtyBase - quantityFromBatches);
    const fallbackUnitCost = decimalToNumberOrZero(material.unitCost);

    const fifoResult =
      quantityFromBatches > 0
        ? calculateFIFOConsumption(
            sourceBatches.map((batch) => ({
              id: batch.id,
              batchNumber: batch.batchNumber,
              quantityAvailable: decimalToNumberOrZero(batch.quantityAvailable),
              unitCost: decimalToNumberOrZero(batch.unitCost),
              receivedDate: batch.receivedDate,
            })),
            quantityFromBatches,
          )
        : { totalCost: 0, averageCost: 0, batchesUsed: [] };

    if (!material.allowNegativeConsumption && fifoResult.batchesUsed.length === 0) {
      throw new Error(
        `Cannot fulfill ${qtyBase} ${material.unit} of ${material.name} from ${sourceWarehouse.warehouseName}`,
      );
    }

    const totalCost = movementCost(material.stockType, fifoResult.totalCost + shortfallQuantity * fallbackUnitCost);
    const averageCost = qtyBase > 0 ? totalCost / qtyBase : 0;

    const referenceType = lineLink?.referenceType ?? WAREHOUSE_TRANSFER_REFERENCE_TYPE;
    const transferMeta = {
      kind: referenceType === WAREHOUSE_TRANSFER_REFERENCE_TYPE ? 'warehouse_transfer' : referenceType,
      transferGroupId,
      sourceWarehouseId: sourceWarehouse.warehouseId,
      sourceWarehouseName: sourceWarehouse.warehouseName,
      destinationWarehouseId: destinationWarehouse.warehouseId,
      destinationWarehouseName: destinationWarehouse.warehouseName,
      ...(lineLink?.deliveryNoteLineId ? { deliveryNoteLineId: lineLink.deliveryNoteLineId } : {}),
      ...(enteredUom ? { displayQuantity: line.quantity, displayUnit: enteredUom.unit.name } : {}),
    };

    const transferOutTxn = await tx.transaction.create({
      data: {
        companyId,
        type: 'TRANSFER_OUT',
        materialId: line.materialId,
        warehouseId: sourceWarehouse.warehouseId,
        quantity: qtyBase,
        counterpartCompany: destinationWarehouse.warehouseName,
        notes: notes || null,
        date: txDate,
        referenceType,
        referenceId: lineLink?.deliveryNoteLineId ?? null,
        deliveryNoteId: lineLink?.deliveryNoteId ?? null,
        warehouseTransferId: document?.id ?? null,
        isDeliveryNote: lineLink?.isDeliveryNote ?? false,
        ...actorFields,
        totalCost,
        averageCost,
        meta: transferMeta,
      },
    });

    const batchLinkData: TransactionBatchLinkInput[] = fifoResult.batchesUsed.map((batchUsed) => ({
      batchId: String(batchUsed.batchId),
      batchNumber: batchUsed.batchNumber,
      quantityFromBatch: batchUsed.quantityFromBatch,
      unitCost: batchUsed.unitCost,
      costAmount: batchUsed.costAmount,
    }));
    await consumeTransactionBatchQuantities(
      tx,
      batchLinkData,
      `Stock changed while transferring ${material.name}. Please refresh and retry.`
    );
    await createTransactionBatchRecords(tx, transferOutTxn.id, movementLinks(material.stockType, batchLinkData));

    await applyMaterialWarehouseDelta(tx, companyId, line.materialId, sourceWarehouse.warehouseId, -qtyBase);

    const transferInTxn = await tx.transaction.create({
      data: {
        companyId,
        type: 'TRANSFER_IN',
        materialId: line.materialId,
        warehouseId: destinationWarehouse.warehouseId,
        quantity: qtyBase,
        counterpartCompany: sourceWarehouse.warehouseName,
        notes: notes || null,
        date: txDate,
        parentTransactionId: transferOutTxn.id,
        referenceType,
        referenceId: lineLink?.deliveryNoteLineId ?? null,
        deliveryNoteId: lineLink?.deliveryNoteId ?? null,
        warehouseTransferId: document?.id ?? null,
        isDeliveryNote: lineLink?.isDeliveryNote ?? false,
        ...actorFields,
        totalCost,
        averageCost,
        meta: transferMeta,
      },
    });

    const transferReceiptNumber = warehouseTransferReceiptNumber(referenceType, transferOutTxn.id);

    for (const batchUsed of fifoResult.batchesUsed) {
      const inboundBatch = await tx.stockBatch.create({
        data: {
          companyId,
          warehouseId: destinationWarehouse.warehouseId,
          ...createBatchData({
            materialId: line.materialId,
            quantity: batchUsed.quantityFromBatch,
            unitCost: batchUsed.unitCost,
            receivedDate: txDate,
            receiptNumber: transferReceiptNumber,
            notes: notes
              ? `Warehouse transfer from ${sourceWarehouse.warehouseName}: ${notes}`
              : `Warehouse transfer from ${sourceWarehouse.warehouseName}`,
            meta: { ...transferMeta, sourceBatchId: String(batchUsed.batchId) },
          }),
        },
      });

      await tx.transactionBatch.create({
        data: {
          transactionId: transferInTxn.id,
          batchId: inboundBatch.id,
          batchNumber: inboundBatch.batchNumber,
          quantityFromBatch: batchUsed.quantityFromBatch,
          unitCost: movementCost(material.stockType, batchUsed.unitCost),
          costAmount: movementCost(material.stockType, batchUsed.costAmount),
        },
      });
    }

    await applyMaterialWarehouseDelta(tx, companyId, line.materialId, destinationWarehouse.warehouseId, qtyBase);

    lineResults.push({
      materialId: line.materialId,
      materialName: material.name,
      transferredQty: qtyBase,
      transferOutId: transferOutTxn.id,
      transferInId: transferInTxn.id,
    });
  }

  return {
    transferGroupId,
    transferNumber: document?.number ?? null,
    sourceWarehouse: sourceWarehouse.warehouseName,
    destinationWarehouse: destinationWarehouse.warehouseName,
    lines: lineResults,
  };
}
