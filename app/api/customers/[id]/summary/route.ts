import { auth } from '@/auth';
import { canManageAccounting } from '@/lib/accounting/access';
import { canViewCustomers } from '@/lib/auth/customerAccess';
import { canViewCustomerPayments } from '@/lib/customers/customerHistoryRules';
import { loadCustomerSummary } from '@/lib/customers/loadCustomerSummary';
import { prisma } from '@/lib/db/prisma';
import { salesAccess } from '@/lib/sales/access';
import { errorResponse, successResponse } from '@/lib/utils/apiResponse';

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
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

  const access = salesAccess(session.user);
  const summary = await loadCustomerSummary(prisma, {
    companyId: session.user.activeCompanyId,
    customerId: customer.id,
    canViewMoney: canViewCustomerPayments(access, canManageAccounting(session.user)),
    canViewInvoices: access.purchaseOrdersView,
  });
  return successResponse(summary);
}
