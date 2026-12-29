import { auth } from '@/auth';
import { createDispatchExpensePoster } from '@/lib/accounting/dispatchExpense';
import { prisma } from '@/lib/db/prisma';
import { parseListLimit, parseListOffset } from '@/lib/pagination/serverList';
import { successResponse, errorResponse } from '@/lib/utils/apiResponse';
import { buildTransactionActorFields } from '@/lib/utils/auditActor';
import { calculateFIFOConsumption, FIFO_BATCH_ORDER } from '@/lib/utils/fifoConsumption';
import { decimalToNumberOrZero } from '@/lib/utils/decimal';
import { resolveQuantityToBase } from '@/lib/utils/materialUomDb';
import { applyMaterialWarehouseDelta, resolveEffectiveWarehouse } from '@/lib/warehouses/stockWarehouses';
import { z } from 'zod';
import { ensureAccountingDefaults } from '@/lib/accounting/defaults';
import { movementCost, movementLinks } from '@/lib/materials/nonStock';

const ReconcileLineSchema = z.object({
  materialId: z.string().min(1),
  quantity: z.number().min(0.001),
  quantityUomId: z.string().optional(),
  warehouseId: z.string().min(1).optional(),
});

const ReconcileAllocationSchema = z.object({
  jobId: z.string().min(1),
  materialId: z.string().min(1),
  quantity: z.number().min(0.001),
});

const ReconcileSchema = z.object({
  jobIds: z.array(z.string().min(1)).min(1),
  lines: z.array(ReconcileLineSchema).min(1),
  allocations: z.array(ReconcileAllocationSchema).min(1),
  notes: z.string().max(20000).optional(),
  date: z.string().optional(),
});

const EPSILON = 0.0005;

type BatchPool = {
  batchId: string;
  batchNumber: string;
  quantityRemaining: number;
  unitCost: number;
};

function consumeFromPools(pools: BatchPool[], quantity: number) {
  let remaining = quantity;
  const allocations: Array<{
    batchId: string;
    batchNumber: string;
    quantityFromBatch: number;
    unitCost: number;
    costAmount: number;
  }> = [];

  for (const pool of pools) {
    if (remaining <= 0) break;
    if (pool.quantityRemaining <= 0) continue;
    const quantityFromBatch = Math.min(pool.quantityRemaining, remaining);
    pool.quantityRemaining -= quantityFromBatch;
    remaining -= quantityFromBatch;
    allocations.push({
      batchId: pool.batchId,
      batchNumber: pool.batchNumber,
      quantityFromBatch,
      unitCost: pool.unitCost,
      costAmount: quantityFromBatch * pool.unitCost,
    });
  }

  return { allocations, remaining };
}

function getMonthRange(referenceDate: Date) {
  const start = new Date(referenceDate.getFullYear(), referenceDate.getMonth(), 1);
  const end = new Date(referenceDate.getFullYear(), referenceDate.getMonth() + 1, 1);
  return { start, end };
}

export async function GET(req: Request) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  if (!session.user.isSuperAdmin && !session.user.permissions.includes('transaction.reconcile')) {
    return errorResponse('Forbidden', 403);
  }
  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);

  const companyId = session.user.activeCompanyId;
  const { searchParams } = new URL(req.url);
  const requestedDate = searchParams.get('date');
  const limitParam = searchParams.get('limit');
  const offset = parseListOffset(searchParams.get('offset'));
  const historySearch = searchParams.get('search')?.trim().toLowerCase() ?? '';
  const omitHistory = searchParams.get('omitHistory') === '1';
  const referenceDate = requestedDate ? new Date(requestedDate) : new Date();
  if (Number.isNaN(referenceDate.getTime())) {
    return errorResponse('Invalid date', 422);
  }
  const { start: monthStart, end: monthEnd } = getMonthRange(referenceDate);

  const [materials, jobs, history] = await Promise.all([
    prisma.material.findMany({
      where: {
        companyId,
        isActive: true,
        stockType: 'Non-Stock',
      },
      include: {
        materialUoms: {
          include: { unit: { select: { id: true, name: true } } },
          orderBy: [{ isBase: 'desc' }, { createdAt: 'asc' }],
        },
      },
      orderBy: { name: 'asc' },
    }),
    prisma.job.findMany({
      where: {
        companyId,
        status: 'ACTIVE',
        parentJobId: { not: null },
        transactions: {
          some: {
            type: 'STOCK_OUT',
            isDeliveryNote: false,
            date: {
              gte: monthStart,
              lt: monthEnd,
            },
          },
        },
      },
      select: {
        id: true,
        jobNumber: true,
        description: true,
        customer: {
          select: {
            name: true,
          },
        },
      },
      orderBy: [{ jobNumber: 'asc' }],
    }),
    omitHistory
      ? Promise.resolve([])
      : prisma.transaction.findMany({
          where: {
            companyId,
            type: 'STOCK_OUT',
            notes: {
              contains: 'Non-stock reconcile',
            },
          },
          select: {
            id: true,
            quantity: true,
            totalCost: true,
            averageCost: true,
            notes: true,
            date: true,
            createdAt: true,
            material: {
              select: {
                name: true,
                unit: true,
              },
            },
            job: {
              select: {
                id: true,
                jobNumber: true,
                description: true,
                customer: {
                  select: {
                    name: true,
                  },
                },
              },
            },
          },
          orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
          ...(limitParam === null ? { take: 500 } : {}),
        }),
  ]);

  const historyRows = history.map((entry) => ({
    id: entry.id,
    quantity: decimalToNumberOrZero(entry.quantity),
    totalCost: decimalToNumberOrZero(entry.totalCost),
    averageCost: decimalToNumberOrZero(entry.averageCost),
    notes: entry.notes,
    date: entry.date,
    createdAt: entry.createdAt,
    materialName: entry.material.name,
    unit: entry.material.unit,
    jobId: entry.job?.id ?? '',
    jobNumber: entry.job?.jobNumber ?? '-',
    jobDescription: entry.job?.description ?? '',
    customerName: entry.job?.customer?.name ?? '',
  }));

  const filteredHistory = historySearch
    ? historyRows.filter((entry) => {
        const hay = [
          entry.materialName,
          entry.jobNumber,
          entry.jobDescription,
          entry.customerName,
          entry.notes,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        return hay.includes(historySearch);
      })
    : historyRows;

  const payload: Record<string, unknown> = {
    materials,
    jobs: jobs.map((job) => ({
      id: job.id,
      jobNumber: job.jobNumber,
      description: job.description,
      customerName: job.customer?.name ?? '',
    })),
    selectedMonth: monthStart.toISOString(),
  };

  if (omitHistory) {
    return successResponse(payload);
  }

  if (limitParam !== null) {
    const limit = parseListLimit(limitParam);
    payload.history = filteredHistory.slice(offset, offset + limit);
    payload.historyTotal = filteredHistory.length;
  } else {
    payload.history = filteredHistory;
  }

  return successResponse(payload);
}

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  if (!session.user.isSuperAdmin && !session.user.permissions.includes('transaction.reconcile')) {
    return errorResponse('Forbidden', 403);
  }
  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);

  const body = await req.json();
  const parsed = ReconcileSchema.safeParse(body);
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message ?? 'Validation error', 422);

  const companyId = session.user.activeCompanyId;
  const txDate = parsed.data.date ? new Date(parsed.data.date) : new Date();
  const selectedLines = parsed.data.lines.filter((line) => line.quantity > 0);
  const selectedAllocations = parsed.data.allocations.filter((allocation) => allocation.quantity > 0);
  if (selectedLines.length === 0) return errorResponse('Enter at least one quantity to distribute', 422);
  if (selectedAllocations.length === 0) return errorResponse('Enter at least one allocation quantity', 422);

  try {
    const actorFields = buildTransactionActorFields(session.user);
    await ensureAccountingDefaults(prisma, companyId);
    const result = await prisma.$transaction(async (tx) => {
      const jobs = await tx.job.findMany({
        where: {
          companyId,
          id: { in: parsed.data.jobIds },
          status: 'ACTIVE',
          parentJobId: { not: null },
          transactions: {
            some: {
              type: 'STOCK_OUT',
              isDeliveryNote: false,
              date: {
                gte: getMonthRange(txDate).start,
                lt: getMonthRange(txDate).end,
              },
            },
          },
        },
        select: { id: true, jobNumber: true },
        orderBy: { jobNumber: 'asc' },
      });

      if (jobs.length === 0) {
        throw new Error('Select at least one active job with a dispatch note');
      }

      const validJobIds = new Set(jobs.map((job) => job.id));
      const lineByMaterialId = new Map(selectedLines.map((line) => [line.materialId, line]));
      const allocationsByMaterialId = new Map<
        string,
        Array<{
          jobId: string;
          quantity: number;
        }>
      >();

      for (const allocation of selectedAllocations) {
        if (!validJobIds.has(allocation.jobId)) {
          throw new Error('Allocation contains a job that is not selected or not eligible for reconcile');
        }
        if (!lineByMaterialId.has(allocation.materialId)) {
          throw new Error('Allocation contains a material that is not in the reconcile lines');
        }
        const rows = allocationsByMaterialId.get(allocation.materialId) ?? [];
        rows.push({
          jobId: allocation.jobId,
          quantity: allocation.quantity,
        });
        allocationsByMaterialId.set(allocation.materialId, rows);
      }

      const createdIds: string[] = [];
      const expense = createDispatchExpensePoster(tx, {
        companyId,
        userId: session.user.id ?? null,
        entryDate: txDate,
      });

      for (const line of selectedLines) {
        const material = await tx.material.findUnique({
          where: { id: line.materialId },
        });

        if (!material || material.companyId !== companyId || material.stockType !== 'Non-Stock') {
          throw new Error('Selected material is not a valid non-stock item');
        }

        const baseQuantity = await resolveQuantityToBase(tx, line.materialId, line.quantity, line.quantityUomId);
        const materialAllocations = allocationsByMaterialId.get(line.materialId) ?? [];
        const allocatedQuantity = materialAllocations.reduce((sum, allocation) => sum + allocation.quantity, 0);
        if (Math.abs(allocatedQuantity - baseQuantity) > EPSILON) {
          throw new Error(
            `Allocated quantity for ${material.name} must equal the line total. Expected ${baseQuantity.toFixed(3)} ${material.unit}, got ${allocatedQuantity.toFixed(3)} ${material.unit}.`
          );
        }

        const effectiveWarehouse = await resolveEffectiveWarehouse(tx, {
          companyId,
          materialId: line.materialId,
          warehouseId: line.warehouseId,
        });
        const warehouseStockRow = await tx.materialWarehouseStock.findUnique({
          where: {
            companyId_materialId_warehouseId: {
              companyId,
              materialId: line.materialId,
              warehouseId: effectiveWarehouse.warehouseId,
            },
          },
          select: { currentStock: true },
        });
        const currentWarehouseStock = decimalToNumberOrZero(warehouseStockRow?.currentStock);
        let batches = await tx.stockBatch.findMany({
          where: {
            companyId,
            materialId: line.materialId,
            warehouseId: effectiveWarehouse.warehouseId,
            quantityAvailable: { gt: 0 },
          },
          orderBy: FIFO_BATCH_ORDER,
        });

        // If no batches exist but warehouse stock > 0, create an opening batch for that warehouse.
        if (batches.length === 0 && currentWarehouseStock > 0) {
          const unitCost = decimalToNumberOrZero(material.unitCost);
          const totalCost = currentWarehouseStock * unitCost;
          const openingBatch = await tx.stockBatch.create({
            data: {
              companyId,
              materialId: line.materialId,
              warehouseId: effectiveWarehouse.warehouseId,
              batchNumber: `OPENING-${line.materialId}-${Date.now()}`,
              quantityReceived: currentWarehouseStock,
              quantityAvailable: currentWarehouseStock,
              unitCost,
              totalCost,
              receivedDate: new Date('2020-01-01'),
              supplier: 'Opening Balance',
              notes: 'Auto-created opening balance for non-stock reconciliation',
            },
          });
          batches = [openingBatch];
        }

        if (!material.allowNegativeConsumption && currentWarehouseStock < baseQuantity) {
          throw new Error(
            `Insufficient stock for ${material.name} in ${effectiveWarehouse.warehouseName}. Available: ${currentWarehouseStock.toFixed(3)} ${material.unit}`
          );
        }

        const fallbackUnitCost = decimalToNumberOrZero(material.unitCost);
        const availableFromBatches = batches.reduce((sum, batch) => sum + decimalToNumberOrZero(batch.quantityAvailable), 0);
        const quantityFromBatches = material.allowNegativeConsumption
          ? Math.min(baseQuantity, availableFromBatches)
          : baseQuantity;

        const fifoResult =
          quantityFromBatches > 0
            ? calculateFIFOConsumption(
                batches.map((batch) => ({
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

        if (!material.allowNegativeConsumption && fifoResult.batchesUsed.length === 0) {
          throw new Error(`Cannot fulfill ${baseQuantity.toFixed(3)} ${material.unit} of ${material.name}`);
        }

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
              `Stock changed while reconciling ${material.name}. Please refresh and retry.`
            );
          }
        }

        if (material.allowNegativeConsumption) {
          await tx.material.update({
            where: { id: line.materialId },
            data: {
              currentStock: {
                decrement: baseQuantity,
              },
            },
          });
        } else {
          const stockUpdateResult = await tx.material.updateMany({
            where: {
              id: line.materialId,
              currentStock: {
                gte: baseQuantity,
              },
            },
            data: {
              currentStock: {
                decrement: baseQuantity,
              },
            },
          });
          if (stockUpdateResult.count === 0) {
            throw new Error(
              `Insufficient stock for ${material.name}. Stock changed by another user; refresh and retry.`
            );
          }
        }
        await applyMaterialWarehouseDelta(
          tx,
          companyId,
          line.materialId,
          effectiveWarehouse.warehouseId,
          -baseQuantity
        );

        const batchPools: BatchPool[] = fifoResult.batchesUsed.map((entry) => ({
          batchId: String(entry.batchId),
          batchNumber: entry.batchNumber,
          quantityRemaining: entry.quantityFromBatch,
          unitCost: entry.unitCost,
        }));

        for (const allocation of materialAllocations) {
          const job = jobs.find((entry) => entry.id === allocation.jobId);
          if (!job) {
            throw new Error('Allocation contains an invalid job');
          }

          const jobQuantity = allocation.quantity;
          if (jobQuantity <= 0) continue;

          const { allocations, remaining } = consumeFromPools(batchPools, jobQuantity);
          const allocatedCost = allocations.reduce((sum, entry) => sum + entry.costAmount, 0);
          const shortfallCost = remaining > 0 ? remaining * fallbackUnitCost : 0;
          const totalCost = movementCost(material.stockType, allocatedCost + shortfallCost);
          const averageCost = jobQuantity > 0 ? totalCost / jobQuantity : 0;

          const transaction = await tx.transaction.create({
            data: {
              companyId,
              type: 'STOCK_OUT',
              materialId: line.materialId,
              warehouseId: effectiveWarehouse.warehouseId,
              quantity: jobQuantity,
              jobId: job.id,
              totalCost,
              averageCost,
              notes: parsed.data.notes?.trim()
                ? `Non-stock reconcile. ${parsed.data.notes.trim()}`
                : 'Non-stock reconcile',
              date: txDate,
              ...actorFields,
            },
          });

          createdIds.push(transaction.id);
          await expense.postStockOut(transaction.id, line.materialId, totalCost, 'Non-stock reconcile');

          for (const allocation of movementLinks(material.stockType, allocations)) {
            await tx.transactionBatch.create({
              data: {
                transactionId: transaction.id,
                batchId: allocation.batchId,
                batchNumber: allocation.batchNumber,
                quantityFromBatch: allocation.quantityFromBatch,
                unitCost: allocation.unitCost,
                costAmount: allocation.costAmount,
              },
            });
          }
        }
      }

      return {
        created: createdIds.length,
        ids: createdIds,
      };
    });

    return successResponse(result, 201);
  } catch (err: unknown) {
    return errorResponse(err instanceof Error ? err.message : 'Reconciliation failed', 400);
  }
}
