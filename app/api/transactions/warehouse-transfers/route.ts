import { canViewWarehouseTransferApi } from '@/lib/permissions/stockModuleAccess';
import { auth } from '@/auth';
import { prisma } from '@/lib/db/prisma';
import { calendarDay } from '@/lib/documents/documentDateLimit';
import { parseListLimit, parseListOffset } from '@/lib/pagination/serverList';
import { successResponse, errorResponse } from '@/lib/utils/apiResponse';
import { listWarehouseTransfers } from '@/lib/stock/warehouseTransferDocument';

export async function GET(req: Request) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  if (!canViewWarehouseTransferApi(session.user.permissions, session.user.isSuperAdmin)) {
    return errorResponse('Forbidden', 403);
  }
  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);

  const companyId = session.user.activeCompanyId;
  const { searchParams } = new URL(req.url);
  const limitParam = searchParams.get('limit');
  const text = (key: string) => searchParams.get(key)?.trim() || undefined;
  const filters = {
    search: text('search'),
    sourceWarehouseId: text('sourceWarehouseId'),
    destinationWarehouseId: text('destinationWarehouseId'),
    from: calendarDay(searchParams.get('from') ?? '') ?? undefined,
    to: calendarDay(searchParams.get('to') ?? '') ?? undefined,
  };

  try {
    if (limitParam !== null) {
      return successResponse(
        await listWarehouseTransfers(prisma, companyId, filters, {
          limit: parseListLimit(limitParam),
          offset: parseListOffset(searchParams.get('offset')),
        }),
      );
    }
    const { items } = await listWarehouseTransfers(prisma, companyId, filters);
    return successResponse(items);
  } catch {
    return errorResponse('Failed to fetch warehouse transfers', 500);
  }
}
