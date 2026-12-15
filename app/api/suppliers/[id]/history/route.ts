import { auth } from '@/auth';
import { canViewSuppliers } from '@/lib/auth/supplierAccess';
import { prisma } from '@/lib/db/prisma';
import { loadSupplierHistory } from '@/lib/suppliers/loadSupplierHistory';
import { errorResponse, successResponse } from '@/lib/utils/apiResponse';

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  if (!canViewSuppliers(session.user)) return errorResponse('Forbidden', 403);
  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);

  const { id } = await params;
  const supplier = await prisma.supplier.findFirst({
    where: { id, companyId: session.user.activeCompanyId },
    select: { id: true, name: true },
  });
  if (!supplier) return errorResponse('Supplier not found', 404);

  const result = await loadSupplierHistory(prisma, {
    companyId: session.user.activeCompanyId,
    supplierId: supplier.id,
    supplierName: supplier.name,
    searchParams: new URL(req.url).searchParams,
  });
  if (!result.ok) return errorResponse(result.error, result.status);
  return successResponse({ rows: result.rows, hasMore: result.hasMore });
}
