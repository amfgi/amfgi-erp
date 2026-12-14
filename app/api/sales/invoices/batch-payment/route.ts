import { successResponse } from '@/lib/utils/apiResponse';
import { requireSalesSession, salesErrorResponse } from '@/lib/sales/http';
import { receiveInvoiceBatch } from '@/lib/sales/invoiceService';
import { SalesError } from '@/lib/sales/service';

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export async function POST(req: Request) {
  try {
    const session = await requireSalesSession();
    if (!session.access.purchaseOrdersManage) throw new SalesError('Forbidden', 403);
    const body = await req.json().catch(() => null);
    const record = body && typeof body === 'object' ? body as Record<string, unknown> : {};
    const invoiceIds = Array.isArray(record.invoiceIds)
      ? record.invoiceIds.filter((id): id is string => typeof id === 'string')
      : [];
    const method = record.method === 'CHEQUE' ? 'CHEQUE' : 'CASH';
    await receiveInvoiceBatch({
      companyId: session.companyId,
      userId: session.userId,
      invoiceIds,
      batchKey: text(record.batchKey),
      date: text(record.date),
      paymentAccountId: text(record.paymentAccountId),
      method,
      bankAccountId: method === 'CHEQUE' ? text(record.bankAccountId) : null,
      chequeNumber: method === 'CHEQUE' ? text(record.chequeNumber) : null,
      chequeDate: method === 'CHEQUE' ? text(record.chequeDate) : null,
    });
    return successResponse({ ok: true });
  } catch (error) {
    return salesErrorResponse(error);
  }
}
