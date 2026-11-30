import { successResponse } from '@/lib/utils/apiResponse';
import { requireSalesSession, salesErrorResponse } from '@/lib/sales/http';
import { deleteInvoiceDraft, getInvoice, updateInvoiceDraft } from '@/lib/sales/invoiceService';
import { SalesError } from '@/lib/sales/service';

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: RouteContext) {
  try {
    const session = await requireSalesSession();
    if (!session.access.purchaseOrdersView) throw new SalesError('Forbidden', 403);
    const { id } = await params;
    return successResponse(await getInvoice(session.companyId, id));
  } catch (error) {
    return salesErrorResponse(error);
  }
}

export async function PATCH(req: Request, { params }: RouteContext) {
  try {
    const session = await requireSalesSession();
    if (!session.access.purchaseOrdersManage) throw new SalesError('Forbidden', 403);
    const { id } = await params;
    const body = await req.json().catch(() => null);
    const lines = Array.isArray(body?.lines) ? body.lines : null;
    if (!lines) throw new SalesError('Enter the line quantities.');
    return successResponse(
      await updateInvoiceDraft({
        companyId: session.companyId,
        id,
        lines: lines.map((line: { id?: unknown; quantity?: unknown }) => ({
          id: typeof line?.id === 'string' ? line.id : '',
          quantity: Number(line?.quantity),
        })),
      }),
    );
  } catch (error) {
    return salesErrorResponse(error);
  }
}

export async function DELETE(_req: Request, { params }: RouteContext) {
  try {
    const session = await requireSalesSession();
    if (!session.access.purchaseOrdersManage) throw new SalesError('Forbidden', 403);
    const { id } = await params;
    await deleteInvoiceDraft(session.companyId, id);
    return successResponse({ id });
  } catch (error) {
    return salesErrorResponse(error);
  }
}
