import { auth } from '@/auth';
import { costsFor } from '@/lib/permissions/materialCost';
import { prisma } from '@/lib/db/prisma';
import {
  addRunningStock,
  buildMaterialTransactionReportQuery,
  buildMaterialTransactionReportRows,
  buildOpeningStockReportRows,
  buildPurchaseValueLookup,
  isOpeningStockBatch,
  loadOpeningStockBatches,
  loadPurchaseReceiptLookup,
  mergeMaterialTransactionReportRows,
  materialTransactionReportSelect,
} from '@/lib/materials/materialTransactionReport';
import { errorResponse, successResponse } from '@/lib/utils/apiResponse';
import { decimalToNumberOrZero } from '@/lib/utils/decimal';

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);
  if (!session.user.isSuperAdmin && !session.user.permissions.includes('material.view')) {
    return errorResponse('Forbidden', 403);
  }
  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);

  const { id } = await params;
  const companyId = session.user.activeCompanyId;
  const { searchParams } = new URL(req.url);
  const from = searchParams.get('from');
  const to = searchParams.get('to');

  try {
    const material = await prisma.material.findFirst({
      where: { id, companyId },
      select: { id: true, name: true, unit: true, externalItemName: true, currentStock: true },
    });
    if (!material) return errorResponse('Material not found', 404);

    const { dateRangeLabel } = buildMaterialTransactionReportQuery(from, to);

    // Every entry is read, also with dates chosen, since the stock after each one depends on the rest.
    const transactions = await prisma.transaction.findMany({
      where: {
        companyId,
        materialId: id,
      },
      select: materialTransactionReportSelect,
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
    });

    const [purchaseReceiptByNumber, openingStockBatches, receivedBatches] = await Promise.all([
      loadPurchaseReceiptLookup(prisma, companyId, transactions),
      loadOpeningStockBatches(prisma, companyId, id),
      prisma.stockBatch.findMany({
        where: { companyId, materialId: id, receiptNumber: { not: null } },
        select: { receiptNumber: true, quantityReceived: true, totalCost: true },
      }),
    ]);
    const options = {
      purchaseReceiptByNumber,
      purchaseValueByReceipt: buildPurchaseValueLookup(receivedBatches),
      openingBatchIds: new Set(openingStockBatches.filter(isOpeningStockBatch).map((batch) => batch.id)),
    };
    const allRows = mergeMaterialTransactionReportRows(
      buildMaterialTransactionReportRows(transactions, options),
      buildOpeningStockReportRows(openingStockBatches, material),
    );
    const { stockAfter, difference } = addRunningStock(allRows, decimalToNumberOrZero(material.currentStock));
    const rows = allRows.filter((row) => (!from?.trim() || row.sortDate >= from.trim()) && (!to?.trim() || row.sortDate <= to.trim()));

    return successResponse(costsFor(session.user, {
      material: {
        id: material.id,
        name: material.name,
        unit: material.unit,
        externalItemName: material.externalItemName,
      },
      dateRangeLabel,
      from: from?.trim() || null,
      to: to?.trim() || null,
      stockDifference: difference,
      rows: rows.map((row) => ({ ...row, stockAfter: stockAfter.get(row.id) ?? null })),
    }, ['value']));
  } catch (error) {
    console.error('[material-transaction-report]', error);
    return errorResponse(error instanceof Error ? error.message : 'Failed to build material report', 500);
  }
}
