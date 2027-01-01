import { auth } from '@/auth';
import { prisma } from '@/lib/db/prisma';
import { jobMaterialSummary } from '@/lib/jobs/jobMaterialSummary';
import { costsFor } from '@/lib/permissions/materialCost';
import { successResponse, errorResponse } from '@/lib/utils/apiResponse';

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  if (!session.user.isSuperAdmin && !session.user.permissions.includes('job.view')) {
    return errorResponse('Forbidden', 403);
  }

  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);

  const { id } = await params;
  const { searchParams } = new URL(req.url);
  const requestedJobIds = searchParams.getAll('jobIds').filter(Boolean);

  const companyId = session.user.activeCompanyId;

  let jobIdsToScope: string[] = [id];
  if (requestedJobIds.length > 0) {
    const validJobs = await prisma.job.findMany({
      where: { companyId, id: { in: requestedJobIds } },
      select: { id: true },
    });
    if (validJobs.length === 0) {
      return errorResponse('No matching jobs found', 404);
    }
    jobIdsToScope = validJobs.map((row) => row.id);
  }

  const transactions = await prisma.transaction.findMany({
    where: {
      jobId: { in: jobIdsToScope },
      companyId,
      type: {
        in: ['STOCK_OUT', 'RETURN'],
      },
    },
    include: {
      material: {
        select: {
          id: true,
          name: true,
          unit: true,
        },
      },
      batchesUsed: { select: { costAmount: true } },
    },
  });

  return successResponse(costsFor(session.user, jobMaterialSummary(transactions)));
}
