import { successResponse } from '@/lib/utils/apiResponse';
import { requireSalesSession, salesErrorResponse } from '@/lib/sales/http';
import { invoiceFormOptions } from '@/lib/sales/invoiceService';
import { SalesError } from '@/lib/sales/service';

export async function GET() {
  try {
    const session = await requireSalesSession();
    if (!session.access.purchaseOrdersView) throw new SalesError('Forbidden', 403);
    return successResponse(await invoiceFormOptions(session.companyId, session.userId));
  } catch (error) {
    return salesErrorResponse(error);
  }
}
