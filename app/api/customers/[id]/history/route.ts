import { auth } from '@/auth';
import { canManageAccounting } from '@/lib/accounting/access';
import { canViewCustomers } from '@/lib/auth/customerAccess';
import { loadCustomerHistory } from '@/lib/customers/loadCustomerHistory';
import { prisma } from '@/lib/db/prisma';
import { salesAccess } from '@/lib/sales/access';
import { errorResponse, successResponse } from '@/lib/utils/apiResponse';

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  if (!canViewCustomers(session.user)) return errorResponse('Forbidden', 403);
  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);

  const { id } = await params;
  const customer = await prisma.customer.findFirst({
    where: { id, companyId: session.user.activeCompanyId },
    select: { id: true, name: true },
  });
  if (!customer) return errorResponse('Customer not found', 404);

  const result = await loadCustomerHistory(prisma, {
    companyId: session.user.activeCompanyId,
    customerId: customer.id,
    access: salesAccess(session.user),
    canManageAccounting: canManageAccounting(session.user),
    searchParams: new URL(req.url).searchParams,
  });
  if (!result.ok) return errorResponse(result.error, result.status);
  return successResponse({ rows: result.rows, hasMore: result.hasMore });
}
