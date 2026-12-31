import { auth }              from '@/auth';
import { canViewMaterialCost, costsFor } from '@/lib/permissions/materialCost';
import { prisma } from '@/lib/db/prisma';
import { successResponse, errorResponse } from '@/lib/utils/apiResponse';
import { createPackingUnits, packingUnitsProblem, saveTradeUnits } from '@/lib/materials/materialUnits';
import { minimumAboveSalePrice } from '@/lib/materials/minimumPrice';
import { serializeMaterialUoms } from '@/lib/utils/materialUom';
import type { MaterialUomWithUnit } from '@/lib/utils/materialUom';
import { decimalToNumber, decimalToNumberOrZero } from '@/lib/utils/decimal';
import { resolveCategoryRef, resolveWarehouseRef } from '@/lib/materialMasterData';
import {
  countMaterialBlockingLinks,
  permanentlyDeleteMaterial,
} from '@/lib/materials/permanentlyDeleteMaterial';
import { applyMaterialWarehouseDelta } from '@/lib/warehouses/stockWarehouses';
import { canViewFormulaMaterialsApi } from '@/lib/permissions/stockModuleAccess';
import { publishLiveUpdate } from '@/lib/live-updates/server';
import { postMaterialOpeningStock } from '@/lib/accounting/inventoryLedger';
import { newMaterialAccounts } from '@/lib/accounting/materialLedgers';
import { AccountingError } from '@/lib/accounting/service';
import { isDynamicStockAssembly } from '@/lib/utils/materialAssembly';
import { lowStockMaterialsFromSql } from '@/lib/stock/lowStock';
import { sortMaterialsByProductPriority, sortMaterialsBySearchRelevance } from '@/lib/pagination/materialSearchRelevance';
import { buildMaterialListOrderBy } from '@/lib/pagination/materialListSort';
import { parseListLimit, parseListOffset } from '@/lib/pagination/serverList';
import type { Prisma } from '@prisma/client';
import { Prisma as PrismaSql } from '@prisma/client';
import { z } from 'zod';

const materialListInclude = {
  materialUoms: {
    include: { unit: { select: { id: true, name: true } } },
    orderBy: [{ isBase: 'desc' as const }, { createdAt: 'asc' as const }],
  },
  materialWarehouseStocks: {
    select: {
      warehouseId: true,
      currentStock: true,
    },
  },
} satisfies Prisma.MaterialInclude;

function serializeMaterialListRow({
  materialUoms,
  materialWarehouseStocks,
  ...m
}: Prisma.MaterialGetPayload<{ include: typeof materialListInclude }>) {
  return {
    ...m,
    materialUoms: serializeMaterialUoms(materialUoms as MaterialUomWithUnit[]),
    materialWarehouseStocks,
  };
}

function buildMaterialListWhere(
  companyId: string,
  search: string,
  lowStockIds?: string[],
): Prisma.MaterialWhereInput {
  const where: Prisma.MaterialWhereInput = {
    companyId,
    isActive: true,
    ...(lowStockIds ? { id: { in: lowStockIds } } : {}),
  };

  if (!search) return where;

  return {
    ...where,
    OR: [
      { name: { contains: search, mode: 'insensitive' } },
      { description: { contains: search, mode: 'insensitive' } },
      { category: { contains: search, mode: 'insensitive' } },
      { externalItemName: { contains: search, mode: 'insensitive' } },
    ],
  };
}

/** A search from the Product column of a proforma or invoice: IDs, item name, external item name, description. */
async function searchMaterialsByProduct(companyId: string, search: string, offset: number, limit: number) {
  // % and _ are typed as part of an ID here, not as wildcards.
  const contains = { contains: search.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' as const };
  // Every match is ranked before the page is cut, so an IDs match is never left behind on a later page.
  const matches = await prisma.material.findMany({
    where: { companyId, isActive: true, OR: [{ ids: contains }, { name: contains }, { externalItemName: contains }, { description: contains }] },
    select: { id: true, ids: true, name: true, externalItemName: true, description: true },
  });
  const pageIds = sortMaterialsByProductPriority(matches, search).slice(offset, offset + limit).map((row) => row.id);
  const materials = await prisma.material.findMany({ where: { companyId, id: { in: pageIds } }, include: materialListInclude });
  const byId = new Map(materials.map((material) => [material.id, serializeMaterialListRow(material)]));
  return { items: pageIds.flatMap((id) => byId.get(id) ?? []), total: matches.length };
}

const MaterialSchema = z.object({
  name:                z.string().min(1).max(100),
  description:         z.string().max(500).optional(),
  unit:                z.string().min(1).max(20),
  category:            z.string().min(1).max(100).optional(),
  categoryId:          z.string().min(1).max(100).optional(),
  warehouse:           z.string().min(1).max(100).optional(),
  warehouseId:         z.string().min(1).max(100).optional(),
  stockType:           z.string().min(1).max(50),
  allowNegativeConsumption: z.boolean().optional(),
  externalItemName:    z.string().min(1).max(100).optional(),
  ids:                 z.string().max(2000).optional(),
  unitCost:            z.number().finite().min(0).optional(),
  salePrice:           z.number().finite().min(0).optional(),
  minSalePrice:        z.number().finite().min(0).optional(),
  reorderLevel:        z.number().finite().min(0).optional(),
  netWeight:           z.number().finite().min(0).optional(),
  grossWeight:         z.number().finite().min(0).optional(),
  dimension:           z.string().max(100).optional(),
  currentStock:        z.number().finite().min(0).optional(),
  assemblyOutputQuantity: z.number().finite().positive().optional(),
  assemblyOverheadPercent: z.number().finite().min(0).optional(),
  assemblyUseDynamicCost: z.boolean().optional(),
  imageUrl: z.string().url().optional(),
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
  packingUnits: z.array(z.object({
    unitId: z.string().min(1),
    parentUnitId: z.string().min(1).optional(),
    factorToParent: z.number().finite().positive(),
  })).max(20).optional(),
  buyingUnitId: z.string().min(1).optional(),
  sellingUnitId: z.string().min(1).optional(),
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

async function loadLowStockMaterialIds(companyId: string) {
  const idRows = await prisma.$queryRaw<Array<{ id: string }>>(
    PrismaSql.sql`SELECT id ${lowStockMaterialsFromSql(companyId)}`,
  );
  return idRows.map((row) => row.id);
}

export async function GET(req: Request) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  if (!canViewFormulaMaterialsApi(session.user.permissions, session.user.isSuperAdmin)) {
    return errorResponse('Forbidden', 403);
  }

  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);
  const companyId = session.user.activeCompanyId;

  const { searchParams } = new URL(req.url);
  const limitParam = searchParams.get('limit');
  const user = session.user;

  try {
    if (limitParam !== null) {
      const limit = parseListLimit(limitParam);
      const offset = parseListOffset(searchParams.get('offset'));
      const search = searchParams.get('search')?.trim() ?? '';
      if (search && searchParams.get('searchBy') === 'product') {
        return successResponse(costsFor(user, await searchMaterialsByProduct(companyId, search, offset, limit)));
      }
      const requestedSort = searchParams.get('sortBy');
      // The order alone would tell which materials cost more.
      const sortBy = requestedSort === 'unitCost' && !canViewMaterialCost(user.permissions, user.isSuperAdmin) ? null : requestedSort;
      const sortDir = searchParams.get('sortDir');
      const lowStockOnly = searchParams.get('stock') === 'low';
      let lowStockIds: string[] | undefined;
      if (lowStockOnly) {
        lowStockIds = await loadLowStockMaterialIds(companyId);
        if (lowStockIds.length === 0) {
          return successResponse({ items: [], total: 0 });
        }
      }
      const where = buildMaterialListWhere(companyId, search, lowStockIds);
      const orderBy = buildMaterialListOrderBy(sortBy, sortDir);

      const [total, materials] = await Promise.all([
        prisma.material.count({ where }),
        prisma.material.findMany({
          where,
          orderBy,
          skip: offset,
          take: limit,
          include: materialListInclude,
        }),
      ]);

      const rows = materials.map(serializeMaterialListRow);
      return successResponse(costsFor(user, {
        items: search ? sortMaterialsBySearchRelevance(rows, search) : rows,
        total,
      }));
    }

    const lowStockOnly = searchParams.get('stock') === 'low';
    const lowStockIds = lowStockOnly ? await loadLowStockMaterialIds(companyId) : undefined;
    if (lowStockIds && lowStockIds.length === 0) {
      return successResponse([]);
    }

    const materials = await prisma.material.findMany({
      where: {
        companyId,
        isActive: true,
        ...(lowStockIds ? { id: { in: lowStockIds } } : {}),
      },
      orderBy: { name: 'asc' },
      include: materialListInclude,
    });

    return successResponse(costsFor(user, materials.map(serializeMaterialListRow)));
  } catch {
    return errorResponse('Failed to fetch materials', 500);
  }
}

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  if (!session.user.isSuperAdmin && !session.user.permissions.includes('material.create')) {
    return errorResponse('Forbidden', 403);
  }

  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);

  const body   = await req.json();
  const parsed = MaterialSchema.safeParse(body);
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message ?? 'Validation error', 422);

  const minimumProblem = minimumAboveSalePrice({
    stockType: parsed.data.stockType,
    salePrice: parsed.data.salePrice ?? null,
    minSalePrice: parsed.data.minSalePrice ?? null,
  });
  if (minimumProblem) return errorResponse(minimumProblem, 422);

  // Check if an active material with this name already exists for this company.
  const existing = await prisma.material.findUnique({
    where: {
      companyId_name: {
        companyId: session.user.activeCompanyId,
        name: parsed.data.name,
      },
    },
  });
  if (existing?.isActive) {
    return errorResponse('Material with this name already exists', 409);
  }

  const companyId = session.user.activeCompanyId;

  if (existing && !existing.isActive) {
    const blockingLinks = await countMaterialBlockingLinks(prisma, {
      companyId,
      materialId: existing.id,
    });
    if (blockingLinks > 0) {
      return errorResponse(
        'An inactive material with this name still has stock history. Reactivate it or choose a different name.',
        409
      );
    }
  }

  const packingUnits = parsed.data.packingUnits ?? [];
  if (packingUnits.length > 0) {
    const units = await prisma.unit.findMany({ where: { companyId, isActive: true }, select: { id: true, name: true } });
    const problem = packingUnits.some((row) => !units.some((unit) => unit.id === row.unitId))
      ? 'Unit not found for this company'
      : packingUnitsProblem(units.find((unit) => unit.name === parsed.data.unit.trim())?.id, packingUnits);
    if (problem) return errorResponse(problem, 422);
  }
  const packed = new Set(packingUnits.map((row) => row.unitId));
  if ([parsed.data.buyingUnitId, parsed.data.sellingUnitId].some((unitId) => unitId && !packed.has(unitId))) {
    return errorResponse('The buying or selling unit is not one of this material\'s units', 422);
  }

  let material;
  try {
    material = await prisma.$transaction(async (tx) => {
    if (existing && !existing.isActive) {
      await permanentlyDeleteMaterial(tx, { companyId, materialId: existing.id, userId: session.user.id ?? null });
    }
    const categoryRef = await resolveCategoryRef(tx, companyId, {
      id: parsed.data.categoryId,
      name: parsed.data.category,
    });
    const warehouseRef = await resolveWarehouseRef(tx, companyId, {
      id: parsed.data.warehouseId,
      name: parsed.data.warehouse,
    });

    const accounts = await newMaterialAccounts(tx, {
      companyId,
      stockType: parsed.data.stockType,
      incomeAccountId: parsed.data.incomeAccountId,
      cogsAccountId: parsed.data.cogsAccountId,
      inventoryAccountId: parsed.data.inventoryAccountId,
    });
    const {
      incomeAccountId: _incomeAccountId,
      cogsAccountId: _cogsAccountId,
      inventoryAccountId: _inventoryAccountId,
      packingUnits: _packingUnits,
      buyingUnitId,
      sellingUnitId,
      ...materialInput
    } = parsed.data;

    const mat = await tx.material.create({
      data: {
        ...materialInput,
        incomeAccountId: accounts.incomeAccountId,
        cogsAccountId: accounts.cogsAccountId,
        inventoryAccountId: accounts.inventoryAccountId,
        allowNegativeConsumption: parsed.data.allowNegativeConsumption ?? false,
        externalItemName: parsed.data.externalItemName ?? null,
        ids: parsed.data.ids?.trim() || null,
        companyId,
        category: categoryRef.categoryName,
        categoryId: categoryRef.categoryId,
        warehouse: warehouseRef.warehouseName,
        warehouseId: warehouseRef.warehouseId,
        unitCost: decimalToNumber(parsed.data.unitCost) ?? null,
        reorderLevel: decimalToNumber(parsed.data.reorderLevel) ?? null,
        netWeight: decimalToNumber(parsed.data.netWeight) ?? null,
        grossWeight: decimalToNumber(parsed.data.grossWeight) ?? null,
        dimension: parsed.data.dimension?.trim() || null,
        currentStock: decimalToNumber(parsed.data.currentStock) ?? 0,
        assemblyOutputQuantity: decimalToNumber(parsed.data.assemblyOutputQuantity) ?? 1,
        assemblyOverheadPercent: decimalToNumber(parsed.data.assemblyOverheadPercent) ?? 0,
        assemblyUseDynamicCost: parsed.data.assemblyUseDynamicCost ?? true,
        isActive: true,
      },
    });

    const unitRow = await tx.unit.findUnique({
      where: {
        companyId_name: {
          companyId,
          name: parsed.data.unit.trim(),
        },
      },
    });
    if (unitRow) {
      await tx.materialUom.create({
        data: {
          companyId,
          materialId: mat.id,
          unitId: unitRow.id,
          isBase: true,
          parentUomId: null,
          factorToParent: 1,
        },
      });
    }

    await createPackingUnits(tx, { companyId, materialId: mat.id, rows: packingUnits });
    await saveTradeUnits(tx, mat.id, { buyingUnitId, sellingUnitId });

    const openingStock = decimalToNumberOrZero(parsed.data.currentStock);
    const openingUnitCost = decimalToNumber(parsed.data.unitCost) ?? null;
    const dynamicAssembly = isDynamicStockAssembly(
      parsed.data.stockType,
      parsed.data.assemblyUseDynamicCost ?? true
    );
    if (!dynamicAssembly && openingUnitCost !== null && openingUnitCost > 0) {
      await tx.priceLog.create({
        data: {
          companyId,
          materialId: mat.id,
          previousPrice: 0,
          currentPrice: openingUnitCost,
          source: 'manual',
          changedBy: session.user.name || session.user.email || session.user.id,
        },
      });
    }

    if (openingStock > 0 && warehouseRef.warehouseId) {
      await applyMaterialWarehouseDelta(
        tx,
        companyId,
        mat.id,
        warehouseRef.warehouseId,
        openingStock
      );

      const unitCost = decimalToNumberOrZero(parsed.data.unitCost);
      await tx.stockBatch.create({
        data: {
          materialId: mat.id,
          companyId,
          warehouseId: warehouseRef.warehouseId,
          batchNumber: `OPEN-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`,
          quantityReceived: openingStock,
          quantityAvailable: openingStock,
          unitCost,
          totalCost: openingStock * unitCost,
          supplier: 'Opening balance',
          receiptNumber: null,
          receivedDate: new Date(),
          expiryDate: null,
          notes: 'Created on material setup',
        },
      });
    }

    if (openingStock > 0) {
      await postMaterialOpeningStock(tx, {
        companyId,
        userId: session.user.id ?? null,
        key: `material-opening:${mat.id}`,
        materials: [{ materialId: mat.id, name: mat.name, value: openingStock * decimalToNumberOrZero(parsed.data.unitCost) }],
      });
    }

    return mat;
  });
  } catch (error) {
    if (error instanceof AccountingError) return errorResponse(error.message, error.status);
    throw error;
  }

  const withUoms = await prisma.material.findUnique({
    where: { id: material.id },
    include: {
      materialUoms: {
        include: { unit: { select: { id: true, name: true } } },
        orderBy: [{ isBase: 'desc' }, { createdAt: 'asc' }],
      },
      materialWarehouseStocks: {
        select: {
          warehouseId: true,
          currentStock: true,
        },
      },
    },
  });

  publishLiveUpdate({
    companyId,
    channel: 'stock',
    entity: 'material',
    action: 'created',
  });

  return successResponse(
    {
      ...material,
      materialUoms: withUoms
        ? serializeMaterialUoms(withUoms.materialUoms as MaterialUomWithUnit[])
        : [],
      materialWarehouseStocks: withUoms?.materialWarehouseStocks ?? [],
    },
    201
  );
}
