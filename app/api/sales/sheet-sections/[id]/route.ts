import { successResponse } from '@/lib/utils/apiResponse';
import { requireSalesSession, salesErrorResponse } from '@/lib/sales/http';
import { SalesError } from '@/lib/sales/service';
import { deleteSheetSection, renameSheetSection, setSheetSectionStoreData } from '@/lib/sales/sheetSections';

export const dynamic = 'force-dynamic';

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSalesSession();
    if (!session.access.purchaseOrdersManage) throw new SalesError('Forbidden', 403);
    const { id } = await params;
    const body = (await req.json().catch(() => ({}))) as { name?: unknown; storeData?: unknown };
    // { storeData } turns Store data on or off; { name } renames.
    if (typeof body.storeData === 'boolean') return successResponse(await setSheetSectionStoreData(session.companyId, id, body.storeData));
    return successResponse(await renameSheetSection(session.companyId, id, typeof body.name === 'string' ? body.name : ''));
  } catch (error) {
    return salesErrorResponse(error);
  }
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSalesSession();
    if (!session.access.purchaseOrdersManage) throw new SalesError('Forbidden', 403);
    const { id } = await params;
    return successResponse(await deleteSheetSection(session.companyId, id));
  } catch (error) {
    return salesErrorResponse(error);
  }
}
