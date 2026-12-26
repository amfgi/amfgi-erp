import { auth } from '@/auth';
import { LpoError } from '@/lib/stock/localPurchaseOrderService';
import { createLpoSavedTerms, listLpoSavedTerms } from '@/lib/stock/lpoSavedTerms';
import { errorResponse, successResponse } from '@/lib/utils/apiResponse';

export const dynamic = 'force-dynamic';

function canReceive(user: { isSuperAdmin?: boolean; permissions?: string[] }) {
  return Boolean(user.isSuperAdmin || user.permissions?.includes('transaction.stock_in'));
}

/** Terms rows saved for later on the LPO sheet, for the active company. */
export async function GET() {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  if (!canReceive(session.user)) return errorResponse('Forbidden', 403);
  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);
  try {
    return successResponse(await listLpoSavedTerms(session.user.activeCompanyId));
  } catch {
    return errorResponse('Could not load the saved terms', 500);
  }
}

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  if (!canReceive(session.user)) return errorResponse('Forbidden', 403);
  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);
  try {
    const body = (await req.json().catch(() => ({}))) as { name?: unknown; label?: unknown; value?: unknown };
    return successResponse(await createLpoSavedTerms(session.user.activeCompanyId, typeof body.name === 'string' ? body.name : '', body), 201);
  } catch (error) {
    if (error instanceof LpoError) return errorResponse(error.message, error.status);
    return errorResponse('Could not save the terms', 500);
  }
}
