import { auth } from '@/auth';
import {
  createLocalPurchaseOrder,
  LpoError,
  listOpenLocalPurchaseOrders,
  readLpoStatusFilter,
  type LpoWriteInput,
} from '@/lib/stock/localPurchaseOrderService';
import { errorResponse, successResponse } from '@/lib/utils/apiResponse';

function canReceive(user: { isSuperAdmin?: boolean; permissions?: string[] }) {
  return Boolean(user.isSuperAdmin || user.permissions?.includes('transaction.stock_in'));
}

function readWriteBody(body: unknown): LpoWriteInput {
  const record = body && typeof body === 'object' ? body as Record<string, unknown> : {};
  const lines = Array.isArray(record.lines) ? record.lines : [];
  return {
    lpoNumber: typeof record.lpoNumber === 'string' ? record.lpoNumber : null,
    supplierId: typeof record.supplierId === 'string' ? record.supplierId : '',
    orderDate: typeof record.orderDate === 'string' ? record.orderDate : '',
    expectedDate: typeof record.expectedDate === 'string' ? record.expectedDate : null,
    notes: typeof record.notes === 'string' ? record.notes : null,
    includeTax: record.includeTax === true,
    taxAmount: typeof record.taxAmount === 'number' ? record.taxAmount : null,
    document: record.document ?? undefined,
    lines: lines.map((line) => {
      const row = line && typeof line === 'object' ? line as Record<string, unknown> : {};
      return {
        materialId: typeof row.materialId === 'string' ? row.materialId : '',
        quantity: typeof row.quantity === 'number' ? row.quantity : Number(row.quantity),
        quantityUomId: typeof row.quantityUomId === 'string' ? row.quantityUomId : null,
        unitCost: typeof row.unitCost === 'number' ? row.unitCost : Number(row.unitCost),
        warehouseId: typeof row.warehouseId === 'string' ? row.warehouseId : '',
      };
    }),
  };
}

export async function GET(req: Request) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  if (!canReceive(session.user)) return errorResponse('Forbidden', 403);
  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);
  const url = new URL(req.url);
  const search = url.searchParams.get('search') ?? undefined;
  const status = readLpoStatusFilter(url.searchParams.get('status'));
  try {
    const items = await listOpenLocalPurchaseOrders(session.user.activeCompanyId, search, status);
    return successResponse({ items });
  } catch (error) {
    console.error(error);
    if (error instanceof LpoError) return errorResponse(error.message, error.status);
    return errorResponse('Could not load local purchase orders', 500);
  }
}

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  if (!canReceive(session.user)) return errorResponse('Forbidden', 403);
  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);
  try {
    const created = await createLocalPurchaseOrder(session.user.activeCompanyId, readWriteBody(await req.json()));
    return successResponse(created, 201);
  } catch (error) {
    if (error instanceof LpoError) return errorResponse(error.message, error.status);
    return errorResponse('Could not create the local purchase order', 500);
  }
}
