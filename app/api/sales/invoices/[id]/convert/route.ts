import { successResponse } from '@/lib/utils/apiResponse';
import { requireSalesSession, salesErrorResponse } from '@/lib/sales/http';
import { convertProforma } from '@/lib/sales/invoiceService';
import { SalesError } from '@/lib/sales/service';

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSalesSession();
    if (!session.access.purchaseOrdersManage) throw new SalesError('Forbidden', 403);
    const { id } = await params;
    const body = await req.json().catch(() => null);
    const record = body && typeof body === 'object' ? body as Record<string, unknown> : {};
    const timing = record.timing === 'now' ? 'now' : record.timing === 'later' ? 'later' : null;
    if (!timing) throw new SalesError('Choose Pay later or Paid now.');
    const date = typeof record.date === 'string' ? record.date.trim() : '';
    const receivableAccountId = typeof record.receivableAccountId === 'string' ? record.receivableAccountId.trim() : '';
    const paymentAccountId = typeof record.paymentAccountId === 'string' ? record.paymentAccountId.trim() : '';
    const method = timing === 'now' && record.method === 'CHEQUE' ? 'CHEQUE' : 'CASH';
    return successResponse(await convertProforma({
      companyId: session.companyId,
      id,
      userId: session.userId,
      timing,
      date,
      receivableAccountId,
      paymentAccountId: timing === 'now' && method === 'CASH' ? paymentAccountId : null,
      method: timing === 'now' ? method : 'CASH',
      bankAccountId: method === 'CHEQUE' && typeof record.bankAccountId === 'string' ? record.bankAccountId : null,
      chequeNumber: method === 'CHEQUE' && typeof record.chequeNumber === 'string' ? record.chequeNumber : null,
      chequeDate: method === 'CHEQUE' && typeof record.chequeDate === 'string' ? record.chequeDate : null,
      amount: !Object.prototype.hasOwnProperty.call(record, 'amount')
        ? null
        : typeof record.amount === 'string'
          ? record.amount
          : '',
    }));
  } catch (error) {
    return salesErrorResponse(error);
  }
}
