import { successResponse } from '@/lib/utils/apiResponse';
import { requireSalesSession, salesErrorResponse } from '@/lib/sales/http';
import { convertProforma } from '@/lib/sales/invoiceService';
import { SalesError } from '@/lib/sales/service';

/** Makes an invoice draft from the proforma. Nothing is posted until the draft is posted. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSalesSession();
    if (!session.access.purchaseOrdersManage) throw new SalesError('Forbidden', 403);
    const { id } = await params;
    const body = await req.json().catch(() => null);
    const record = body && typeof body === 'object' ? body as Record<string, unknown> : {};
    return successResponse(await convertProforma({
      companyId: session.companyId,
      id,
      userId: session.userId,
      date: typeof record.date === 'string' ? record.date : undefined,
    }));
  } catch (error) {
    return salesErrorResponse(error);
  }
}
