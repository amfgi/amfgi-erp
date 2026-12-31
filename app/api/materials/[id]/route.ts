import { auth }              from '@/auth';
import { costsFor } from '@/lib/permissions/materialCost';
import { prisma } from '@/lib/db/prisma';
import { successResponse, errorResponse } from '@/lib/utils/apiResponse';
import { serializeMaterialUoms } from '@/lib/utils/materialUom';
import type { MaterialUomWithUnit } from '@/lib/utils/materialUom';
import { minimumAboveSalePrice } from '@/lib/materials/minimumPrice';
import { decimalEqualsNullable, decimalToNumber, decimalToNumberOrZero } from '@/lib/utils/decimal';
import { resolveCategoryRef, resolveWarehouseRef } from '@/lib/materialMasterData';
import {
  countMaterialBlockingLinks,
  permanentlyDeleteMaterial,
} from '@/lib/materials/permanentlyDeleteMaterial';
import { materialBatchStock } from '@/lib/stock/materialBatchStock';
import { transferIdFromMeta, warehouseTransferRefs } from '@/lib/stock/warehouseTransferDocument';
import { saveTradeUnits } from '@/lib/materials/materialUnits';
import { publishLiveUpdate } from '@/lib/live-updates/server';
import { materialLedgerStatus, saveMaterialAccounts } from '@/lib/accounting/materialLedgers';
import { AccountingError } from '@/lib/accounting/service';
import { isDynamicStockAssembly, recalculateAssemblyAncestorsTx } from '@/lib/utils/materialAssembly';
import { z }                 from 'zod';

const UpdateSchema = z.object({
  name:                z.string().min(1).max(100).optional(),
  description:         z.string().max(500).nullable().optional(),
  unit:                z.string().min(1).max(20).optional(),
  category:            z.string().min(1).max(100).nullable().optional(),
  categoryId:          z.string().min(1).max(100).optional(),
  warehouse:           z.string().min(1).max(100).nullable().optional(),
  warehouseId:         z.string().min(1).max(100).optional(),
  stockType:           z.string().min(1).max(50).optional(),
  allowNegativeConsumption: z.boolean().optional(),
  externalItemName:    z.string().min(1).max(100).nullable().optional(),
  ids:                 z.string().max(2000).nullable().optional(),
  unitCost:            z.number().finite().min(0).optional(),
  salePrice:           z.number().finite().min(0).nullable().optional(),
  minSalePrice:        z.number().finite().min(0).nullable().optional(),
  reorderLevel:        z.number().finite().min(0).nullable().optional(),
  netWeight:           z.number().finite().min(0).nullable().optional(),
  grossWeight:         z.number().finite().min(0).nullable().optional(),
  dimension:           z.string().max(100).nullable().optional(),
  assemblyOutputQuantity: z.number().finite().positive().optional(),
  assemblyOverheadPercent: z.number().finite().min(0).optional(),
  assemblyUseDynamicCost: z.boolean().optional(),
  isActive: z.boolean().optional(),
  imageUrl: z.string().url().nullable().optional(),
  attachmentUrl: z.string().url().optional(),
  attachmentName: z.string().min(1).max(255).optional(),
  attachmentMimeType: z.string().min(1).max(150).optional(),
  photoGallery: z
    .array(
      z.object({
        url: z.string().url(),
        fileName: z.string().min(1).max(255),
        mimeType: z.string().min(1).max(150),
      })
    )
    .optional(),
  documentFiles: z
    .array(
      z.object({
        url: z.string().url(),
        fileName: z.string().min(1).max(255),
        mimeType: z.string().min(1).max(150),
      })
    )
    .optional(),
  incomeAccountId: optionalAccountId(),
  cogsAccountId: optionalAccountId(),
  inventoryAccountId: optionalAccountId(),
  buyingUnitId: z.string().min(1).nullable().optional(),
  sellingUnitId: z.string().min(1).nullable().optional(),
});

function optionalAccountId() {
  return z.preprocess(
    (value) => {
      if (value == null) return undefined;
      if (typeof value !== 'string') return value;
      const trimmed = value.trim();
      return trimmed.length === 0 ? undefined : trimmed;
    },
    z.string().min(1).optional(),
  );
}

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  if (!session.user.isSuperAdmin && !session.user.permissions.includes('material.view')) {
    return errorResponse('Forbidden', 403);
  }

  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);

  const { id } = await params;
  const companyId = session.user.activeCompanyId;
  const owned = await prisma.material.findUnique({
    where: { id },
    select: { companyId: true },
  });
  if (!owned || owned.companyId !== companyId) {
    return errorResponse('Material not found', 404);
  }

  const material = await prisma.material.findUnique({
    where: { id },
    include: {
      materialUoms: {
        include: { unit: { select: { id: true, name: true } } },
        orderBy: [{ isBase: 'desc' }, { createdAt: 'asc' }],
      },
      materialWarehouseStocks: {
        select: {
          warehouseId: true,
          currentStock: true,
          warehouse: { select: { name: true } },
        },
      },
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
          warehouse: { select: { name: true } },
          supplierRef: { select: { name: true } },
        },
      },
    },
  });

  if (!material || material.companyId !== companyId) {
    return errorResponse('Material not found', 404);
  }

  const transfers = await warehouseTransferRefs(
    prisma,
    companyId,
    material.stockBatches.map((batch) => transferIdFromMeta(batch.meta)).filter((id): id is string => id !== null),
  );
  const ledger = await materialLedgerStatus(prisma, companyId, {
    id: material.id,
    name: material.name,
    stockType: material.stockType,
    incomeAccountId: material.incomeAccountId,
    cogsAccountId: material.cogsAccountId,
    inventoryAccountId: material.inventoryAccountId,
  });

  const { materialUoms, materialWarehouseStocks, stockBatches, ...rest } = material;
  return successResponse(costsFor(session.user, {
    ...rest,
    ...ledger,
    batchStock: materialBatchStock({
      stockType: material.stockType,
      currentStock: decimalToNumberOrZero(material.currentStock),
      unitCost: decimalToNumberOrZero(material.unitCost),
      batches: stockBatches.map((batch) => ({
        id: batch.id,
        batchNumber: batch.batchNumber,
        warehouseId: batch.warehouseId,
        warehouseName: batch.warehouse?.name ?? null,
        quantityAvailable: decimalToNumberOrZero(batch.quantityAvailable),
        unitCost: decimalToNumberOrZero(batch.unitCost),
        receiptNumber: batch.receiptNumber,
        supplierName: batch.supplierRef?.name ?? batch.supplier,
        transfer: transfers.get(transferIdFromMeta(batch.meta) ?? '') ?? null,
        receivedDate: batch.receivedDate,
        createdAt: batch.createdAt,
      })),
    }),
    materialUoms: serializeMaterialUoms(materialUoms as MaterialUomWithUnit[]),
    materialWarehouseStocks: materialWarehouseStocks.map(({ warehouse, ...row }) => ({
      ...row,
      warehouseName: warehouse.name,
    })),
  }, ['value']));
}

export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  if (!session.user.isSuperAdmin && !session.user.permissions.includes('material.edit')) {
    return errorResponse('Forbidden', 403);
  }

  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);

  const { id } = await params;
  const body   = await req.json();
  const parsed = UpdateSchema.safeParse(body);
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message ?? 'Validation error', 422);

  // Verify material belongs to this company
  const existing = await prisma.material.findUnique({ where: { id } });
  if (!existing || existing.companyId !== session.user.activeCompanyId) {
    return errorResponse('Material not found', 404);
  }

  if (parsed.data.salePrice !== undefined || parsed.data.minSalePrice !== undefined) {
    const problem = minimumAboveSalePrice({
      stockType: parsed.data.stockType ?? existing.stockType,
      salePrice: parsed.data.salePrice !== undefined ? parsed.data.salePrice : decimalToNumber(existing.salePrice) ?? null,
      minSalePrice: parsed.data.minSalePrice !== undefined ? parsed.data.minSalePrice : decimalToNumber(existing.minSalePrice) ?? null,
    });
    if (problem) return errorResponse(problem, 422);
  }

  // If renaming, check uniqueness in this company
  if (parsed.data.name && parsed.data.name !== existing.name) {
    const duplicate = await prisma.material.findUnique({
      where: {
        companyId_name: {
          companyId: session.user.activeCompanyId,
          name: parsed.data.name,
        },
      },
    });
    if (duplicate && duplicate.id !== existing.id) {
      if (duplicate.isActive) {
        return errorResponse('Material with this name already exists', 409);
      }
      const blockingLinks = await countMaterialBlockingLinks(prisma, {
        companyId: session.user.activeCompanyId,
        materialId: duplicate.id,
      });
      if (blockingLinks > 0) {
        return errorResponse(
          'An inactive material with this name still has stock history and blocks the rename.',
          409
        );
      }
    }
  }

  const companyId = session.user.activeCompanyId;
  const changedBy = session.user.name || session.user.email || session.user.id;
  const nextStockType = parsed.data.stockType ?? existing.stockType;
  const nextDynamicCost =
    parsed.data.assemblyUseDynamicCost !== undefined
      ? parsed.data.assemblyUseDynamicCost
      : existing.assemblyUseDynamicCost;
  const dynamicAssembly = isDynamicStockAssembly(nextStockType, nextDynamicCost);
  const previousUnitCost = decimalToNumberOrZero(existing.unitCost);
  const nextUnitCost =
    parsed.data.unitCost !== undefined ? (decimalToNumber(parsed.data.unitCost) ?? null) : undefined;

  try {
    await prisma.$transaction(async (tx) => {
      const categoryRef =
        parsed.data.category !== undefined || parsed.data.categoryId !== undefined
          ? await resolveCategoryRef(tx, companyId, {
              id: parsed.data.categoryId,
              name: parsed.data.category,
            })
          : null;
      const warehouseRef =
        parsed.data.warehouse !== undefined || parsed.data.warehouseId !== undefined
          ? await resolveWarehouseRef(tx, companyId, {
              id: parsed.data.warehouseId,
              name: parsed.data.warehouse,
            })
          : null;

      const { incomeAccountId, cogsAccountId, inventoryAccountId, buyingUnitId, sellingUnitId, ...materialInput } = parsed.data;
      await saveMaterialAccounts(tx, {
        companyId,
        materialId: id,
        userId: session.user.id ?? null,
        previousStockType: existing.stockType,
        stockType: nextStockType,
        incomeAccountId,
        cogsAccountId,
        inventoryAccountId,
      });
      await tx.material.update({
        where: { id },
        data: {
          ...materialInput,
          category: categoryRef ? categoryRef.categoryName : undefined,
          categoryId: categoryRef ? categoryRef.categoryId : undefined,
          warehouse: warehouseRef ? warehouseRef.warehouseName : undefined,
          warehouseId: warehouseRef ? warehouseRef.warehouseId : undefined,
          unitCost: dynamicAssembly ? undefined : nextUnitCost,
          reorderLevel: parsed.data.reorderLevel !== undefined ? decimalToNumber(parsed.data.reorderLevel) ?? null : undefined,
          netWeight:
            parsed.data.netWeight !== undefined ? decimalToNumber(parsed.data.netWeight) ?? null : undefined,
          grossWeight:
            parsed.data.grossWeight !== undefined ? decimalToNumber(parsed.data.grossWeight) ?? null : undefined,
          dimension:
            parsed.data.dimension !== undefined ? (parsed.data.dimension?.trim() || null) : undefined,
          ids: parsed.data.ids !== undefined ? (parsed.data.ids?.trim() || null) : undefined,
          assemblyOutputQuantity:
            parsed.data.assemblyOutputQuantity !== undefined
              ? decimalToNumber(parsed.data.assemblyOutputQuantity) ?? 1
              : undefined,
          assemblyOverheadPercent:
            parsed.data.assemblyOverheadPercent !== undefined
              ? decimalToNumber(parsed.data.assemblyOverheadPercent) ?? 0
              : undefined,
          assemblyUseDynamicCost: parsed.data.assemblyUseDynamicCost,
        },
      });

      if (
        !dynamicAssembly &&
        nextUnitCost !== undefined &&
        nextUnitCost !== null &&
        !decimalEqualsNullable(previousUnitCost, nextUnitCost)
      ) {
        await tx.priceLog.create({
          data: {
            companyId,
            materialId: id,
            previousPrice: previousUnitCost,
            currentPrice: nextUnitCost,
            source: 'manual',
            changedBy,
          },
        });
      }

      if (!dynamicAssembly && (parsed.data.unitCost !== undefined || parsed.data.assemblyOverheadPercent !== undefined)) {
        await recalculateAssemblyAncestorsTx(tx, companyId, id, changedBy);
      }

      if (parsed.data.unit !== undefined) {
        const name = parsed.data.unit.trim();
        const unitRow = await tx.unit.findUnique({
          where: { companyId_name: { companyId, name } },
        });
        if (unitRow) {
          const base = await tx.materialUom.findFirst({
            where: { materialId: id, isBase: true },
          });
          if (base) {
            const taken = await tx.materialUom.findFirst({
              where: { materialId: id, unitId: unitRow.id, NOT: { id: base.id } },
            });
            if (taken) {
              throw new Error(
                'That unit is already used as a packaging UOM for this material. Remove or change the derived UOM first.'
              );
            }
            await tx.materialUom.update({
              where: { id: base.id },
              data: { unitId: unitRow.id },
            });
          } else {
            await tx.materialUom.create({
              data: {
                companyId,
                materialId: id,
                unitId: unitRow.id,
                isBase: true,
                parentUomId: null,
                factorToParent: 1,
              },
            });
          }
        }
      }

      await saveTradeUnits(tx, id, { buyingUnitId, sellingUnitId });
    });
  } catch (e: unknown) {
    if (e instanceof AccountingError) return errorResponse(e.message, e.status);
    return errorResponse(e instanceof Error ? e.message : 'Update failed', 400);
  }

  const out = await prisma.material.findUnique({
    where: { id },
    include: {
      materialUoms: {
        include: { unit: { select: { id: true, name: true } } },
        orderBy: [{ isBase: 'desc' }, { createdAt: 'asc' }],
      },
    },
  });
  if (!out) return errorResponse('Material not found', 404);
  const { materialUoms, ...rest } = out;
  if (!dynamicAssembly) {
    publishLiveUpdate({
      companyId,
      channel: 'stock',
      entity: 'material',
      action: 'updated',
    });
  }
  return successResponse({
    ...rest,
    materialUoms: serializeMaterialUoms(materialUoms as MaterialUomWithUnit[]),
  });
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  if (!session.user.isSuperAdmin && !session.user.permissions.includes('material.delete')) {
    return errorResponse('Forbidden', 403);
  }

  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);

  const { id } = await params;
  const body = await req.json().catch(() => ({}));
  const deactivate = body?.deactivate === true;

  // Verify material belongs to this company
  const material = await prisma.material.findUnique({ where: { id } });
  if (!material || material.companyId !== session.user.activeCompanyId) {
    return errorResponse('Material not found', 404);
  }

  const companyId = session.user.activeCompanyId;

  if (deactivate) {
    if (!material.isActive) {
      return successResponse({ deleted: false, deactivated: true, message: 'Material is already inactive' });
    }
    await prisma.material.update({
      where: { id },
      data: { isActive: false },
    });
    publishLiveUpdate({
      companyId,
      channel: 'stock',
      entity: 'material',
      action: 'updated',
    });
    return successResponse({
      deleted: false,
      deactivated: true,
      permanent: false,
      message: 'Material deactivated',
    });
  }

  // Check for linked transactions
  const txnCount = await prisma.transaction.count({
    where: {
      materialId: id,
      companyId,
    },
  });

  if (txnCount > 0) {
    return errorResponse(
      'This material has transaction history and cannot be deleted. Deactivate it instead.',
      409
    );
  }

  const blockingLinks = await countMaterialBlockingLinks(prisma, { companyId, materialId: id });
  if (blockingLinks > 0) {
    return errorResponse(
      'Cannot delete: this material is still linked to delivery notes or job tracking records.',
      400
    );
  }

  await prisma.$transaction(async (tx) => {
    await permanentlyDeleteMaterial(tx, { companyId, materialId: id, userId: session.user.id ?? null });
  });

  publishLiveUpdate({
    companyId,
    channel: 'stock',
    entity: 'material',
    action: 'deleted',
  });
  return successResponse({ deleted: true, permanent: true });
}
