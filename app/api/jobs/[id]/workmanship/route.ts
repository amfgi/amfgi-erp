import { z } from 'zod';

import { auth } from '@/auth';
import { prisma } from '@/lib/db/prisma';
import { canHrCompensationView } from '@/lib/hr/compensationPermissions';
import { workmanshipJobIds } from '@/lib/jobs/jobWorkmanship';
import { loadJobWorkmanship } from '@/lib/jobs/loadJobWorkmanship';
import { P } from '@/lib/permissions';
import { errorResponse, successResponse } from '@/lib/utils/apiResponse';

const DayParam = z.iso.date('Invalid date').or(z.literal(''));

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  if (!session.user.isSuperAdmin && !session.user.permissions.includes(P.JOB_VIEW)) {
    return errorResponse('Forbidden', 403);
  }
  const companyId = session.user.activeCompanyId;
  if (!companyId) return errorResponse('No active company selected', 400);

  const { id } = await params;
  const { searchParams } = new URL(req.url);
  const range = z.object({ from: DayParam, to: DayParam }).safeParse({
    from: searchParams.get('from') ?? '',
    to: searchParams.get('to') ?? '',
  });
  if (!range.success) return errorResponse(range.error.issues[0]?.message ?? 'Invalid date', 422);

  const job = await prisma.job.findFirst({
    where: { id, companyId },
    select: { id: true, variations: { where: { companyId }, select: { id: true } } },
  });
  if (!job) return errorResponse('Job not found', 404);

  const jobIds = workmanshipJobIds(
    [job.id, ...job.variations.map((variation) => variation.id)],
    searchParams.getAll('jobIds').filter(Boolean)
  );
  if (!jobIds) return errorResponse('No matching jobs found', 404);

  return successResponse(
    await loadJobWorkmanship({ companyId, jobIds, ...range.data, showSalary: canHrCompensationView(session.user) })
  );
}
