import { auth } from '@/auth';
import { LpoError } from '@/lib/stock/localPurchaseOrderService';
import { deleteLpoSavedTerms, renameLpoSavedTerms } from '@/lib/stock/lpoSavedTerms';
import { errorResponse, successResponse } from '@/lib/utils/apiResponse';

export const dynamic = 'force-dynamic';

function canReceive(user: { isSuperAdmin?: boolean; permissions?: string[] }) {
  return Boolean(user.isSuperAdmin || user.permissions?.includes('transaction.stock_in'));
}

/** Renames saved LPO terms. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  if (!canReceive(session.user)) return errorResponse('Forbidden', 403);
  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);
  try {
    const { id } = await params;
    const body = (await req.json().catch(() => ({}))) as { name?: unknown };
    return successResponse(await renameLpoSavedTerms(session.user.activeCompanyId, id, typeof body.name === 'string' ? body.name : ''));
  } catch (error) {
    if (error instanceof LpoError) return errorResponse(error.message, error.status);
    return errorResponse('Could not rename the saved terms', 500);
  }
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  if (!canReceive(session.user)) return errorResponse('Forbidden', 403);
  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);
  try {
    const { id } = await params;
    return successResponse(await deleteLpoSavedTerms(session.user.activeCompanyId, id));
  } catch (error) {
    if (error instanceof LpoError) return errorResponse(error.message, error.status);
    return errorResponse('Could not delete the saved terms', 500);
  }
}
