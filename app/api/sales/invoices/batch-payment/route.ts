import type { BatchShares } from '@/lib/accounting/batchPayment';
import { readPaymentMethod } from '@/lib/accounting/paymentMethod';
import { successResponse } from '@/lib/utils/apiResponse';
import { requireSalesSession, salesErrorResponse } from '@/lib/sales/http';
import { receiveInvoiceBatch } from '@/lib/sales/invoiceService';
import { SalesError } from '@/lib/sales/service';

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** The amount and the open balance seen, per invoice id. Anything else in the body is refused, never read as "in full". */
function readShares(value: unknown): BatchShares | null {
  if (value == null) return null;
  if (typeof value !== 'object') throw new SalesError('Enter the amounts again.');
  const shares: BatchShares = {};
  for (const [id, raw] of Object.entries(value)) {
    const share = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
    if (typeof share.amount !== 'string' || typeof share.open !== 'string') throw new SalesError('Enter the amounts again.');
    shares[id] = { amount: share.amount, open: share.open };
  }
  return shares;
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
    const method = readPaymentMethod(record.method);
    await receiveInvoiceBatch({
      companyId: session.companyId,
      userId: session.userId,
      invoiceIds,
      shares: readShares(record.shares),
      batchKey: text(record.batchKey),
      date: text(record.date),
      paymentAccountId: text(record.paymentAccountId),
      method,
      chequeNumber: method === 'CHEQUE' ? text(record.chequeNumber) : null,
      chequeDate: method === 'CHEQUE' ? text(record.chequeDate) : null,
    });
    return successResponse({ ok: true });
  } catch (error) {
    return salesErrorResponse(error);
  }
}
