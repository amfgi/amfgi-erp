import { successResponse } from '@/lib/utils/apiResponse';
import { requireSalesSession, salesErrorResponse } from '@/lib/sales/http';
import { proformaJobSource } from '@/lib/sales/invoiceService';
import { SalesError } from '@/lib/sales/service';

/** Job details, quoted items and payments received for the proforma sheet. */
export async function GET(req: Request) {
  try {
    const session = await requireSalesSession();
    if (!session.access.purchaseOrdersView) throw new SalesError('Forbidden', 403);
    const params = new URL(req.url).searchParams;
    const jobId = params.get('jobId')?.trim() ?? '';
    if (!jobId) throw new SalesError('Choose a job.');
    const exclude = params.get('exclude')?.trim() ?? '';
    return successResponse(await proformaJobSource(session.companyId, jobId, exclude));
  } catch (error) {
    return salesErrorResponse(error);
  }
}
