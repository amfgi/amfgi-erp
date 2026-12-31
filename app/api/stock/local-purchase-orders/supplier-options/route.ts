import { auth } from '@/auth';
import { loadLpoSupplierOptions } from '@/lib/stock/lpoDrafts';
import { errorResponse, successResponse } from '@/lib/utils/apiResponse';

function canReceive(user: { isSuperAdmin?: boolean; permissions?: string[] }) {
  return Boolean(user.isSuperAdmin || user.permissions?.includes('transaction.stock_in'));
}

/** The suppliers each material (`ids`, comma separated) was bought from, latest first. */
export async function GET(req: Request) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  if (!canReceive(session.user)) return errorResponse('Forbidden', 403);
  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);
  const ids = [...new Set((new URL(req.url).searchParams.get('ids') ?? '').split(',').filter(Boolean))].slice(0, 200);
  if (ids.length === 0) return successResponse({ options: {} });
  try {
    return successResponse({ options: await loadLpoSupplierOptions(session.user.activeCompanyId, ids) });
  } catch (error) {
    console.error(error);
    return errorResponse('Could not load the suppliers', 500);
  }
}
