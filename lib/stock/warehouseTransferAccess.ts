import { auth } from '@/auth';
import { prisma } from '@/lib/db/prisma';
import { canTransferWarehouse, canViewWarehouseTransferApi } from '@/lib/permissions/stockModuleAccess';
import { errorResponse } from '@/lib/utils/apiResponse';

/** The transfer whose files are asked for. Whoever can make a transfer can add and remove its files. */
export async function warehouseTransferForFiles(id: string, action: 'view' | 'change') {
  const refuse = (message: string, status: number) => ({ ok: false as const, response: errorResponse(message, status) });
  const session = await auth();
  if (!session?.user) return refuse('Unauthorized', 401);
  const allowed = action === 'change' ? canTransferWarehouse : canViewWarehouseTransferApi;
  if (!allowed(session.user.permissions, session.user.isSuperAdmin)) return refuse('Forbidden', 403);
  if (!session.user.activeCompanyId) return refuse('No active company selected', 400);
  const transfer = await prisma.warehouseTransfer.findFirst({
    where: { id, companyId: session.user.activeCompanyId, deletedAt: null },
    select: { id: true, companyId: true, number: true },
  });
  if (!transfer) return refuse('Warehouse transfer not found', 404);
  return { ok: true as const, transfer };
}
