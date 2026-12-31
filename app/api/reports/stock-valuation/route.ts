import { auth } from '@/auth';
import { canViewMaterialCost } from '@/lib/permissions/materialCost';
import { prisma } from '@/lib/db/prisma';
import { isNonStock } from '@/lib/materials/nonStock';
import { warehouseStockValues } from '@/lib/stock/warehouseValue';
import { readCompanyOperationalSettings } from '@/lib/utils/companyOperationalSettings';
import { successResponse, errorResponse } from '@/lib/utils/apiResponse';
import { decimalToNumberOrZero } from '@/lib/utils/decimal';

export async function GET() {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);

  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);

  try {
    const companyId = session.user.activeCompanyId;

    const [company, allMaterials, allBatches, warehouseStocks] = await Promise.all([
      prisma.company.findUnique({
        where: { id: companyId },
        select: {
          warehouseMode: true,
          operationalSettings: true,
          stockFallbackWarehouse: {
            select: {
              id: true,
              name: true,
            },
          },
        },
      }),
      prisma.material.findMany({
        where: {
          companyId,
          isActive: true,
        },
        select: {
          id: true,
          name: true,
          unit: true,
          stockType: true,
          currentStock: true,
          unitCost: true,
        },
      }),
      prisma.stockBatch.findMany({
        where: { companyId },
        select: {
          materialId: true,
          warehouse: {
            select: {
              id: true,
              name: true,
            },
          },
          quantityReceived: true,
          quantityAvailable: true,
          unitCost: true,
          totalCost: true,
        },
      }),
      prisma.materialWarehouseStock.findMany({
        where: { companyId },
        select: {
          currentStock: true,
          materialId: true,
          warehouse: {
            select: {
              id: true,
              name: true,
            },
          },
        },
      }),
    ]);

    // A Non-Stock material was expensed at stock in, so its stock has no value here.
    const nonStockIds = new Set(allMaterials.filter((mat) => isNonStock(mat.stockType)).map((mat) => mat.id));
    const materials = allMaterials.map((mat) => (nonStockIds.has(mat.id) ? { ...mat, unitCost: null } : mat));
    const stockBatches = allBatches.map((batch) =>
      nonStockIds.has(batch.materialId) ? { ...batch, unitCost: 0, totalCost: 0 } : batch
    );

    const fifoValueByMaterial = new Map<string, number>();
    for (const batch of stockBatches) {
      const openValue = decimalToNumberOrZero(batch.quantityAvailable) * decimalToNumberOrZero(batch.unitCost);
      fifoValueByMaterial.set(
        batch.materialId,
        (fifoValueByMaterial.get(batch.materialId) ?? 0) + openValue
      );
    }

    const movingAverageAccumulator = new Map<string, { quantity: number; cost: number }>();
    for (const batch of stockBatches) {
      const bucket = movingAverageAccumulator.get(batch.materialId) ?? { quantity: 0, cost: 0 };
      bucket.quantity += decimalToNumberOrZero(batch.quantityReceived);
      bucket.cost += decimalToNumberOrZero(batch.totalCost);
      movingAverageAccumulator.set(batch.materialId, bucket);
    }

    const movingAverageByMaterial = new Map<string, number>();
    for (const [materialId, bucket] of movingAverageAccumulator.entries()) {
      movingAverageByMaterial.set(materialId, bucket.quantity > 0 ? bucket.cost / bucket.quantity : 0);
    }

    const fifoStockValue = materials.reduce(
      (sum, mat) => sum + (fifoValueByMaterial.get(mat.id) ?? decimalToNumberOrZero(mat.currentStock) * decimalToNumberOrZero(mat.unitCost)),
      0
    );

    const movingAverageStockValue = materials.reduce((sum, mat) => {
      const movingAverageCost = movingAverageByMaterial.get(mat.id) ?? decimalToNumberOrZero(mat.unitCost);
      return sum + decimalToNumberOrZero(mat.currentStock) * movingAverageCost;
    }, 0);

    const currentStockValue = materials.reduce((sum, mat) => {
      const value = decimalToNumberOrZero(mat.currentStock) * decimalToNumberOrZero(mat.unitCost);
      return sum + value;
    }, 0);

    // Get previous month's consumption
    const now = new Date();
    const prevMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const prevMonthEnd = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59);

    // Get STOCK_OUT transactions from previous month
    const prevMonthTransactions = await prisma.transaction.findMany({
      where: {
        companyId,
        type: 'STOCK_OUT',
        date: {
          gte: prevMonthStart,
          lte: prevMonthEnd,
        },
      },
      select: {
        materialId: true,
        quantity: true,
        material: {
          select: {
            name: true,
            unit: true,
            stockType: true,
            unitCost: true,
          },
        },
      },
    });

    // Group by material and calculate totals
    const consumptionByMaterial: Record<
      string,
      {
        totalQuantity: number;
        material: { name: string; unit: string; unitCost: unknown | null };
      }
    > = {};

    for (const txn of prevMonthTransactions) {
      if (!consumptionByMaterial[txn.materialId]) {
        consumptionByMaterial[txn.materialId] = {
          totalQuantity: 0,
          material: isNonStock(txn.material.stockType) ? { ...txn.material, unitCost: null } : txn.material,
        };
      }
      consumptionByMaterial[txn.materialId].totalQuantity += decimalToNumberOrZero(txn.quantity);
    }

    const prevMonthConsumption = Object.entries(consumptionByMaterial)
      .map(([materialId, data]) => ({
        materialId,
        totalQuantity: data.totalQuantity,
        material: data.material,
        totalValue: data.totalQuantity * decimalToNumberOrZero(data.material.unitCost),
      }))
      .sort((a, b) => b.totalValue - a.totalValue);

    const prevMonthValue = prevMonthConsumption.reduce((sum, item) => sum + (item.totalValue || 0), 0);

    const topMaterialsByValue = materials
      .map((mat) => ({
        id: mat.id,
        name: mat.name,
        unit: mat.unit,
        quantity: decimalToNumberOrZero(mat.currentStock),
        unitCost: decimalToNumberOrZero(mat.unitCost),
        totalValue:
          fifoValueByMaterial.get(mat.id) ?? decimalToNumberOrZero(mat.currentStock) * decimalToNumberOrZero(mat.unitCost),
      }))
      .filter((row) => row.totalValue > 0)
      .sort((a, b) => b.totalValue - a.totalValue);

    // Top 30 consumed items in previous month
    const topConsumedItems = prevMonthConsumption.slice(0, 30).map((item) => ({
      materialId: item.materialId,
      name: item.material.name || 'Unknown',
      unit: item.material.unit || '',
      quantity: item.totalQuantity,
      unitCost: decimalToNumberOrZero(item.material.unitCost),
      totalValue: item.totalValue,
    }));

    const warehouseBreakdown = warehouseStockValues({
      materials: materials.map((mat) => ({ id: mat.id, unitCost: decimalToNumberOrZero(mat.unitCost) })),
      batches: stockBatches.map((batch) => ({
        materialId: batch.materialId,
        warehouse: batch.warehouse,
        quantityAvailable: decimalToNumberOrZero(batch.quantityAvailable),
        unitCost: decimalToNumberOrZero(batch.unitCost),
      })),
      stocks: warehouseStocks.map((row) => ({
        materialId: row.materialId,
        warehouse: row.warehouse,
        currentStock: decimalToNumberOrZero(row.currentStock),
      })),
    });

    const operationalSettings = readCompanyOperationalSettings(company?.operationalSettings);
    const preferredMethod = 'FIFO' as const;
    const preferredStockValue = fifoStockValue;

    const summary = {
      preferredMethod,
      currencyCode: operationalSettings.currencyCode,
      warehouseMode: company?.warehouseMode ?? 'REQUIRED',
      fallbackWarehouseName: company?.stockFallbackWarehouse?.name ?? null,
      warehouseCount: warehouseBreakdown.length,
    };

    // The stock page reads its currency and warehouse settings here, so those are still sent. The lists are
    // ranked by value, so they are left out whole.
    if (!canViewMaterialCost(session.user.permissions, session.user.isSuperAdmin)) {
      return successResponse({
        summary: {
          ...summary,
          totalStockValue: null,
          fifoStockValue: null,
          movingAverageStockValue: null,
          currentStockValue: null,
          prevMonthConsumptionValue: null,
        },
        topMaterialsByValue: [],
        topConsumedItems: [],
        warehouseBreakdown: [],
      });
    }

    return successResponse({
      summary: {
        ...summary,
        totalStockValue: preferredStockValue,
        fifoStockValue,
        movingAverageStockValue,
        currentStockValue,
        prevMonthConsumptionValue: prevMonthValue,
      },
      topMaterialsByValue,
      topConsumedItems,
      warehouseBreakdown,
    });
  } catch (err) {
    console.error('Stock valuation error:', err);
    return errorResponse('Failed to fetch stock valuation', 500);
  }
}
