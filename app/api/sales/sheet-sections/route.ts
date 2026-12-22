import { successResponse } from '@/lib/utils/apiResponse';
import { requireSalesSession, salesErrorResponse } from '@/lib/sales/http';
import { SalesError } from '@/lib/sales/service';
import { createSheetSection, listSheetSections } from '@/lib/sales/sheetSections';

export const dynamic = 'force-dynamic';

/** Saved sections for the proforma and invoice sheets, for the active company. */
export async function GET() {
  try {
    const session = await requireSalesSession();
    if (!session.access.purchaseOrdersView) throw new SalesError('Forbidden', 403);
    return successResponse(await listSheetSections(session.companyId));
  } catch (error) {
    return salesErrorResponse(error);
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSalesSession();
    if (!session.access.purchaseOrdersManage) throw new SalesError('Forbidden', 403);
    const body = (await req.json().catch(() => ({}))) as { name?: unknown; title?: unknown; body?: unknown };
    const name = typeof body.name === 'string' ? body.name : '';
    return successResponse(await createSheetSection(session.companyId, name, body), 201);
  } catch (error) {
    return salesErrorResponse(error);
  }
}
