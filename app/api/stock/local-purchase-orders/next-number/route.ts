import { auth } from '@/auth';
import { prisma } from '@/lib/db/prisma';
import { assignNextLpoNumber, lpoCompany, LpoError } from '@/lib/stock/localPurchaseOrderService';
import { errorResponse, successResponse } from '@/lib/utils/apiResponse';

function canReceive(user: { isSuperAdmin?: boolean; permissions?: string[] }) {
  return Boolean(user.isSuperAdmin || user.permissions?.includes('transaction.stock_in'));
}

export async function GET() {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  if (!canReceive(session.user)) return errorResponse('Forbidden', 403);
  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);
  try {
    const lpoNumber = await assignNextLpoNumber(session.user.activeCompanyId);
    const company = await prisma.company.findUnique({
      where: { id: session.user.activeCompanyId },
      select: { id: true, name: true, address: true, phone: true, email: true, letterheadUrl: true, operationalSettings: true },
    });
    return successResponse({
      lpoNumber,
      company: company
        ? lpoCompany(company)
        : { name: '', address: null, phone: null, email: null, letterheadUrl: null, trn: null },
    });
  } catch (error) {
    if (error instanceof LpoError) return errorResponse(error.message, error.status);
    return errorResponse('Could not assign the next LPO number', 500);
  }
}
