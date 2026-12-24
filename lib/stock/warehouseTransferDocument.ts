import type { Prisma, PrismaClient } from '@prisma/client';
import {
  reverseAndDeleteStockTransaction,
  sortTransactionsForDeletion,
} from '@/lib/stock/reverseAndDeleteTransaction';
import { lpoCompany } from '@/lib/stock/localPurchaseOrderService';
import { parseWarehouseTransferNumber, warehouseTransferNumber } from '@/lib/stock/warehouseTransferConstants';
import type { AuditActorUser } from '@/lib/utils/auditActor';
import { decimalToNumber, decimalToNumberOrZero } from '@/lib/utils/decimal';

type Tx = Prisma.TransactionClient;
type Db = PrismaClient | Tx;

const TOLERANCE = 0.0005;
/** Materials named in one list row before "+2 more". */
const LIST_MATERIALS = 3;

export class WarehouseTransferError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

const warehouseNames = {
  sourceWarehouse: { select: { name: true } },
  destinationWarehouse: { select: { name: true } },
} satisfies Prisma.WarehouseTransferInclude;

type TransferHeader = Prisma.WarehouseTransferGetPayload<{ include: typeof warehouseNames }>;

/** A renamed warehouse shows its present name; one that is gone keeps the name it had. */
function headerFields(transfer: TransferHeader) {
  return {
    id: transfer.id,
    transferNumber: warehouseTransferNumber(transfer.number),
    date: transfer.date,
    sourceWarehouseId: transfer.sourceWarehouseId,
    sourceWarehouseName: transfer.sourceWarehouse?.name ?? transfer.sourceWarehouseName,
    destinationWarehouseId: transfer.destinationWarehouseId,
    destinationWarehouseName: transfer.destinationWarehouse?.name ?? transfer.destinationWarehouseName,
    notes: transfer.notes,
    createdByName: transfer.createdByName,
    createdAt: transfer.createdAt,
  };
}

type QuantityRow = {
  quantity: Prisma.Decimal;
  meta: Prisma.JsonValue;
  material: { name: string; unit: string };
};

/** The quantity as it was typed. Transfers saved before that was kept show the base unit. */
function enteredQuantity(row: QuantityRow) {
  const meta = row.meta && typeof row.meta === 'object' && !Array.isArray(row.meta) ? row.meta : {};
  const displayQuantity = decimalToNumber(meta.displayQuantity);
  const displayUnit = typeof meta.displayUnit === 'string' ? meta.displayUnit.trim() : '';
  if (displayQuantity != null && displayUnit) return { quantity: displayQuantity, unit: displayUnit };
  return { quantity: decimalToNumberOrZero(row.quantity), unit: row.material.unit };
}

export interface WarehouseTransferFilters {
  search?: string;
  sourceWarehouseId?: string;
  destinationWarehouseId?: string;
  /** Calendar days, both included. */
  from?: string;
  to?: string;
}

export function warehouseTransferWhere(
  companyId: string,
  { search, sourceWarehouseId, destinationWarehouseId, from, to }: WarehouseTransferFilters,
): Prisma.WarehouseTransferWhereInput {
  const text = search?.trim() ?? '';
  const contains = { contains: text, mode: 'insensitive' as const };
  const number = parseWarehouseTransferNumber(text);
  return {
    companyId,
    deletedAt: null,
    ...(sourceWarehouseId ? { sourceWarehouseId } : {}),
    ...(destinationWarehouseId ? { destinationWarehouseId } : {}),
    ...(from || to
      ? {
          date: {
            ...(from ? { gte: new Date(`${from}T00:00:00.000Z`) } : {}),
            ...(to ? { lte: new Date(`${to}T23:59:59.999Z`) } : {}),
          },
        }
      : {}),
    ...(text
      ? {
          OR: [
            ...(number == null ? [] : [{ number }]),
            { notes: contains },
            { sourceWarehouse: { name: contains } },
            { destinationWarehouse: { name: contains } },
            { sourceWarehouseId: null, sourceWarehouseName: contains },
            { destinationWarehouseId: null, destinationWarehouseName: contains },
            { transactions: { some: { material: { name: contains } } } },
          ],
        }
      : {}),
  };
}

export async function listWarehouseTransfers(
  db: Db,
  companyId: string,
  filters: WarehouseTransferFilters,
  page?: { limit: number; offset: number },
) {
  const where = warehouseTransferWhere(companyId, filters);
  const [total, transfers] = await Promise.all([
    db.warehouseTransfer.count({ where }),
    db.warehouseTransfer.findMany({
      where,
      include: {
        ...warehouseNames,
        transactions: {
          where: { type: 'TRANSFER_OUT' },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select: { quantity: true, meta: true, material: { select: { name: true, unit: true } } },
        },
      },
      orderBy: [{ date: 'desc' }, { number: 'desc' }],
      ...(page ? { skip: page.offset, take: page.limit } : {}),
    }),
  ]);

  return {
    total,
    items: transfers.map((transfer) => ({
      ...headerFields(transfer),
      itemsCount: transfer.transactions.length,
      materials: transfer.transactions.slice(0, LIST_MATERIALS).map((row) => ({
        name: row.material.name,
        ...enteredQuantity(row),
      })),
    })),
  };
}

export async function getWarehouseTransfer(db: Db, companyId: string, id: string) {
  const transfer = await db.warehouseTransfer.findFirst({
    where: { id, companyId, deletedAt: null },
    include: {
      ...warehouseNames,
      company: {
        select: {
          id: true,
          name: true,
          address: true,
          phone: true,
          email: true,
          letterheadUrl: true,
          operationalSettings: true,
        },
      },
      transactions: {
        where: { type: 'TRANSFER_OUT' },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          materialId: true,
          quantity: true,
          meta: true,
          material: { select: { name: true, unit: true } },
        },
      },
    },
  });
  if (!transfer) throw new WarehouseTransferError('Warehouse transfer not found', 404);

  return {
    ...headerFields(transfer),
    company: lpoCompany(transfer.company),
    lines: transfer.transactions.map((row) => ({
      id: row.id,
      materialId: row.materialId,
      materialName: row.material.name,
      ...enteredQuantity(row),
      baseQuantity: decimalToNumberOrZero(row.quantity),
      baseUnit: row.material.unit,
    })),
  };
}

function formatQuantity(value: number) {
  return value.toLocaleString('en-US', { maximumFractionDigits: 3 });
}

/**
 * Puts the whole transfer back: every material leaves the destination and returns to the source layers it came from.
 * Refused when some of it has already been used at the destination.
 */
export async function deleteWarehouseTransfer(
  tx: Tx,
  { companyId, id, sessionUser }: { companyId: string; id: string; sessionUser: AuditActorUser },
) {
  await tx.$queryRaw`SELECT "id" FROM "WarehouseTransfer" WHERE "id" = ${id} AND "companyId" = ${companyId} FOR UPDATE`;
  const transfer = await tx.warehouseTransfer.findFirst({
    where: { id, companyId, deletedAt: null },
    include: {
      ...warehouseNames,
      transactions: { include: { material: true, batchesUsed: true } },
    },
  });
  if (!transfer) throw new WarehouseTransferError('Warehouse transfer not found', 404);

  const { destinationWarehouseName } = headerFields(transfer);
  const inbound = transfer.transactions.filter((row) => row.type === 'TRANSFER_IN');
  const batchIds = inbound.flatMap((row) => row.batchesUsed.map((link) => link.batchId)).sort();
  if (batchIds.length > 0) {
    await tx.$queryRaw`SELECT "id" FROM "StockBatch" WHERE "id" = ANY(${batchIds}) ORDER BY "id" FOR UPDATE`;
  }
  const batches = await tx.stockBatch.findMany({ where: { id: { in: batchIds } } });
  const availableByBatch = new Map(
    batches.map((batch) => [batch.id, decimalToNumberOrZero(batch.quantityAvailable)]),
  );

  for (const row of inbound) {
    const quantity = decimalToNumberOrZero(row.quantity);
    const used = row.batchesUsed.reduce(
      (sum, link) =>
        sum + Math.max(0, decimalToNumberOrZero(link.quantityFromBatch) - (availableByBatch.get(link.batchId) ?? 0)),
      0,
    );
    if (used > TOLERANCE) {
      throw new WarehouseTransferError(
        `This transfer cannot be deleted. ${formatQuantity(used)} ${row.material.unit} of ${row.material.name} has already been used at ${destinationWarehouseName}. Make a new transfer to send the rest back.`,
        409,
      );
    }
    if (row.material.allowNegativeConsumption || !row.warehouseId) continue;
    const stock = await tx.materialWarehouseStock.findUnique({
      where: {
        companyId_materialId_warehouseId: { companyId, materialId: row.materialId, warehouseId: row.warehouseId },
      },
    });
    const available = decimalToNumberOrZero(stock?.currentStock);
    if (available < quantity - TOLERANCE) {
      throw new WarehouseTransferError(
        `This transfer cannot be deleted. ${destinationWarehouseName} has only ${formatQuantity(available)} ${row.material.unit} of ${row.material.name} left.`,
        409,
      );
    }
  }

  for (const row of sortTransactionsForDeletion(transfer.transactions)) {
    await reverseAndDeleteStockTransaction(tx, {
      companyId,
      transactionId: row.id,
      sessionUser,
      deleteLinkedReturns: false,
    });
  }

  // The number stays taken, so a printed copy can never match another transfer.
  await tx.warehouseTransfer.update({
    where: { id },
    data: {
      deletedAt: new Date(),
      deletedById: sessionUser.id ?? null,
      deletedByName: sessionUser.name || sessionUser.email || null,
    },
  });

  return { transferNumber: warehouseTransferNumber(transfer.number) };
}

/** Transfers behind goods receipt entries, by the transfer id kept on the batch. */
export async function warehouseTransferRefs(db: Db, companyId: string, ids: string[]) {
  if (ids.length === 0) return new Map<string, { id: string; transferNumber: string }>();
  const rows = await db.warehouseTransfer.findMany({
    where: { companyId, id: { in: [...new Set(ids)] }, deletedAt: null },
    select: { id: true, number: true },
  });
  return new Map(rows.map((row) => [row.id, { id: row.id, transferNumber: warehouseTransferNumber(row.number) }]));
}

export function transferIdFromMeta(meta: unknown): string | null {
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return null;
  const id = (meta as { transferGroupId?: unknown }).transferGroupId;
  return typeof id === 'string' && id ? id : null;
}
