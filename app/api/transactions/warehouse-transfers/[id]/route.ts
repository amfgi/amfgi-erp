import { auth } from '@/auth';
import { prisma } from '@/lib/db/prisma';
import { publishLiveUpdate } from '@/lib/live-updates/server';
import { canTransferWarehouse, canViewWarehouseTransferApi } from '@/lib/permissions/stockModuleAccess';
import {
  deleteWarehouseTransfer,
  getWarehouseTransfer,
  WarehouseTransferError,
} from '@/lib/stock/warehouseTransferDocument';
import { errorResponse, successResponse } from '@/lib/utils/apiResponse';

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  if (!canViewWarehouseTransferApi(session.user.permissions, session.user.isSuperAdmin)) {
    return errorResponse('Forbidden', 403);
  }
  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);

  const { id } = await params;
  try {
    return successResponse(await getWarehouseTransfer(prisma, session.user.activeCompanyId, id));
  } catch (error) {
    if (error instanceof WarehouseTransferError) return errorResponse(error.message, error.status);
    return errorResponse('Failed to fetch the warehouse transfer', 500);
  }
}

export async function DELETE(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  if (!canTransferWarehouse(session.user.permissions, session.user.isSuperAdmin)) {
    return errorResponse('Forbidden', 403);
  }
  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);

  const companyId = session.user.activeCompanyId;
  const { id } = await params;
  try {
    const result = await prisma.$transaction((tx) =>
      deleteWarehouseTransfer(tx, { companyId, id, sessionUser: session.user }),
    );
    publishLiveUpdate({
      companyId,
      channel: 'stock',
      entity: 'warehouse_transfer',
      action: 'deleted',
    });
    return successResponse({ deleted: true, ...result });
  } catch (error) {
    if (error instanceof WarehouseTransferError) return errorResponse(error.message, error.status);
    return errorResponse(error instanceof Error ? error.message : 'Failed to delete the warehouse transfer', 500);
  }
}
