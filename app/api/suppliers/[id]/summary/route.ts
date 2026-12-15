import { auth } from '@/auth';
import { canViewSuppliers } from '@/lib/auth/supplierAccess';
import { prisma } from '@/lib/db/prisma';
import { loadSupplierSummary } from '@/lib/suppliers/loadSupplierSummary';
import { errorResponse, successResponse } from '@/lib/utils/apiResponse';

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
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

  const summary = await loadSupplierSummary(prisma, {
    companyId: session.user.activeCompanyId,
    supplierId: supplier.id,
    supplierName: supplier.name,
  });
  return successResponse(summary);
}
