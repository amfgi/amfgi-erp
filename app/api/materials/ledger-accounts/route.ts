import { auth } from '@/auth';
import { listMaterialLedgerChoices } from '@/lib/accounting/materialLedgers';
import { errorResponse, successResponse } from '@/lib/utils/apiResponse';

export async function GET() {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  if (!session.user.isSuperAdmin && !session.user.permissions.includes('material.view')) {
    return errorResponse('Forbidden', 403);
  }
  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);
  const choices = await listMaterialLedgerChoices(session.user.activeCompanyId);
  return successResponse(choices);
}
