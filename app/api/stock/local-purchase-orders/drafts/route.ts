import { auth } from '@/auth';
import { createLpoDrafts, LpoDraftsSchema } from '@/lib/stock/lpoDrafts';
import { LpoError } from '@/lib/stock/localPurchaseOrderService';
import { errorResponse, successResponse } from '@/lib/utils/apiResponse';

function canReceive(user: { isSuperAdmin?: boolean; permissions?: string[] }) {
  return Boolean(user.isSuperAdmin || user.permissions?.includes('transaction.stock_in'));
}

/** Draft LPOs for materials picked on the low stock list, one for each supplier. */
export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  if (!canReceive(session.user)) return errorResponse('Forbidden', 403);
  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);
  const parsed = LpoDraftsSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message ?? 'Invalid drafts', 422);
  try {
    return successResponse(await createLpoDrafts(session.user.activeCompanyId, parsed.data), 201);
  } catch (error) {
    if (error instanceof LpoError) return errorResponse(error.message, error.status);
    console.error(error);
    return errorResponse('Could not create the drafts', 500);
  }
}
