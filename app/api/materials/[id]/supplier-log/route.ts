import { auth } from '@/auth';
import { costsFor } from '@/lib/permissions/materialCost';
import { prisma } from '@/lib/db/prisma';
import { loadMaterialSupplierLogs } from '@/lib/stock/loadMaterialSupplierLog';
import { successResponse, errorResponse } from '@/lib/utils/apiResponse';

/** `?history=all` returns every receipt of each supplier instead of the latest few. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);

  const { id } = await params;
  const companyId = session.user.activeCompanyId;
  const fullHistory = new URL(req.url).searchParams.get('history') === 'all';

  try {
    const material = await prisma.material.findUnique({ where: { id } });
    if (!material || material.companyId !== companyId) {
      return errorResponse('Material not found', 404);
    }

    const logs = await loadMaterialSupplierLogs(companyId, [id], fullHistory ? Infinity : undefined);
    const suppliers = logs.get(id) ?? [];

    return successResponse(costsFor(session.user, { suppliers }, ['price']));
  } catch (err: unknown) {
    return errorResponse(err instanceof Error ? err.message : 'Failed to fetch supplier log', 400);
  }
}
