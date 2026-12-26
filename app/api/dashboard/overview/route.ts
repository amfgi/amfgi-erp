import { auth } from '@/auth';
import { canManageAccounting } from '@/lib/accounting/access';
import { loadDashboardOverview } from '@/lib/dashboard/overview';
import { prisma } from '@/lib/db/prisma';
import { P } from '@/lib/permissions';
import { errorResponse, successResponse } from '@/lib/utils/apiResponse';

export async function GET() {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);

  const access = {
    accounting: canManageAccounting(session.user),
    jobs: session.user.isSuperAdmin || session.user.permissions.includes(P.JOB_VIEW),
  };
  if (!access.accounting && !access.jobs) return errorResponse('Forbidden', 403);
  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);

  try {
    return successResponse(await loadDashboardOverview(prisma, session.user.activeCompanyId, access));
  } catch (error) {
    console.error('Dashboard overview error:', error);
    return errorResponse('Failed to load the dashboard figures', 500);
  }
}
