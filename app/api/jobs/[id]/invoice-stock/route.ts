import { auth } from '@/auth';
import { prisma } from '@/lib/db/prisma';
import { stockTakenByInvoices } from '@/lib/sales/invoiceStock';
import { errorResponse, successResponse } from '@/lib/utils/apiResponse';

/** Materials that invoices already took out of stock for this job, so a dispatch does not take them twice. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  if (!session.user.isSuperAdmin && !session.user.permissions.includes('transaction.stock_out')) {
    return errorResponse('Forbidden', 403);
  }
  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);
  const { id } = await params;
  return successResponse(await stockTakenByInvoices(prisma, session.user.activeCompanyId, id));
}
