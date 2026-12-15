import { auth } from '@/auth';
import { canViewSuppliers } from '@/lib/auth/supplierAccess';
import { prisma } from '@/lib/db/prisma';
import { loadSupplierDeleteDecision } from '@/lib/suppliers/loadSupplierDeleteDecision';
import { successResponse, errorResponse } from '@/lib/utils/apiResponse';

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  if (!canViewSuppliers(session.user)) {
    return errorResponse('Forbidden', 403);
  }

  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);

  const { id } = await params;
  const companyId = session.user.activeCompanyId;

  const supplier = await prisma.supplier.findFirst({
    where: { id, companyId },
    select: { id: true, name: true, source: true },
  });
  if (!supplier) return errorResponse('Supplier not found', 404);

  const decision = await loadSupplierDeleteDecision(prisma, {
    companyId,
    supplierId: supplier.id,
    supplierName: supplier.name,
    source: supplier.source,
  });

  return successResponse(decision);
}
