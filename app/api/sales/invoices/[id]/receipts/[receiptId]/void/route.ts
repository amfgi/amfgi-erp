import { successResponse } from '@/lib/utils/apiResponse';
import { requireSalesSession, salesErrorResponse } from '@/lib/sales/http';
import { voidInvoiceReceipt } from '@/lib/sales/invoiceService';
import { SalesError } from '@/lib/sales/service';

export async function POST(_req: Request, { params }: { params: Promise<{ id: string; receiptId: string }> }) {
  try {
    const session = await requireSalesSession();
    if (!session.access.purchaseOrdersManage) throw new SalesError('Forbidden', 403);
    const { id, receiptId } = await params;
    return successResponse(await voidInvoiceReceipt({
      companyId: session.companyId,
      id,
      receiptId,
      userId: session.userId,
    }));
  } catch (error) {
    return salesErrorResponse(error);
  }
}
