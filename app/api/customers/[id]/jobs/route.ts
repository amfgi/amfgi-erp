import { auth } from '@/auth';
import { canViewMaterialCost } from '@/lib/permissions/materialCost';
import { canManageAccounting } from '@/lib/accounting/access';
import { canViewCustomers } from '@/lib/auth/customerAccess';
import { canViewCustomerPayments } from '@/lib/customers/customerHistoryRules';
import { loadCustomerJobs } from '@/lib/customers/loadCustomerJobs';
import { prisma } from '@/lib/db/prisma';
import { P } from '@/lib/permissions';
import { canViewJobsListApi } from '@/lib/permissions/stockModuleAccess';
import { salesAccess } from '@/lib/sales/access';
import { errorResponse, successResponse } from '@/lib/utils/apiResponse';

/** Every job and variation of one customer, with value and material cost of each, and what is invoiced, received and due on the parent jobs. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  const user = session.user;
  if (!canViewCustomers(user) || !canViewJobsListApi(user.permissions, user.isSuperAdmin)) {
    return errorResponse('Forbidden', 403);
  }
  if (!user.activeCompanyId) return errorResponse('No active company selected', 400);

  const { id } = await params;
  const access = salesAccess(user);
  const canViewMoney = canViewCustomerPayments(access, canManageAccounting(user));
  const canViewJobs = user.isSuperAdmin || user.permissions.includes(P.JOB_VIEW);
  const data = await loadCustomerJobs(prisma, {
    companyId: user.activeCompanyId,
    customerId: id,
    // The job page shows these values to everyone who may open it.
    canViewTotals: canViewMoney || canViewJobs,
    // The same people see the costing on the job page.
    canViewCosts: canViewJobs && canViewMaterialCost(user.permissions, user.isSuperAdmin),
    canViewMoney,
    canOpenInvoices: access.purchaseOrdersView,
  });
  return successResponse(data);
}
