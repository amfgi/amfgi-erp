import { auth } from '@/auth';
import { canViewMaterialCost } from '@/lib/permissions/materialCost';
import { prisma } from '@/lib/db/prisma';
import { leavesMadeItemsOut } from '@/lib/customers/customerJobMoney';
import { buildStoredJobItemEstimate } from '@/lib/job-costing/buildStoredJobItemEstimate';
import { getBudgetMaterialIdsFromJobItem } from '@/lib/job-costing/jobItemBudgetMaterialIds';
import { getFactorToBase, resolvePricingSnapshot } from '@/lib/job-costing/pricing';
import { normalizeJobCostingSettings } from '@/lib/job-costing/settings';
import type { FormulaConfig, JobItemSpecifications, MaterialPricingSnapshot } from '@/lib/job-costing/types';
import { errorResponse, successResponse } from '@/lib/utils/apiResponse';
import { decimalToNumberOrZero } from '@/lib/utils/decimal';

const EPSILON = 0.0005;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function mergeDefaultMaterialSelections(specificationSchema: unknown, formulaConfig: FormulaConfig) {
  const schema = isRecord(specificationSchema) ? specificationSchema : {};
  const schemaFields = Array.isArray(schema.globalFields) ? schema.globalFields : [];
  const schemaDefaults = Object.fromEntries(
    schemaFields.flatMap((field) => {
      if (!isRecord(field) || typeof field.key !== 'string') return [];
      const materialId =
        typeof field.defaultMaterialId === 'string' && field.defaultMaterialId.trim()
          ? field.defaultMaterialId.trim()
          : '';
      return materialId ? [[field.key, materialId]] : [];
    })
  );
  return {
    ...(formulaConfig.defaultMaterialSelections ?? {}),
    ...schemaDefaults,
  };
}

function getTransactionCost(txn: {
  type: 'STOCK_OUT' | 'RETURN';
  quantity: unknown;
  totalCost: unknown;
  batchesUsed: Array<{ costAmount: unknown; quantityFromBatch: unknown; madeOnJob: boolean }>;
}) {
  const quantity = decimalToNumberOrZero(txn.quantity);
  const cost = txn.batchesUsed.length > 0
    ? txn.batchesUsed.reduce((sum, row) => sum + decimalToNumberOrZero(row.costAmount), 0)
    : decimalToNumberOrZero(txn.totalCost);
  const made = txn.batchesUsed.filter((row) => row.madeOnJob);

  return {
    quantity,
    cost,
    madeQuantity: made.reduce((sum, row) => sum + decimalToNumberOrZero(row.quantityFromBatch), 0),
    madeCost: made.reduce((sum, row) => sum + decimalToNumberOrZero(row.costAmount), 0),
    isIssue: txn.type === 'STOCK_OUT',
  };
}

type ActualConsumptionEntry = {
  materialId: string;
  actualIssuedBaseQuantity: number;
  actualIssuedCost: number;
};

type ActualTotals = {
  issuedMaterialQuantity: number;
  issuedMaterialCost: number;
  returnedMaterialQuantity: number;
  returnedMaterialCost: number;
  reconcileQuantity: number;
  reconcileCost: number;
  madeOnJobCost: number;
};

const NO_TOTALS: ActualTotals = {
  issuedMaterialQuantity: 0,
  issuedMaterialCost: 0,
  returnedMaterialQuantity: 0,
  returnedMaterialCost: 0,
  reconcileQuantity: 0,
  reconcileCost: 0,
  madeOnJobCost: 0,
};

type JobProfitabilityRow = {
  isParentJob: boolean;
  variationCount: number;
  customerId: string;
  customerName: string;
  parentJobId: string;
  parentJobNumber: string;
  variationJobId: string;
  variationJobNumber: string;
  variationDescription: string | null;
  status: string;
  budgetItemCount: number;
  budgetMaterialCount: number;
  budgetMaterialQuantity: number | null;
  budgetMaterialCost: number | null;
  issuedMaterialQuantity: number;
  issuedMaterialCost: number;
  returnedMaterialQuantity: number;
  returnedMaterialCost: number;
  netMaterialQuantity: number;
  netMaterialCost: number;
  madeOnJobCost: number;
  reconcileQuantity: number;
  reconcileCost: number;
  unbudgetedMaterialCount: number;
  unbudgetedMaterialCost: number;
  materialCostVariance: number | null;
  budgetVariancePct: number | null;
  variationJobWorkValue: number | null;
  variationLpoValue: number | null;
  parentJobWorkValue: number | null;
  parentLpoValue: number | null;
  materialMarginAgainstVariationValue: number | null;
  warningCount: number;
};

export async function GET() {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  if (!session.user.isSuperAdmin && !session.user.permissions.includes('report.view')) {
    return errorResponse('Forbidden', 403);
  }
  // Every figure in this report is a material cost.
  if (!canViewMaterialCost(session.user.permissions, session.user.isSuperAdmin)) return errorResponse('Forbidden', 403);
  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);

  const companyId = session.user.activeCompanyId;

  try {
    const company = await prisma.company.findUnique({
      where: { id: companyId },
      select: { jobCostingSettings: true },
    });

    /** Variation jobs, their parent jobs, and parent jobs without variations that have material. */
    const reportJobs = await prisma.job.findMany({
      where: {
        companyId,
        OR: [
          { parentJobId: { not: null } },
          { variations: { some: {} } },
          { transactions: { some: { type: { in: ['STOCK_OUT', 'RETURN'] } } } },
        ],
      },
      select: {
        id: true,
        jobNumber: true,
        description: true,
        status: true,
        jobWorkValue: true,
        lpoValue: true,
        parentJobId: true,
        customerId: true,
        customer: {
          select: {
            id: true,
            name: true,
          },
        },
        parentJob: {
          select: {
            id: true,
            jobNumber: true,
            jobWorkValue: true,
            lpoValue: true,
          },
        },
      },
      orderBy: [{ customer: { name: 'asc' } }, { jobNumber: 'asc' }],
    });

    const reportJobIds = reportJobs.map((job) => job.id);
    const parentJobIdsForBudget = Array.from(new Set(reportJobs.map((job) => job.parentJobId ?? job.id)));
    const familyIdByJobId = new Map(reportJobs.map((job) => [job.id, job.parentJobId ?? job.id]));
    const variationCountByParentJobId = new Map<string, number>();
    for (const job of reportJobs) {
      if (!job.parentJobId) continue;
      variationCountByParentJobId.set(job.parentJobId, (variationCountByParentJobId.get(job.parentJobId) ?? 0) + 1);
    }

    /** Budget lines live on the parent contract job, so the budget is shown once, on the parent row. */
    const jobItems = await prisma.jobItem.findMany({
      where: {
        companyId,
        jobId: { in: parentJobIdsForBudget.length > 0 ? parentJobIdsForBudget : ['__none__'] },
        isActive: true,
      },
      include: {
        assignedEmployees: {
          orderBy: { sortOrder: 'asc' },
          select: { employeeId: true },
        },
        formulaLibrary: true,
      },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });

    const jobItemsByParentJobId = new Map<string, typeof jobItems>();
    for (const item of jobItems) {
      const rows = jobItemsByParentJobId.get(item.jobId) ?? [];
      rows.push(item);
      jobItemsByParentJobId.set(item.jobId, rows);
    }

    const budgetMaterialIds = Array.from(
      new Set(jobItems.flatMap((item) => getBudgetMaterialIdsFromJobItem(item)))
    );

    const [budgetMaterials, jobTransactions] = await Promise.all([
      prisma.material.findMany({
        where: {
          companyId,
          id: { in: budgetMaterialIds.length > 0 ? budgetMaterialIds : ['__none__'] },
        },
        include: {
          materialUoms: true,
          stockBatches: {
            where: { companyId },
            orderBy: { receivedDate: 'desc' },
          },
        },
      }),
      prisma.transaction.findMany({
        where: {
          companyId,
          jobId: { in: reportJobIds.length > 0 ? reportJobIds : ['__none__'] },
          type: { in: ['STOCK_OUT', 'RETURN'] },
        },
        select: {
          jobId: true,
          materialId: true,
          type: true,
          quantity: true,
          totalCost: true,
          notes: true,
          batchesUsed: {
            select: {
              costAmount: true,
              quantityFromBatch: true,
              batchId: true,
            },
          },
        },
      }),
    ]);

    const budgetMaterialById = new Map(budgetMaterials.map((material) => [material.id, material]));
    const materialCatalog = new Map(
      budgetMaterials.map((material) => [
        material.id,
        {
          id: material.id,
          name: material.name,
          unit: material.unit,
        },
      ])
    );

    const materialPricing = new Map<string, MaterialPricingSnapshot>();
    for (const material of budgetMaterials) {
      const normalizedMaterial = {
        ...material,
        unitCost: material.unitCost == null ? null : decimalToNumberOrZero(material.unitCost),
        stockBatches: material.stockBatches.map((batch) => ({
          ...batch,
          quantityReceived: decimalToNumberOrZero(batch.quantityReceived),
          quantityAvailable: decimalToNumberOrZero(batch.quantityAvailable),
          unitCost: decimalToNumberOrZero(batch.unitCost),
        })),
      };
      materialPricing.set(material.id, resolvePricingSnapshot(normalizedMaterial, 'FIFO'));
    }

    /** Batches of items made on a job in this report, with the job family they were made on. */
    const madePostings = await prisma.productionStockPosting.findMany({
      where: {
        status: 'POSTED',
        jobItem: { jobId: { in: reportJobIds.length > 0 ? reportJobIds : ['__none__'] } },
      },
      select: { stockBatchId: true, jobItem: { select: { jobId: true } } },
    });
    const madeOnFamily = new Set(
      madePostings.map((posting) => `${familyIdByJobId.get(posting.jobItem.jobId)}:${posting.stockBatchId}`)
    );

    const issues = jobTransactions.flatMap((txn) => {
      const familyId = txn.jobId ? familyIdByJobId.get(txn.jobId) : undefined;
      if (!txn.jobId || !familyId) return [];
      return [{
        jobId: txn.jobId,
        familyId,
        materialId: txn.materialId,
        isReconcile: txn.notes?.includes('Non-stock reconcile') ?? false,
        ...getTransactionCost({
          type: txn.type as 'STOCK_OUT' | 'RETURN',
          quantity: txn.quantity,
          totalCost: txn.totalCost,
          batchesUsed: txn.batchesUsed.map((row) => ({
            ...row,
            madeOnJob: madeOnFamily.has(`${familyId}:${row.batchId}`),
          })),
        }),
      }];
    });

    const costsByFamilyId = new Map<string, Array<{ issuedFils: number; madeFils: number }>>();
    for (const issue of issues) {
      const sign = issue.isIssue ? 100 : -100;
      const costs = costsByFamilyId.get(issue.familyId) ?? [];
      costs.push({ issuedFils: issue.cost * sign, madeFils: issue.madeCost * sign });
      costsByFamilyId.set(issue.familyId, costs);
    }
    /** Job families where a delivered item would cost the job twice: once as its material, once as the item. */
    const familiesWithoutMadeItems = new Set(
      [...costsByFamilyId].filter(([, costs]) => leavesMadeItemsOut(costs)).map(([familyId]) => familyId)
    );

    /** A variation has its own material only; its parent job has the material of the whole family. */
    const actualConsumptionByJobId = new Map<string, Map<string, ActualConsumptionEntry>>();
    const actualTotalsByJobId = new Map<string, ActualTotals>();

    for (const issue of issues) {
      const { materialId, isIssue } = issue;
      const leaveOut = familiesWithoutMadeItems.has(issue.familyId) && issue.madeCost > 0;
      const quantity = leaveOut ? issue.quantity - issue.madeQuantity : issue.quantity;
      const cost = leaveOut ? issue.cost - issue.madeCost : issue.cost;

      for (const jobId of new Set([issue.jobId, issue.familyId])) {
        const jobMaterialMap = actualConsumptionByJobId.get(jobId) ?? new Map<string, ActualConsumptionEntry>();
        const current = jobMaterialMap.get(materialId) ?? {
          materialId,
          actualIssuedBaseQuantity: 0,
          actualIssuedCost: 0,
        };
        const totals = actualTotalsByJobId.get(jobId) ?? { ...NO_TOTALS };

        if (isIssue) {
          current.actualIssuedBaseQuantity += quantity;
          current.actualIssuedCost += cost;
          totals.issuedMaterialQuantity += quantity;
          totals.issuedMaterialCost += cost;
          if (issue.isReconcile) {
            totals.reconcileQuantity += quantity;
            totals.reconcileCost += cost;
          }
        } else {
          current.actualIssuedBaseQuantity -= quantity;
          current.actualIssuedCost -= cost;
          totals.returnedMaterialQuantity += quantity;
          totals.returnedMaterialCost += cost;
        }
        if (leaveOut) totals.madeOnJobCost += isIssue ? issue.madeCost : -issue.madeCost;

        jobMaterialMap.set(materialId, current);
        actualConsumptionByJobId.set(jobId, jobMaterialMap);
        actualTotalsByJobId.set(jobId, totals);
      }
    }

    const settings = normalizeJobCostingSettings(company?.jobCostingSettings);

    const rows: JobProfitabilityRow[] = reportJobs.map((job) => {
      const isParentJob = !job.parentJobId;
      const items = jobItemsByParentJobId.get(job.parentJobId ?? job.id) ?? [];
      /** The budget is for the whole contract, so only the parent row, which has the total, is held against it. */
      const showBudget = isParentJob;
      const actualConsumption = actualConsumptionByJobId.get(job.id) ?? new Map<string, ActualConsumptionEntry>();
      const actualTotals = actualTotalsByJobId.get(job.id) ?? NO_TOTALS;

      const estimates = items.map((item) =>
        buildStoredJobItemEstimate({
          jobId: job.id,
          jobNumber: job.jobNumber,
          postingDate: new Date(),
          nonWorkingWeekdays: settings.nonWorkingWeekdays,
          pricingMode: 'FIFO',
          formulaLibrary: item.formulaLibrary
            ? {
                id: item.formulaLibrary.id,
                name: item.formulaLibrary.name,
                fabricationType: item.formulaLibrary.fabricationType,
                formulaConfig: {
                  ...(item.formulaLibrary.formulaConfig as FormulaConfig),
                  defaultMaterialSelections: mergeDefaultMaterialSelections(
                    item.formulaLibrary.specificationSchema,
                    item.formulaLibrary.formulaConfig as FormulaConfig
                  ),
                },
              }
            : null,
          jobItem: {
            id: item.id,
            name: item.name,
            specifications: item.specifications as JobItemSpecifications,
            assignedEmployeeIds: item.assignedEmployees.map((entry) => entry.employeeId),
          },
          materialCatalog,
          materialPricing,
          materialFactorToBase: (materialId, quantityUomId) => {
            const material = budgetMaterialById.get(materialId);
            return material ? getFactorToBase(material, quantityUomId) : 1;
          },
          actualConsumption,
          teamProfiles: [],
        })
      );

      const budgetMaterials = new Map<
        string,
        { materialId: string; estimatedBaseQuantity: number; quotedCost: number }
      >();

      for (const estimate of estimates) {
        for (const material of estimate.materials) {
          const current = budgetMaterials.get(material.materialId) ?? {
            materialId: material.materialId,
            estimatedBaseQuantity: 0,
            quotedCost: 0,
          };
          current.estimatedBaseQuantity += material.estimatedBaseQuantity;
          current.quotedCost += material.quotedCost;
          budgetMaterials.set(material.materialId, current);
        }
      }

      let budgetMaterialQuantity = 0;
      let budgetMaterialCost = 0;
      for (const material of budgetMaterials.values()) {
        budgetMaterialQuantity += material.estimatedBaseQuantity;
        budgetMaterialCost += material.quotedCost;
      }

      const netMaterialQuantity = actualTotals.issuedMaterialQuantity - actualTotals.returnedMaterialQuantity;
      const netMaterialCost = actualTotals.issuedMaterialCost - actualTotals.returnedMaterialCost;
      const materialCostVariance = showBudget ? netMaterialCost - budgetMaterialCost : null;

      let unbudgetedMaterialCount = 0;
      let unbudgetedMaterialCost = 0;
      for (const [materialId, actual] of actualConsumption.entries()) {
        if (actual.actualIssuedBaseQuantity <= EPSILON && actual.actualIssuedCost <= EPSILON) continue;
        if (budgetMaterials.has(materialId)) continue;
        if (actual.actualIssuedCost <= EPSILON) continue;
        unbudgetedMaterialCount += 1;
        unbudgetedMaterialCost += actual.actualIssuedCost;
      }

      const parentJob = isParentJob ? job : job.parentJob;
      const variationJobWorkValue = isParentJob ? null : decimalToNumberOrZero(job.jobWorkValue) || null;
      const variationLpoValue = isParentJob ? null : decimalToNumberOrZero(job.lpoValue) || null;
      const parentJobWorkValue = decimalToNumberOrZero(parentJob?.jobWorkValue) || null;
      const parentLpoValue = decimalToNumberOrZero(parentJob?.lpoValue) || null;

      return {
        isParentJob,
        variationCount: isParentJob ? variationCountByParentJobId.get(job.id) ?? 0 : 0,
        customerId: job.customerId,
        customerName: job.customer?.name ?? 'Unknown customer',
        parentJobId: job.parentJobId ?? job.id,
        parentJobNumber: parentJob?.jobNumber ?? 'Unknown parent',
        variationJobId: job.id,
        variationJobNumber: job.jobNumber,
        variationDescription: job.description,
        status: job.status,
        budgetItemCount: items.length,
        budgetMaterialCount: budgetMaterials.size,
        budgetMaterialQuantity: showBudget ? budgetMaterialQuantity : null,
        budgetMaterialCost: showBudget ? budgetMaterialCost : null,
        issuedMaterialQuantity: actualTotals.issuedMaterialQuantity,
        issuedMaterialCost: actualTotals.issuedMaterialCost,
        returnedMaterialQuantity: actualTotals.returnedMaterialQuantity,
        returnedMaterialCost: actualTotals.returnedMaterialCost,
        netMaterialQuantity,
        netMaterialCost,
        madeOnJobCost: actualTotals.madeOnJobCost,
        reconcileQuantity: actualTotals.reconcileQuantity,
        reconcileCost: actualTotals.reconcileCost,
        unbudgetedMaterialCount,
        unbudgetedMaterialCost,
        materialCostVariance,
        budgetVariancePct:
          materialCostVariance != null && budgetMaterialCost > EPSILON ? (materialCostVariance / budgetMaterialCost) * 100 : null,
        variationJobWorkValue,
        variationLpoValue,
        parentJobWorkValue,
        parentLpoValue,
        materialMarginAgainstVariationValue:
          variationJobWorkValue != null ? variationJobWorkValue - netMaterialCost : null,
        warningCount: estimates.reduce((sum, estimate) => sum + estimate.warnings.length, 0),
      };
    });

    /** A parent row already has its variations in it, so money and job counts come from the parent rows only. */
    const parentRows = rows.filter((row) => row.isParentJob);
    const varianceByParentJobId = new Map(parentRows.map((row) => [row.parentJobId, row.materialCostVariance ?? 0]));

    return successResponse({
      summary: {
        totalVariations: rows.filter((row) => !row.isParentJob).length,
        activeVariations: rows.filter((row) => !row.isParentJob && row.status === 'ACTIVE').length,
        customersCovered: new Set(rows.map((row) => row.customerId)).size,
        totalBudgetMaterialCost: parentRows.reduce((sum, row) => sum + (row.budgetMaterialCost ?? 0), 0),
        totalNetMaterialCost: parentRows.reduce((sum, row) => sum + row.netMaterialCost, 0),
        overBudgetCount: parentRows.filter((row) => (row.materialCostVariance ?? 0) > 0.005).length,
        withUnbudgetedMaterialCount: parentRows.filter((row) => row.unbudgetedMaterialCount > 0).length,
        reconcileLinkedCount: parentRows.filter((row) => row.reconcileCost > 0.005).length,
      },
      /** Most over budget first, each parent job followed by its variations. */
      rows: rows.sort((a, b) =>
        (varianceByParentJobId.get(b.parentJobId) ?? 0) - (varianceByParentJobId.get(a.parentJobId) ?? 0) ||
        a.parentJobNumber.localeCompare(b.parentJobNumber) ||
        a.parentJobId.localeCompare(b.parentJobId) ||
        Number(b.isParentJob) - Number(a.isParentJob) ||
        a.variationJobNumber.localeCompare(b.variationJobNumber)
      ),
    });
  } catch (error) {
    console.error('[job-profitability]', error);
    return errorResponse('Failed to load job profitability report', 500);
  }
}
