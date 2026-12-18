import { successResponse } from '@/lib/utils/apiResponse';
import { requireSalesSession, salesErrorResponse } from '@/lib/sales/http';
import { proformaSheetSource } from '@/lib/sales/invoiceService';
import { SalesError } from '@/lib/sales/service';

/** Customer details and jobs for the proforma sheet. */
export async function GET(req: Request) {
  try {
    const session = await requireSalesSession();
    if (!session.access.purchaseOrdersView) throw new SalesError('Forbidden', 403);
    const customerId = new URL(req.url).searchParams.get('customerId')?.trim() ?? '';
    return successResponse(await proformaSheetSource(session.companyId, customerId));
  } catch (error) {
    return salesErrorResponse(error);
  }
}
