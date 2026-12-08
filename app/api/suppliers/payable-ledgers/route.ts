import { auth } from '@/auth';
import { canCreateSuppliers, canEditSuppliers } from '@/lib/auth/supplierAccess';
import { prisma } from '@/lib/db/prisma';
import { listPayableLedgerChoices } from '@/lib/suppliers/supplierPayable';
import { successResponse, errorResponse } from '@/lib/utils/apiResponse';

export async function GET(req: Request) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  if (!canCreateSuppliers(session.user) && !canEditSuppliers(session.user)) {
    return errorResponse('Forbidden', 403);
  }
  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);

  const exceptSupplierId = new URL(req.url).searchParams.get('supplierId')?.trim() || null;
  try {
    const items = await listPayableLedgerChoices(prisma, session.user.activeCompanyId, exceptSupplierId);
    return successResponse({ items });
  } catch {
    return errorResponse('Failed to load payable ledgers', 500);
  }
}
