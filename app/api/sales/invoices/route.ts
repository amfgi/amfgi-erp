import { successResponse } from '@/lib/utils/apiResponse';
import { requireSalesSession, salesErrorResponse } from '@/lib/sales/http';
import { createInvoiceFromPurchaseOrder, listInvoices } from '@/lib/sales/invoiceService';
import { SalesError } from '@/lib/sales/service';

export async function GET() {
  try {
    const session = await requireSalesSession();
    if (!session.access.purchaseOrdersView) throw new SalesError('Forbidden', 403);
    return successResponse(await listInvoices(session.companyId));
  } catch (error) {
    return salesErrorResponse(error);
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSalesSession();
    if (!session.access.purchaseOrdersManage) throw new SalesError('Forbidden', 403);
    const body = await req.json().catch(() => null);
    const salesQueryId = typeof body?.salesQueryId === 'string' ? body.salesQueryId.trim() : '';
    if (!salesQueryId) throw new SalesError('Choose a purchase order.');
    return successResponse(
      await createInvoiceFromPurchaseOrder({
        companyId: session.companyId,
        salesQueryId,
        userId: session.userId,
      }),
      201,
    );
  } catch (error) {
    return salesErrorResponse(error);
  }
}
