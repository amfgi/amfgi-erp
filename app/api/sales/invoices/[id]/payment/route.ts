import { successResponse } from '@/lib/utils/apiResponse';
import { requireSalesSession, salesErrorResponse } from '@/lib/sales/http';
import { receiveInvoicePayment } from '@/lib/sales/invoiceService';
import { SalesError } from '@/lib/sales/service';

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSalesSession();
    if (!session.access.purchaseOrdersManage) throw new SalesError('Forbidden', 403);
    const { id } = await params;
    const body = await req.json().catch(() => null);
    const record = body && typeof body === 'object' ? body as Record<string, unknown> : {};
    const date = typeof record.date === 'string' ? record.date.trim() : '';
    const paymentAccountId = typeof record.paymentAccountId === 'string' ? record.paymentAccountId.trim() : '';
    const method = record.method === 'CHEQUE' ? 'CHEQUE' : 'CASH';
    const amount = !Object.prototype.hasOwnProperty.call(record, 'amount')
      ? null
      : typeof record.amount === 'string'
        ? record.amount
        : '';
    return successResponse(await receiveInvoicePayment({
      companyId: session.companyId,
      id,
      userId: session.userId,
      date,
      paymentAccountId,
      method,
      amount,
      bankAccountId: method === 'CHEQUE' && typeof record.bankAccountId === 'string' ? record.bankAccountId : null,
      chequeNumber: method === 'CHEQUE' && typeof record.chequeNumber === 'string' ? record.chequeNumber : null,
      chequeDate: method === 'CHEQUE' && typeof record.chequeDate === 'string' ? record.chequeDate : null,
    }));
  } catch (error) {
    return salesErrorResponse(error);
  }
}
