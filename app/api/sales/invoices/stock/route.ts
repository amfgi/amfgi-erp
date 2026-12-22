import { prisma } from '@/lib/db/prisma';
import { successResponse } from '@/lib/utils/apiResponse';
import { requireSalesSession, salesErrorResponse } from '@/lib/sales/http';
import { invoiceMaterialStock } from '@/lib/sales/invoiceStock';
import { SalesError } from '@/lib/sales/service';

/** Stock on hand, and what already went out for the chosen jobs, for the materials on an invoice. */
export async function GET(req: Request) {
  try {
    const session = await requireSalesSession();
    if (!session.access.purchaseOrdersView) throw new SalesError('Forbidden', 403);
    const params = new URL(req.url).searchParams;
    const ids = (key: string) => [...new Set(params.getAll(key).map((id) => id.trim()).filter(Boolean))].slice(0, 500);
    const materialIds = ids('materialId');
    if (materialIds.length === 0) return successResponse([]);
    return successResponse(await invoiceMaterialStock(prisma, {
      companyId: session.companyId,
      materialIds,
      jobIds: ids('jobId'),
      excludeInvoiceId: params.get('exclude')?.trim() || undefined,
    }));
  } catch (error) {
    return salesErrorResponse(error);
  }
}
