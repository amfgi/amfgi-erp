import { auth } from '@/auth';
import { prisma } from '@/lib/db/prisma';
import { listReceivableLedgerChoices } from '@/lib/customers/customerReceivable';
import { successResponse, errorResponse } from '@/lib/utils/apiResponse';

export async function GET(req: Request) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  const canChoose = session.user.isSuperAdmin
    || session.user.permissions.includes('customer.create')
    || session.user.permissions.includes('customer.edit');
  if (!canChoose) return errorResponse('Forbidden', 403);
  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);

  const exceptCustomerId = new URL(req.url).searchParams.get('customerId')?.trim() || null;
  try {
    const items = await listReceivableLedgerChoices(prisma, session.user.activeCompanyId, exceptCustomerId);
    return successResponse({ items });
  } catch {
    return errorResponse('Failed to load receivable ledgers', 500);
  }
}
