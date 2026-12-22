import { successResponse } from '@/lib/utils/apiResponse';
import { requireSalesSession, salesErrorResponse } from '@/lib/sales/http';
import { correctPostedInvoice } from '@/lib/sales/invoiceService';
import { readProformaExtras, readProformaLine } from '@/lib/sales/proformaBody';
import { SalesError } from '@/lib/sales/service';

function readProformaBody(body: unknown) {
  const record = body && typeof body === 'object' ? body as Record<string, unknown> : null;
  const lines = Array.isArray(record?.lines) ? record.lines : null;
  if (!record || !lines) throw new SalesError('Add at least one line.');
  return {
    customerId: typeof record.customerId === 'string' ? record.customerId.trim() : '',
    invoiceDate: typeof record.invoiceDate === 'string' ? record.invoiceDate.trim() : '',
    notes: typeof record.notes === 'string' ? record.notes : '',
    includeVat: record.includeVat === true,
    lines: lines.map(readProformaLine),
    ...readProformaExtras(record),
  };
}

/** Corrects a posted invoice with no payments: reverses its posting and posts the corrected sheet. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSalesSession();
    if (!session.access.purchaseOrdersManage) throw new SalesError('Forbidden', 403);
    const { id } = await params;
    const body = await req.json().catch(() => null);
    return successResponse(await correctPostedInvoice({
      companyId: session.companyId,
      userId: session.userId,
      id,
      ...readProformaBody(body),
    }));
  } catch (error) {
    return salesErrorResponse(error);
  }
}
