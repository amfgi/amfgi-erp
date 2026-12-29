/**
 * Inter-company transfer endpoint.
 * Deducts source stock using FIFO batches and recreates inbound batches in the destination company.
 */
import { auth } from '@/auth';
import { prisma } from '@/lib/db/prisma';
import { readCompanyOperationalSettings } from '@/lib/utils/companyOperationalSettings';
import { successResponse, errorResponse } from '@/lib/utils/apiResponse';
import { calculateFIFOConsumption, FIFO_BATCH_ORDER } from '@/lib/utils/fifoConsumption';
import { buildTransactionActorFields } from '@/lib/utils/auditActor';
import { decimalEqualsNullable, decimalToNumberOrZero } from '@/lib/utils/decimal';
import { resolveQuantityToBase } from '@/lib/utils/materialUomDb';
import { createBatchData } from '@/lib/utils/stockBatchManagement';
import { ensureCategoryRef, ensureWarehouseRef } from '@/lib/materialMasterData';
import { applyMaterialWarehouseDelta, resolveEffectiveWarehouse } from '@/lib/warehouses/stockWarehouses';
import { publishLiveUpdate } from '@/lib/live-updates/server';
import { z } from 'zod';
import { ensureAccountingDefaults } from '@/lib/accounting/defaults';
import { saveMaterialAccounts } from '@/lib/accounting/materialLedgers';
import { isNonStock, movementCost } from '@/lib/materials/nonStock';

const TransferSchema = z.object({
  sourceCompanyId: z.string().optional(),
  destinationCompanyId: z.string().min(1),
  sourceWarehouseId: z.string().min(1),
  destinationWarehouseId: z.string().min(1),
  destinationWarehouse: z.string().max(100).optional(),
  materialId: z.string().min(1),
  quantity: z.number().min(0.001),
  quantityUomId: z.string().optional(),
  notes: z.string().max(20000).optional(),
  date: z.string().optional(),
});

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

async function getWarehouseNameIfExists(tx: Tx, companyId: string, warehouseName?: string | null) {
  const name = warehouseName?.trim();
  if (!name) return null;
  const warehouse = await tx.warehouse.findFirst({
    where: {
      companyId,
      name,
      isActive: true,
    },
    select: { name: true },
  });
  return warehouse?.name ?? null;
}

async function ensureUnit(tx: Tx, companyId: string, unitName: string) {
  const name = unitName.trim();
  return tx.unit.upsert({
    where: { companyId_name: { companyId, name } },
    update: { isActive: true },
    create: { companyId, name, isActive: true },
  });
}

async function syncMaterialUoms(
  tx: Tx,
  sourceMaterialId: string,
  destinationMaterialId: string,
  sourceCompanyId: string,
  destinationCompanyId: string
) {
  const sourceUoms = await tx.materialUom.findMany({
    where: { companyId: sourceCompanyId, materialId: sourceMaterialId },
    include: { unit: true },
    orderBy: [{ isBase: 'desc' }, { createdAt: 'asc' }],
  });

  if (sourceUoms.length === 0) return;

  const destinationUoms = await tx.materialUom.findMany({
    where: { companyId: destinationCompanyId, materialId: destinationMaterialId },
  });

  const byUnitId = new Map(destinationUoms.map((row) => [row.unitId, row]));
  const createdIdMap = new Map<string, string>();

  for (const sourceUom of sourceUoms) {
    const destUnit = await ensureUnit(tx, destinationCompanyId, sourceUom.unit.name);
    const existing = byUnitId.get(destUnit.id);

    if (existing) {
      createdIdMap.set(sourceUom.id, existing.id);
      continue;
    }

    const parentDestId = sourceUom.parentUomId ? createdIdMap.get(sourceUom.parentUomId) ?? null : null;
    const created = await tx.materialUom.create({
      data: {
        companyId: destinationCompanyId,
        materialId: destinationMaterialId,
        unitId: destUnit.id,
        isBase: sourceUom.isBase,
        parentUomId: parentDestId,
        factorToParent: sourceUom.factorToParent,
      },
    });

    byUnitId.set(destUnit.id, created);
    createdIdMap.set(sourceUom.id, created.id);
  }
}

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  if (!session.user.isSuperAdmin && !session.user.permissions.includes('transaction.transfer')) {
    return errorResponse('Forbidden', 403);
  }

  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);

  const body = await req.json();
  const parsed = TransferSchema.safeParse(body);
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message ?? 'Validation error', 422);

  const {
    sourceCompanyId,
    destinationCompanyId,
    sourceWarehouseId,
    destinationWarehouseId,
    destinationWarehouse,
    materialId,
    quantity,
    quantityUomId,
    notes,
    date,
  } = parsed.data;

  const txDate = date ? new Date(date) : new Date();
  const srcCompanyId = sourceCompanyId || session.user.activeCompanyId;

  try {
    const actorFields = buildTransactionActorFields(session.user);
    let createdDestinationMaterial: { id: string; name: string } | null = null;
    const result = await prisma.$transaction(async (tx) => {
      const srcCompany = await tx.company.findUnique({ where: { id: srcCompanyId } });
      if (!srcCompany) throw new Error('Source company not found');

      const destCompany = await tx.company.findUnique({ where: { id: destinationCompanyId } });
      if (!destCompany) throw new Error('Destination company not found');
      if (!destCompany.isActive) throw new Error('Destination company is inactive');

      if (srcCompanyId === destinationCompanyId) {
        throw new Error('Source and destination cannot be the same');
      }

      // The cost is copied as it is, so it only means the same when both companies use one currency.
      const sourceCurrency = readCompanyOperationalSettings(srcCompany.operationalSettings).currencyCode;
      const destinationCurrency = readCompanyOperationalSettings(destCompany.operationalSettings).currencyCode;
      if (sourceCurrency !== destinationCurrency) {
        throw new Error(`${srcCompany.name} uses ${sourceCurrency} and ${destCompany.name} uses ${destinationCurrency}. Stock can be transferred only between companies with the same default currency.`);
      }

      const srcMaterial = await tx.material.findUnique({
        where: { id: materialId },
        include: {
          materialUoms: {
            include: { unit: true },
            orderBy: [{ isBase: 'desc' }, { createdAt: 'asc' }],
          },
        },
      });
      if (!srcMaterial) throw new Error('Material not found in source company');
      if (srcMaterial.companyId !== srcCompany.id) {
        throw new Error('Material does not belong to source company');
      }

      const qtyBase = await resolveQuantityToBase(tx, materialId, quantity, quantityUomId);
      const sourceCurrentStock = decimalToNumberOrZero(srcMaterial.currentStock);
      if (!srcMaterial.allowNegativeConsumption && sourceCurrentStock < qtyBase) {
        throw new Error(`Insufficient stock. Available: ${sourceCurrentStock} ${srcMaterial.unit}`);
      }
      const sourceWarehouse = await resolveEffectiveWarehouse(tx, {
        companyId: srcCompanyId,
        materialId,
        warehouseId: sourceWarehouseId,
      });

      if (isNonStock(srcMaterial.stockType)) await ensureAccountingDefaults(tx, srcCompanyId);

      let sourceBatches = await tx.stockBatch.findMany({
        where: {
          companyId: srcCompanyId,
          materialId,
          warehouseId: sourceWarehouse.warehouseId,
          quantityAvailable: { gt: 0 },
        },
        orderBy: FIFO_BATCH_ORDER,
      });

      if (sourceBatches.length === 0 && sourceCurrentStock > 0) {
        const openingUnitCost = decimalToNumberOrZero(srcMaterial.unitCost);
        sourceBatches = [
          await tx.stockBatch.create({
            data: {
              companyId: srcCompanyId,
              materialId,
              warehouseId: sourceWarehouse.warehouseId,
              batchNumber: `OPENING-${materialId}-${Date.now()}`,
              quantityReceived: sourceCurrentStock,
              quantityAvailable: sourceCurrentStock,
              unitCost: openingUnitCost,
              totalCost: sourceCurrentStock * openingUnitCost,
              receivedDate: new Date('2020-01-01'),
              supplier: 'Opening Balance',
              notes: 'Auto-created opening balance for inter-company transfer',
            },
          }),
        ];
      }

      const availableFromBatches = sourceBatches.reduce(
        (sum, batch) => sum + decimalToNumberOrZero(batch.quantityAvailable),
        0
      );
      const quantityFromBatches = srcMaterial.allowNegativeConsumption
        ? Math.min(qtyBase, availableFromBatches)
        : qtyBase;
      const shortfallQuantity = Math.max(0, qtyBase - quantityFromBatches);
      const fallbackUnitCost = decimalToNumberOrZero(srcMaterial.unitCost);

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
              quantityFromBatches
            )
          : {
              totalCost: 0,
              averageCost: 0,
              batchesUsed: [],
            };

      if (!srcMaterial.allowNegativeConsumption && fifoResult.batchesUsed.length === 0) {
        throw new Error(`Cannot fulfill ${qtyBase} ${srcMaterial.unit} of ${srcMaterial.name}`);
      }
      const consumedQty = fifoResult.batchesUsed.reduce(
        (sum, batch) => sum + decimalToNumberOrZero(batch.quantityFromBatch),
        0
      );
      if (!srcMaterial.allowNegativeConsumption && consumedQty < qtyBase) {
        throw new Error(`Insufficient FIFO batches for ${srcMaterial.name}. Available in batches: ${consumedQty} ${srcMaterial.unit}`);
      }
      const totalCost = fifoResult.totalCost + shortfallQuantity * fallbackUnitCost;
      const averageCost = qtyBase > 0 ? totalCost / qtyBase : 0;

      const categoryRef = await ensureCategoryRef(tx, destinationCompanyId, srcMaterial.category);
      await ensureUnit(tx, destinationCompanyId, srcMaterial.unit);

      let destMaterial = await tx.material.findFirst({
        where: {
          companyId: destinationCompanyId,
          name: srcMaterial.name,
        },
      });

      const inboundWarehouse =
        destinationWarehouse?.trim() ||
        (await getWarehouseNameIfExists(tx, destinationCompanyId, destMaterial?.warehouse)) ||
        (await getWarehouseNameIfExists(tx, destinationCompanyId, srcMaterial.warehouse)) ||
        null;
      const warehouseRef = await ensureWarehouseRef(tx, destinationCompanyId, inboundWarehouse);
      const destinationWarehouseResolved = await resolveEffectiveWarehouse(tx, {
        companyId: destinationCompanyId,
        materialId: destMaterial?.id,
        warehouseId: destinationWarehouseId ?? warehouseRef.warehouseId ?? undefined,
        warehouseName: destinationWarehouse,
      });

      const previousPrice = decimalToNumberOrZero(destMaterial?.unitCost);
      const nextPrice = decimalToNumberOrZero(averageCost) || decimalToNumberOrZero(srcMaterial.unitCost);

      if (!destMaterial) {
        destMaterial = await tx.material.create({
          data: {
            companyId: destinationCompanyId,
            name: srcMaterial.name,
            unit: srcMaterial.unit,
            description: srcMaterial.description,
            unitCost: nextPrice,
            category: categoryRef.categoryName,
            categoryId: categoryRef.categoryId,
            warehouse: warehouseRef.warehouseName,
            warehouseId: warehouseRef.warehouseId,
            stockType: srcMaterial.stockType,
            allowNegativeConsumption: srcMaterial.allowNegativeConsumption,
            externalItemName: srcMaterial.externalItemName,
            currentStock: 0,
            reorderLevel: srcMaterial.reorderLevel,
            isActive: true,
          },
        });
        createdDestinationMaterial = { id: destMaterial.id, name: destMaterial.name };
      } else {
        await saveMaterialAccounts(tx, {
          companyId: destinationCompanyId,
          materialId: destMaterial.id,
          userId: session.user.id ?? null,
          previousStockType: destMaterial.stockType,
          stockType: srcMaterial.stockType,
        });
        destMaterial = await tx.material.update({
          where: { id: destMaterial.id },
          data: {
            description: srcMaterial.description,
            unit: srcMaterial.unit,
            category: categoryRef.categoryName,
            categoryId: categoryRef.categoryId,
            warehouse: warehouseRef.warehouseName ?? destMaterial.warehouse,
            warehouseId: warehouseRef.warehouseId ?? destMaterial.warehouseId,
            stockType: srcMaterial.stockType,
            allowNegativeConsumption: srcMaterial.allowNegativeConsumption,
            externalItemName: srcMaterial.externalItemName,
            reorderLevel: srcMaterial.reorderLevel,
            unitCost: nextPrice,
            isActive: true,
          },
        });
      }

      await syncMaterialUoms(tx, srcMaterial.id, destMaterial.id, srcCompanyId, destinationCompanyId);

      const changedBy = session.user.name || session.user.email || session.user.id;

      const transferOutTxn = await tx.transaction.create({
        data: {
          companyId: srcCompanyId,
          type: 'TRANSFER_OUT',
          materialId,
          warehouseId: sourceWarehouse.warehouseId,
          quantity: qtyBase,
          counterpartCompany: destCompany.slug,
          notes: notes || null,
          date: txDate,
          ...actorFields,
          totalCost: movementCost(srcMaterial.stockType, totalCost),
          averageCost: movementCost(srcMaterial.stockType, averageCost),
        },
      });

      for (const batchUsed of fifoResult.batchesUsed) {
        const batchUpdateResult = await tx.stockBatch.updateMany({
          where: {
            id: String(batchUsed.batchId),
            quantityAvailable: {
              gte: batchUsed.quantityFromBatch,
            },
          },
          data: {
            quantityAvailable: {
              decrement: batchUsed.quantityFromBatch,
            },
          },
        });
        if (batchUpdateResult.count === 0) {
          throw new Error(
            `Stock changed while transferring ${srcMaterial.name}. Please refresh and retry.`
          );
        }

        await tx.transactionBatch.create({
          data: {
            transactionId: transferOutTxn.id,
            batchId: String(batchUsed.batchId),
            batchNumber: batchUsed.batchNumber,
            quantityFromBatch: batchUsed.quantityFromBatch,
            unitCost: movementCost(srcMaterial.stockType, batchUsed.unitCost),
            costAmount: movementCost(srcMaterial.stockType, batchUsed.costAmount),
          },
        });
      }

      if (srcMaterial.allowNegativeConsumption) {
        await tx.material.update({
          where: { id: materialId },
          data: {
            currentStock: {
              decrement: qtyBase,
            },
          },
        });
      } else {
        const sourceStockUpdateResult = await tx.material.updateMany({
          where: {
            id: materialId,
            currentStock: {
              gte: qtyBase,
            },
          },
          data: {
            currentStock: {
              decrement: qtyBase,
            },
          },
        });
        if (sourceStockUpdateResult.count === 0) {
          throw new Error(
            `Insufficient stock for ${srcMaterial.name}. Stock changed by another user; refresh and retry.`
          );
        }
      }
      await applyMaterialWarehouseDelta(tx, srcCompanyId, materialId, sourceWarehouse.warehouseId, -qtyBase);

      await tx.material.update({
        where: { id: destMaterial.id },
        data: {
          currentStock: {
            increment: qtyBase,
          },
          unitCost: nextPrice,
        },
      });
      await applyMaterialWarehouseDelta(
        tx,
        destinationCompanyId,
        destMaterial.id,
        destinationWarehouseResolved.warehouseId,
        qtyBase
      );

      const transferInTxn = await tx.transaction.create({
        data: {
          companyId: destinationCompanyId,
          type: 'TRANSFER_IN',
          materialId: destMaterial.id,
          warehouseId: destinationWarehouseResolved.warehouseId,
          quantity: qtyBase,
          counterpartCompany: srcCompany.slug,
          notes: notes || null,
          date: txDate,
          ...actorFields,
          totalCost: movementCost(srcMaterial.stockType, totalCost),
          averageCost: movementCost(srcMaterial.stockType, averageCost),
        },
      });

      for (const batchUsed of fifoResult.batchesUsed) {
        const inboundBatch = await tx.stockBatch.create({
          data: {
            companyId: destinationCompanyId,
            warehouseId: destinationWarehouseResolved.warehouseId,
            ...createBatchData({
              materialId: destMaterial.id,
              quantity: batchUsed.quantityFromBatch,
              unitCost: batchUsed.unitCost,
              receivedDate: txDate,
              receiptNumber: `XFER-${transferOutTxn.id.slice(-8).toUpperCase()}`,
              notes: notes
                ? `Inter-company transfer from ${srcCompany.slug}: ${notes}`
                : `Inter-company transfer from ${srcCompany.slug}`,
            }),
          },
        });

        await tx.transactionBatch.create({
          data: {
            transactionId: transferInTxn.id,
            batchId: inboundBatch.id,
            batchNumber: inboundBatch.batchNumber,
            quantityFromBatch: batchUsed.quantityFromBatch,
            unitCost: movementCost(srcMaterial.stockType, batchUsed.unitCost),
            costAmount: movementCost(srcMaterial.stockType, batchUsed.costAmount),
          },
        });
      }

      if (!decimalEqualsNullable(previousPrice, nextPrice)) {
        await tx.priceLog.create({
          data: {
            companyId: destinationCompanyId,
            materialId: destMaterial.id,
            previousPrice,
            currentPrice: nextPrice,
            source: 'manual',
            changedBy,
            notes: notes
              ? `Inter-company transfer from ${srcCompany.slug}. ${notes}`
              : `Inter-company transfer from ${srcCompany.slug}`,
          },
        });
      }

      return {
        transferredQty: qtyBase,
        materialName: srcMaterial.name,
        sourceCompany: srcCompany.slug,
        destinationCompany: destCompany.slug,
        destMaterialId: destMaterial.id,
        createdDestinationMaterial,
      };
    });

    publishLiveUpdate({
      companyId: srcCompanyId,
      channel: 'stock',
      entity: 'transfer',
      action: 'created',
    });
    publishLiveUpdate({
      companyId: destinationCompanyId,
      channel: 'stock',
      entity: 'transfer',
      action: 'created',
    });

    return successResponse({
      transferredQty: result.transferredQty,
      materialName: result.materialName,
      sourceCompany: result.sourceCompany,
      destinationCompany: result.destinationCompany,
      destMaterialId: result.destMaterialId,
    }, 201);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Transfer failed';
    return errorResponse(message, 400);
  }
}
