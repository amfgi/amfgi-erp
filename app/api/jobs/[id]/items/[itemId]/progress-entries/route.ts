import { auth } from '@/auth';
import { randomUUID } from 'crypto';
import { prisma } from '@/lib/db/prisma';
import { resolveJobBudgetContext } from '@/lib/job-costing/budgetJobContext';
import { syncTrackedJobItemProgress } from '@/lib/job-costing/jobItemProgressTracking';
import { postProductionStockForProgressEntry } from '@/lib/stock/productionStockPosting';
import {
  canEditJobBudgetJobsApi,
  canViewJobBudgetJobsApi,
} from '@/lib/permissions/stockModuleAccess';
import { errorResponse, successResponse } from '@/lib/utils/apiResponse';
import { decimalToNumberOrZero } from '@/lib/utils/decimal';
import { z } from 'zod';

const ProgressEntrySchema = z.object({
  trackerId: z.string().min(1),
  entryDate: z.string().min(1),
  quantity: z.number().positive(),
  note: z.string().max(2000).optional().nullable(),
});

async function loadJobItem(companyId: string, routeJobId: string, itemId: string) {
  const ctx = await resolveJobBudgetContext(prisma, companyId, routeJobId);
  if (!ctx) return null;
  return prisma.jobItem.findFirst({
    where: {
      id: itemId,
      jobId: ctx.budgetJobId,
      companyId,
    },
  });
}

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string; itemId: string }> }
) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  if (!canViewJobBudgetJobsApi(session.user.permissions, session.user.isSuperAdmin)) {
    return errorResponse('Forbidden', 403);
  }
  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);
  const companyId = session.user.activeCompanyId;

  const { id, itemId } = await params;
  const item = await loadJobItem(companyId, id, itemId);
  if (!item) return errorResponse('Job item not found', 404);

  const rows = await prisma.jobItemProgressEntry.findMany({
    where: {
      companyId,
      jobItemId: itemId,
    },
    orderBy: [{ entryDate: 'desc' }, { createdAt: 'desc' }],
  });

  return successResponse(
    rows.map((row) => ({
      ...row,
      quantity: decimalToNumberOrZero(row.quantity),
    }))
  );
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string; itemId: string }> }
) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  if (!canEditJobBudgetJobsApi(session.user.permissions, session.user.isSuperAdmin)) {
    return errorResponse('Forbidden', 403);
  }
  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);
  const companyId = session.user.activeCompanyId;

  const { id, itemId } = await params;
  const item = await loadJobItem(companyId, id, itemId);
  if (!item) return errorResponse('Job item not found', 404);
  if (!item.trackingEnabled || !Array.isArray(item.trackingItems) || item.trackingItems.length === 0) {
    return errorResponse('This budget item is not configured for tracked quantity progress', 422);
  }

  const body = await req.json();
  const parsed = ProgressEntrySchema.safeParse(body);
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message ?? 'Validation error', 422);
  const hasTracker = item.trackingItems.some((entry) => typeof entry === 'object' && entry !== null && (entry as { id?: unknown }).id === parsed.data.trackerId);
  if (!hasTracker) return errorResponse('Tracked item not found on this budget item', 422);

  /** Block entries that would push cumulative qty past the tracker's target. */
  const trackerDef = item.trackingItems.find(
    (entry) => typeof entry === 'object' && entry !== null && (entry as { id?: unknown }).id === parsed.data.trackerId
  ) as { targetValue?: unknown; label?: unknown } | undefined;
  const target = Number(trackerDef?.targetValue ?? 0);
  /** Checked again once the item is locked, so two entries sent together cannot both use the same remaining target. */
  const overTarget = async (db: Pick<typeof prisma, 'jobItemProgressEntry'>) => {
    if (target <= 0) return null;
    const cumAgg = await db.jobItemProgressEntry.aggregate({
      where: { companyId, jobItemId: itemId, trackerId: parsed.data.trackerId },
      _sum: { quantity: true },
    });
    const currentCumulative = decimalToNumberOrZero(cumAgg._sum.quantity ?? 0);
    const remaining = Math.max(0, target - currentCumulative);
    if (parsed.data.quantity <= remaining) return null;
    const label = typeof trackerDef?.label === 'string' ? trackerDef.label : 'tracker';
    return `Quantity exceeds remaining target for "${label}". Remaining: ${remaining.toLocaleString()}.`;
  };
  const targetProblem = await overTarget(prisma);
  if (targetProblem) return errorResponse(targetProblem, 422);

  try {
    const entryDate = new Date(parsed.data.entryDate);
    const entry = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "JobItem" WHERE id = ${itemId} AND "companyId" = ${companyId} FOR UPDATE`;
      const problem = await overTarget(tx);
      if (problem) throw new Error(problem);
      const created = await tx.jobItemProgressEntry.create({
        data: {
          id: randomUUID(),
          companyId,
          jobItemId: itemId,
          trackerId: parsed.data.trackerId,
          entryDate,
          quantity: parsed.data.quantity,
          note: parsed.data.note?.trim() || null,
          createdBy: session.user.id,
          updatedAt: new Date(),
        },
      });
      await syncTrackedJobItemProgress(tx, companyId, itemId);
      await postProductionStockForProgressEntry(tx, {
        companyId,
        progressEntryId: created.id,
        jobItemId: itemId,
        trackerId: parsed.data.trackerId,
        quantity: parsed.data.quantity,
        entryDate,
        user: session.user,
      });
      return created;
    });

    return successResponse(
      {
        ...entry,
        quantity: decimalToNumberOrZero(entry.quantity),
      },
      201
    );
  } catch (err: unknown) {
    return errorResponse(err instanceof Error ? err.message : 'Failed to save progress entry', 400);
  }
}
