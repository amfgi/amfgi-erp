import { successResponse } from '@/lib/utils/apiResponse';
import { requireSalesSession, salesErrorResponse } from '@/lib/sales/http';
import { searchSectionData } from '@/lib/sales/sectionData';
import { SalesError } from '@/lib/sales/service';

export const dynamic = 'force-dynamic';

/**
 * Data kept from custom sections with Store data on. Query: customerId, savedId, label + value
 * (e.g. label=building&value=tower), q (any text), limit.
 */
export async function GET(req: Request) {
  try {
    const session = await requireSalesSession();
    if (!session.access.purchaseOrdersView) throw new SalesError('Forbidden', 403);
    const params = new URL(req.url).searchParams;
    const read = (key: string) => params.get(key)?.trim() || undefined;
    return successResponse(await searchSectionData(session.companyId, {
      customerId: read('customerId'),
      savedId: read('savedId'),
      label: read('label'),
      value: read('value'),
      q: read('q'),
      limit: Number(params.get('limit')) || undefined,
    }));
  } catch (error) {
    return salesErrorResponse(error);
  }
}
