import { auth } from '@/auth';
import type { AppSessionUser } from '@/lib/hr/requireCompanySession';
import { costsFor } from '@/lib/permissions/materialCost';
import { prisma } from '@/lib/db/prisma';
import { parseListLimit, parseListOffset } from '@/lib/pagination/serverList';
import {
  asOfWarehouseStock,
  dubaiToday,
  endOfDubaiDay,
  selectHistoricalPrice,
  type AsOfMovement,
  type AsOfMovementType,
  type AsOfReceiptAnchor,
} from '@/lib/stock/asOfStock';
import { WAREHOUSE_TRANSFER_RECEIPT_PREFIX } from '@/lib/stock/warehouseTransferConstants';
import { successResponse, errorResponse } from '@/lib/utils/apiResponse';
import { readCompanyOperationalSettings } from '@/lib/utils/companyOperationalSettings';
import { isNonStock } from '@/lib/materials/nonStock';
import { decimalToNumberOrZero } from '@/lib/utils/decimal';

type InventoryByWarehouseRow = {
  materialId: string;
  materialName: string;
  unit: string;
  /** What one unit on hand is worth: zero for Non-Stock. */
  unitCost: number;
  lastPurchasePrice: number | null;
  companyTotal: number;
  splitTotal: number;
  qtyByWarehouseId: Record<string, number>;
};

type InventoryByWarehouseWarehouseCol = {
  id: string;
  name: string;
};

/** Stock moved between warehouses is not a purchase, so it never sets the last purchase price. */
const TRANSFER_RECEIPTS = `${WAREHOUSE_TRANSFER_RECEIPT_PREFIX}%`;

const MOVEMENT_TYPES = new Set<AsOfMovementType>([
  'STOCK_IN',
  'STOCK_OUT',
  'RETURN',
  'TRANSFER_IN',
  'TRANSFER_OUT',
  'REVERSAL',
  'ADJUSTMENT',
]);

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
  const limitParam = searchParams.get('limit');
  const offset = parseListOffset(searchParams.get('offset'));
  const search = searchParams.get('search')?.trim().toLowerCase() ?? '';
  const warehouseFilter = searchParams.get('warehouseId');
  const asOfParam = searchParams.get('asOf')?.trim() ?? '';
  const cutoff = endOfDubaiDay(asOfParam);
  const pastAsOf = cutoff && asOfParam < dubaiToday() ? asOfParam : null;

  try {
    if (!pastAsOf || !cutoff) {
      return await liveInventory(session.user, companyId, { limitParam, offset, search, warehouseFilter });
    }
    return await asOfInventory(session.user, companyId, cutoff, { limitParam, offset, search, warehouseFilter });
  } catch (e) {
    console.error('[inventory-by-warehouse]', e);
    return errorResponse('Failed to load inventory by warehouse', 500);
  }
}

async function liveInventory(
  user: AppSessionUser,
  companyId: string,
  query: { limitParam: string | null; offset: number; search: string; warehouseFilter: string | null },
) {
  const [company, activeWarehouses, snapshotRows, materials, latestPurchases] = await Promise.all([
    prisma.company.findUnique({
      where: { id: companyId },
      select: { operationalSettings: true },
    }),
    prisma.warehouse.findMany({
      where: { companyId, isActive: true },
      orderBy: { name: 'asc' },
      select: { id: true, name: true },
    }),
    prisma.materialWarehouseStock.findMany({
      where: { companyId },
      select: {
        materialId: true,
        warehouseId: true,
        currentStock: true,
        warehouse: { select: { id: true, name: true, isActive: true } },
      },
    }),
    prisma.material.findMany({
      where: { companyId, isActive: true },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, unit: true, stockType: true, unitCost: true, currentStock: true },
    }),
    prisma.$queryRaw<Array<{ materialId: string; unitCost: unknown }>>`
      SELECT DISTINCT ON ("materialId") "materialId", "unitCost"
      FROM "StockBatch"
      WHERE "companyId" = ${companyId}
        AND "receiptNumber" IS NOT NULL
        AND btrim("receiptNumber") <> ''
        AND "receiptNumber" NOT LIKE ${TRANSFER_RECEIPTS}
      ORDER BY "materialId", "receivedDate" DESC, "createdAt" DESC
    `,
  ]);

  const activeIds = new Set(activeWarehouses.map((w) => w.id));
  const qtyByMaterialWarehouse = new Map<string, Map<string, number>>();
  const inactiveWarehouseCols = new Map<string, InventoryByWarehouseWarehouseCol>();

  for (const s of snapshotRows) {
    const qty = decimalToNumberOrZero(s.currentStock);
    if (qty === 0) continue;
    let inner = qtyByMaterialWarehouse.get(s.materialId);
    if (!inner) {
      inner = new Map();
      qtyByMaterialWarehouse.set(s.materialId, inner);
    }
    inner.set(s.warehouseId, (inner.get(s.warehouseId) ?? 0) + qty);
    if (!activeIds.has(s.warehouseId) && s.warehouse) {
      inactiveWarehouseCols.set(s.warehouseId, {
        id: s.warehouseId,
        name: `${s.warehouse.name} (inactive)`,
      });
    }
  }

  const lastPurchaseByMaterial = new Map(
    latestPurchases.map((row) => [row.materialId, decimalToNumberOrZero(row.unitCost)]),
  );

  const warehouseColumns: InventoryByWarehouseWarehouseCol[] = [
    ...activeWarehouses.map((w) => ({ id: w.id, name: w.name })),
    ...[...inactiveWarehouseCols.values()].sort((a, b) => a.name.localeCompare(b.name)),
  ];

  const rows: InventoryByWarehouseRow[] = materials
    .map((mat) => {
      const wh = qtyByMaterialWarehouse.get(mat.id);
      const qtyByWarehouseId: Record<string, number> = {};
      let splitTotal = 0;
      if (wh) {
        for (const [wid, q] of wh) {
          qtyByWarehouseId[wid] = q;
          splitTotal += q;
        }
      }
      const companyTotal = decimalToNumberOrZero(mat.currentStock);
      return {
        materialId: mat.id,
        materialName: mat.name,
        unit: mat.unit,
        unitCost: isNonStock(mat.stockType) ? 0 : decimalToNumberOrZero(mat.unitCost),
        lastPurchasePrice: lastPurchaseByMaterial.has(mat.id) ? lastPurchaseByMaterial.get(mat.id)! : null,
        companyTotal,
        splitTotal,
        qtyByWarehouseId,
      };
    })
    .filter((r) => r.companyTotal > 0 || r.splitTotal > 0);

  return respond(user, company, warehouseColumns, filterRows(rows, query.search, query.warehouseFilter), query);
}

async function asOfInventory(
  user: AppSessionUser,
  companyId: string,
  cutoff: Date,
  query: { limitParam: string | null; offset: number; search: string; warehouseFilter: string | null },
) {
  const [company, warehouses, snapshotRows, materials, movements, openingBatches, latestPurchases, priceLogs, cancelledReceipts] =
    await Promise.all([
      prisma.company.findUnique({
        where: { id: companyId },
        select: { operationalSettings: true, stockFallbackWarehouseId: true },
      }),
      prisma.warehouse.findMany({
        where: { companyId },
        orderBy: { name: 'asc' },
        select: { id: true, name: true, isActive: true },
      }),
      prisma.materialWarehouseStock.findMany({
        where: { companyId },
        select: { materialId: true, warehouseId: true, currentStock: true },
      }),
      prisma.material.findMany({
        where: { companyId },
        orderBy: { name: 'asc' },
        select: { id: true, name: true, unit: true, stockType: true, unitCost: true },
      }),
      prisma.transaction.findMany({
        where: { companyId, date: { gt: cutoff } },
        select: { materialId: true, warehouseId: true, type: true, quantity: true, date: true, notes: true },
      }),
      prisma.stockBatch.findMany({
        where: {
          companyId,
          receivedDate: { gt: cutoff },
          OR: [{ notes: 'Created on material setup' }, { notes: 'Created from bulk import' }],
        },
        select: { materialId: true, warehouseId: true, quantityReceived: true, receivedDate: true, notes: true },
      }),
      prisma.$queryRaw<Array<{ materialId: string; unitCost: unknown }>>`
        SELECT DISTINCT ON ("materialId") "materialId", "unitCost"
        FROM "StockBatch"
        WHERE "companyId" = ${companyId}
          AND "receiptNumber" IS NOT NULL
          AND btrim("receiptNumber") <> ''
          AND "receiptNumber" NOT LIKE ${TRANSFER_RECEIPTS}
          AND "receivedDate" <= ${cutoff}
          AND COALESCE("notes", '') NOT LIKE '%[RECEIPT_CANCELLED_AT:%'
        ORDER BY "materialId", "receivedDate" DESC, "createdAt" DESC
      `,
      prisma.priceLog.findMany({
        where: { companyId, timestamp: { lte: cutoff } },
        orderBy: { timestamp: 'desc' },
        select: { materialId: true, currentPrice: true, notes: true },
      }),
      prisma.$queryRaw<Array<{ receiptNumber: string }>>`
        SELECT DISTINCT "receiptNumber"
        FROM "StockBatch"
        WHERE "companyId" = ${companyId}
          AND "receiptNumber" IS NOT NULL
          AND btrim("receiptNumber") <> ''
          AND COALESCE("notes", '') LIKE '%[RECEIPT_CANCELLED_AT:%'
      `,
    ]);

  const receiptNumbers = new Set<string>();
  const parsedMovements: AsOfMovement[] = [];
  for (const movement of movements) {
    if (!MOVEMENT_TYPES.has(movement.type as AsOfMovementType)) continue;
    const notes = movement.notes;
    parsedMovements.push({
      materialId: movement.materialId,
      warehouseId: movement.warehouseId,
      type: movement.type as AsOfMovementType,
      quantity: decimalToNumberOrZero(movement.quantity),
      date: movement.date,
      notes,
    });
    const receiptMatch = /^(?:Receipt cancellation|Receipt adjustment) for (.+?) - batch /.exec(notes ?? '');
    const receiptNumber = receiptMatch?.[1]?.trim();
    if (receiptNumber) receiptNumbers.add(receiptNumber);
  }

  const anchorRows = receiptNumbers.size
    ? await prisma.stockBatch.findMany({
        where: { companyId, receiptNumber: { in: [...receiptNumbers] } },
        select: { receiptNumber: true, materialId: true, warehouseId: true, receivedDate: true },
      })
    : [];

  const fallbackWarehouseId = company?.stockFallbackWarehouseId ?? null;
  const receiptAnchors: AsOfReceiptAnchor[] = [];
  for (const batch of anchorRows) {
    if (!batch.receiptNumber) continue;
    const warehouseId = batch.warehouseId || fallbackWarehouseId;
    if (!warehouseId) continue;
    receiptAnchors.push({
      receiptNumber: batch.receiptNumber,
      materialId: batch.materialId,
      warehouseId,
      receivedDate: batch.receivedDate,
    });
  }

  const quantities = asOfWarehouseStock({
    live: snapshotRows.map((row) => ({
      materialId: row.materialId,
      warehouseId: row.warehouseId,
      quantity: decimalToNumberOrZero(row.currentStock),
    })),
    movements: parsedMovements,
    receiptAnchors,
    openingBatches: openingBatches.map((batch) => ({
      materialId: batch.materialId,
      warehouseId: batch.warehouseId,
      quantityReceived: decimalToNumberOrZero(batch.quantityReceived),
      receivedDate: batch.receivedDate,
      notes: batch.notes,
    })),
    fallbackWarehouseId,
    cutoff,
  });

  const qtyByMaterialWarehouse = new Map<string, Map<string, number>>();
  for (const row of quantities) {
    let inner = qtyByMaterialWarehouse.get(row.materialId);
    if (!inner) {
      inner = new Map();
      qtyByMaterialWarehouse.set(row.materialId, inner);
    }
    inner.set(row.warehouseId, row.quantity);
  }

  const warehouseById = new Map(warehouses.map((warehouse) => [warehouse.id, warehouse]));
  const activeWarehouses = warehouses.filter((warehouse) => warehouse.isActive);
  const inactiveWarehouseCols = new Map<string, InventoryByWarehouseWarehouseCol>();
  for (const row of quantities) {
    const warehouse = warehouseById.get(row.warehouseId);
    if (!warehouse || warehouse.isActive) continue;
    inactiveWarehouseCols.set(warehouse.id, {
      id: warehouse.id,
      name: `${warehouse.name} (inactive)`,
    });
  }

  const lastPurchaseByMaterial = new Map(
    latestPurchases.map((row) => [row.materialId, decimalToNumberOrZero(row.unitCost)]),
  );
  const cancelled = new Set(cancelledReceipts.map((row) => row.receiptNumber));
  const logsByMaterial = new Map<string, Array<{ currentPrice: number; notes: string | null }>>();
  for (const log of priceLogs) {
    const list = logsByMaterial.get(log.materialId) ?? [];
    list.push({ currentPrice: decimalToNumberOrZero(log.currentPrice), notes: log.notes });
    logsByMaterial.set(log.materialId, list);
  }

  const warehouseColumns: InventoryByWarehouseWarehouseCol[] = [
    ...activeWarehouses.map((warehouse) => ({ id: warehouse.id, name: warehouse.name })),
    ...[...inactiveWarehouseCols.values()].sort((a, b) => a.name.localeCompare(b.name)),
  ];

  const rows: InventoryByWarehouseRow[] = materials
    .map((mat) => {
      const wh = qtyByMaterialWarehouse.get(mat.id);
      const qtyByWarehouseId: Record<string, number> = {};
      let splitTotal = 0;
      if (wh) {
        for (const [wid, q] of wh) {
          qtyByWarehouseId[wid] = q;
          splitTotal += q;
        }
      }
      const price = selectHistoricalPrice({
        lastPurchase: lastPurchaseByMaterial.has(mat.id) ? lastPurchaseByMaterial.get(mat.id)! : null,
        logs: logsByMaterial.get(mat.id) ?? [],
        cancelledReceipts: cancelled,
        currentUnitCost: decimalToNumberOrZero(mat.unitCost),
      });
      return {
        materialId: mat.id,
        materialName: mat.name,
        unit: mat.unit,
        unitCost: isNonStock(mat.stockType) ? 0 : price.unitCost,
        lastPurchasePrice: price.lastPurchasePrice,
        companyTotal: splitTotal,
        splitTotal,
        qtyByWarehouseId,
      };
    })
    .filter((row) => Object.values(row.qtyByWarehouseId).some((qty) => qty !== 0));

  return respond(user, company, warehouseColumns, filterRows(rows, query.search, query.warehouseFilter, true), query);
}

function filterRows(
  rows: InventoryByWarehouseRow[],
  search: string,
  warehouseFilter: string | null,
  keepNegative = false,
) {
  let filtered = rows;
  if (search) filtered = filtered.filter((row) => row.materialName.toLowerCase().includes(search));
  if (warehouseFilter && warehouseFilter !== 'all') {
    filtered = filtered.filter((row) => {
      const qty = row.qtyByWarehouseId[warehouseFilter] ?? 0;
      return keepNegative ? qty !== 0 : qty > 0;
    });
  }
  return filtered;
}

function respond(
  user: AppSessionUser,
  company: { operationalSettings: unknown } | null,
  warehouseColumns: InventoryByWarehouseWarehouseCol[],
  filteredRows: InventoryByWarehouseRow[],
  query: { limitParam: string | null; offset: number },
) {
  const currencyCode = readCompanyOperationalSettings(company?.operationalSettings).currencyCode;
  if (query.limitParam !== null) {
    const limit = parseListLimit(query.limitParam);
    return successResponse(costsFor(user, {
      currencyCode,
      warehouseColumns,
      items: filteredRows.slice(query.offset, query.offset + limit),
      total: filteredRows.length,
    }));
  }
  return successResponse(costsFor(user, { currencyCode, warehouseColumns, rows: filteredRows }));
}
