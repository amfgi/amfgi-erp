import { successResponse } from '@/lib/utils/apiResponse';
import { requireSalesSession, salesErrorResponse } from '@/lib/sales/http';
import { postDraftInvoice } from '@/lib/sales/invoiceService';
import { SalesError } from '@/lib/sales/service';

/** Posts an invoice draft to the customer's receivable ledger. */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSalesSession();
    if (!session.access.purchaseOrdersManage) throw new SalesError('Forbidden', 403);
    const { id } = await params;
    return successResponse(await postDraftInvoice({ companyId: session.companyId, id, userId: session.userId }));
  } catch (error) {
    return salesErrorResponse(error);
  }
}
