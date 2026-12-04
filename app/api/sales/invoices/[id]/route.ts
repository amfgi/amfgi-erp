import { successResponse } from '@/lib/utils/apiResponse';
import { requireSalesSession, salesErrorResponse } from '@/lib/sales/http';
import { deleteProforma, getInvoice, updateProforma, type ProformaLineInput } from '@/lib/sales/invoiceService';
import { SalesError } from '@/lib/sales/service';

type RouteContext = { params: Promise<{ id: string }> };

function readProformaBody(body: unknown) {
  const record = body && typeof body === 'object' ? body as Record<string, unknown> : null;
  const lines = Array.isArray(record?.lines) ? record.lines : null;
  if (!record || !lines) throw new SalesError('Add at least one line.');
  return {
    customerId: typeof record.customerId === 'string' ? record.customerId.trim() : '',
    invoiceDate: typeof record.invoiceDate === 'string' ? record.invoiceDate.trim() : '',
    notes: typeof record.notes === 'string' ? record.notes : '',
    includeVat: record.includeVat === true,
    lines: lines.map((line): ProformaLineInput => {
      const row = line && typeof line === 'object' ? line as Record<string, unknown> : {};
      return {
        item: typeof row.item === 'string' ? row.item : '',
        description: typeof row.description === 'string' ? row.description : null,
        quantity: Number(row.quantity),
        unitPrice: Number(row.unitPrice),
      };
    }),
  };
}

export async function GET(_req: Request, { params }: RouteContext) {
  try {
    const session = await requireSalesSession();
    if (!session.access.purchaseOrdersView) throw new SalesError('Forbidden', 403);
    const { id } = await params;
    return successResponse(await getInvoice(session.companyId, id));
  } catch (error) {
    return salesErrorResponse(error);
  }
}

export async function PATCH(req: Request, { params }: RouteContext) {
  try {
    const session = await requireSalesSession();
    if (!session.access.purchaseOrdersManage) throw new SalesError('Forbidden', 403);
    const { id } = await params;
    const body = await req.json().catch(() => null);
    const proforma = readProformaBody(body);
    return successResponse(await updateProforma({
      companyId: session.companyId,
      userId: session.userId,
      id,
      ...proforma,
    }));
  } catch (error) {
    return salesErrorResponse(error);
  }
}

export async function DELETE(_req: Request, { params }: RouteContext) {
  try {
    const session = await requireSalesSession();
    if (!session.access.purchaseOrdersManage) throw new SalesError('Forbidden', 403);
    const { id } = await params;
    await deleteProforma(session.companyId, id);
    return successResponse({ id });
  } catch (error) {
    return salesErrorResponse(error);
  }
}
