import { auth } from '@/auth';
import { costsFor } from '@/lib/permissions/materialCost';
import { prisma } from '@/lib/db/prisma';
import { parseListLimit, parseListOffset } from '@/lib/pagination/serverList';
import { transferIdFromMeta, warehouseTransferRefs } from '@/lib/stock/warehouseTransferDocument';
import { parseWarehouseTransferNumber } from '@/lib/stock/warehouseTransferConstants';
import { errorResponse, successResponse } from '@/lib/utils/apiResponse';
import { decimalToNumberOrZero, roundStockQty } from '@/lib/utils/decimal';
import { parseReceiptCancellationMetadata } from '@/lib/utils/receiptCancellation';
import type { Prisma } from '@prisma/client';

const stockBatchListInclude = {
  material: {
    select: {
      id: true,
      name: true,
      unit: true,
      stockType: true,
    },
  },
  warehouse: {
    select: {
      id: true,
      name: true,
    },
  },
  supplierRef: {
    select: {
      id: true,
      name: true,
    },
  },
  transactionLinks: {
    include: {
      transaction: {
        select: {
          id: true,
          type: true,
          quantity: true,
          date: true,
          jobId: true,
        },
      },
    },
    orderBy: {
      transaction: {
        date: 'desc' as const,
      },
    },
  },
} satisfies Prisma.StockBatchInclude;

type StockBatchRow = Prisma.StockBatchGetPayload<{ include: typeof stockBatchListInclude }>;

type TransferRefs = Awaited<ReturnType<typeof warehouseTransferRefs>>;

function serializeStockBatchRow(row: StockBatchRow, transfers: TransferRefs) {
  const quantityReceived = decimalToNumberOrZero(row.quantityReceived);
  const quantityAvailable = decimalToNumberOrZero(row.quantityAvailable);
  const linkedQuantity = (matches: (transaction: StockBatchRow['transactionLinks'][number]['transaction']) => boolean) =>
    row.transactionLinks.reduce(
      (sum, link) => (matches(link.transaction) ? sum + decimalToNumberOrZero(link.quantityFromBatch) : sum),
      0
    );
  const isCancelled = parseReceiptCancellationMetadata(row.notes).isCancelled;
  const quantityMoved = linkedQuantity((transaction) => transaction.type === 'TRANSFER_OUT');
  const quantityReversed = linkedQuantity((transaction) => transaction.type === 'REVERSAL');
  const quantityCancelled = isCancelled ? quantityReversed : 0;
  const quantityAdjusted =
    linkedQuantity(
      (transaction) => transaction.type === 'ADJUSTMENT' && decimalToNumberOrZero(transaction.quantity) < 0
    ) + (isCancelled ? 0 : quantityReversed);
  const quantityConsumed = roundStockQty(
    quantityReceived - quantityAvailable - quantityMoved - quantityCancelled - quantityAdjusted
  );
  const latestUsage = row.transactionLinks[0]?.transaction;
  const issueLinkCount = row.transactionLinks.filter((link) => link.transaction.type === 'STOCK_OUT').length;

  return {
    id: row.id,
    batchNumber: row.batchNumber,
    receiptNumber: row.receiptNumber,
    warehouseTransfer: transfers.get(transferIdFromMeta(row.meta) ?? '') ?? null,
    materialId: row.materialId,
    materialName: row.material?.name ?? 'Unknown',
    materialUnit: row.material?.unit ?? '-',
    warehouseId: row.warehouse?.id ?? null,
    warehouse: row.warehouse?.name ?? null,
    stockType: row.material?.stockType ?? null,
    supplierId: row.supplierRef?.id ?? null,
    supplierName: row.supplierRef?.name ?? row.supplier ?? null,
    quantityReceived,
    quantityAvailable,
    quantityConsumed,
    quantityMoved,
    quantityCancelled,
    quantityAdjusted,
    unitCost: decimalToNumberOrZero(row.unitCost),
    totalCost: decimalToNumberOrZero(row.totalCost),
    receivedDate: row.receivedDate,
    expiryDate: row.expiryDate,
    notes: row.notes,
    issueLinkCount,
    latestUsageDate: latestUsage?.date ?? null,
  };
}

async function serializeStockBatchRows(companyId: string, rows: StockBatchRow[]) {
  const ids = rows.map((row) => transferIdFromMeta(row.meta)).filter((id): id is string => id !== null);
  const transfers = await warehouseTransferRefs(prisma, companyId, ids);
  return rows.map((row) => serializeStockBatchRow(row, transfers));
}

/** The transfer behind a search such as "WT-0012". */
async function searchedTransferId(companyId: string, search: string) {
  const number = /^wt/i.test(search) ? parseWarehouseTransferNumber(search) : null;
  if (number == null) return null;
  const transfer = await prisma.warehouseTransfer.findFirst({
    where: { companyId, number, deletedAt: null },
    select: { id: true },
  });
  return transfer?.id ?? null;
}

function buildStockBatchWhere(
  companyId: string,
  search: string,
  transferId: string | null,
): Prisma.StockBatchWhereInput {
  const where: Prisma.StockBatchWhereInput = { companyId };
  if (!search) return where;

  return {
    ...where,
    OR: [
      { batchNumber: { contains: search, mode: 'insensitive' } },
      { receiptNumber: { contains: search, mode: 'insensitive' } },
      { supplier: { contains: search, mode: 'insensitive' } },
      { material: { name: { contains: search, mode: 'insensitive' } } },
      { supplierRef: { name: { contains: search, mode: 'insensitive' } } },
      ...(transferId ? [{ meta: { path: ['transferGroupId'], equals: transferId } }] : []),
    ],
  };
}

export async function GET(req: Request) {
  const session = await auth();
  if (!session?.user) return errorResponse('Unauthorized', 401);

  const canView =
    session.user.isSuperAdmin ||
    session.user.permissions.includes('material.view') ||
    session.user.permissions.includes('transaction.stock_in') ||
    session.user.permissions.includes('transaction.stock_out');

  if (!canView) return errorResponse('Forbidden', 403);
  if (!session.user.activeCompanyId) return errorResponse('No active company selected', 400);

  const companyId = session.user.activeCompanyId;
  const { searchParams } = new URL(req.url);
  const limitParam = searchParams.get('limit');
  const search = searchParams.get('search')?.trim() ?? '';

  try {
    const where = buildStockBatchWhere(companyId, search, await searchedTransferId(companyId, search));
    if (limitParam !== null) {
      const limit = parseListLimit(limitParam);
      const offset = parseListOffset(searchParams.get('offset'));

      const [total, rows] = await Promise.all([
        prisma.stockBatch.count({ where }),
        prisma.stockBatch.findMany({
          where,
          include: stockBatchListInclude,
          orderBy: [{ receivedDate: 'desc' }, { createdAt: 'desc' }],
          skip: offset,
          take: limit,
        }),
      ]);

      return successResponse(costsFor(session.user, {
        items: await serializeStockBatchRows(companyId, rows),
        total,
      }));
    }

    const rows = await prisma.stockBatch.findMany({
      where,
      include: stockBatchListInclude,
      orderBy: [{ receivedDate: 'desc' }, { createdAt: 'desc' }],
    });

    return successResponse(costsFor(session.user, await serializeStockBatchRows(companyId, rows)));
  } catch (error: unknown) {
    return errorResponse(error instanceof Error ? error.message : 'Failed to load stock batches', 500);
  }
}
