import { auth } from '@/auth';
import { loadMaterialOrderStatus } from '@/lib/stock/lpoDrafts';
import { errorResponse, successResponse } from '@/lib/utils/apiResponse';

function canReceive(user: { isSuperAdmin?: boolean; permissions?: string[] }) {
  return Boolean(user.isSuperAdmin || user.permissions?.includes('transaction.stock_in'));
}

/** Which materials are on an open LPO or on a draft. */
export async function GET() {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  if (!canReceive(session.user)) return errorResponse('Forbidden', 403);
  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);
  try {
    return successResponse(await loadMaterialOrderStatus(session.user.activeCompanyId));
  } catch (error) {
    console.error(error);
    return errorResponse('Could not load what is on order', 500);
  }
}
