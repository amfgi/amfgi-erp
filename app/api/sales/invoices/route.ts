import { successResponse } from '@/lib/utils/apiResponse';
import { requireSalesSession, salesErrorResponse } from '@/lib/sales/http';
import { createProforma, listInvoices } from '@/lib/sales/invoiceService';
import { readProformaExtras, readProformaLine } from '@/lib/sales/proformaBody';
import type { InvoiceListScope } from '@/lib/sales/invoicePosting';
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

function readScope(req: Request): InvoiceListScope {
  const scope = new URL(req.url).searchParams.get('scope');
  if (scope === 'proforma' || scope === 'invoice') return scope;
  throw new SalesError('Choose proformas or invoices.');
}

export async function GET(req: Request) {
  try {
    const session = await requireSalesSession();
    if (!session.access.purchaseOrdersView) throw new SalesError('Forbidden', 403);
    return successResponse(await listInvoices(session.companyId, readScope(req)));
  } catch (error) {
    return salesErrorResponse(error);
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireSalesSession();
    if (!session.access.purchaseOrdersManage) throw new SalesError('Forbidden', 403);
    const body = await req.json().catch(() => null);
    const proforma = readProformaBody(body);
    return successResponse(
      await createProforma({
        companyId: session.companyId,
        userId: session.userId,
        ...proforma,
        kind: body && typeof body === 'object' && (body as Record<string, unknown>).kind === 'invoice' ? 'INVOICE' : 'PROFORMA',
      }),
      201,
    );
  } catch (error) {
    return salesErrorResponse(error);
  }
}
