import type { Prisma, PrismaClient } from '@prisma/client';

import { createDispatchExpensePoster } from '@/lib/accounting/dispatchExpense';
import { lineTakesStock } from '@/lib/sales/invoiceStockRules';
import { SalesError } from '@/lib/sales/service';
import { reverseAndDeleteStockTransaction } from '@/lib/stock/reverseAndDeleteTransaction';
import { buildTransactionActorFields, type AuditActorUser } from '@/lib/utils/auditActor';
import { decimalToNumberOrZero, roundStockQty, toStockQtyDecimal } from '@/lib/utils/decimal';
import { calculateFIFOConsumption, FIFO_BATCH_ORDER } from '@/lib/utils/fifoConsumption';
import { computeFactorToBase } from '@/lib/utils/materialUom';
import { consumeTransactionBatchQuantities, createTransactionBatchRecords } from '@/lib/utils/transactionBatchLinks';
import { applyMaterialWarehouseDelta, resolveEffectiveWarehouse } from '@/lib/warehouses/stockWarehouses';
import { movementCost, movementLinks } from '@/lib/materials/nonStock';

type Tx = Prisma.TransactionClient;
type Db = PrismaClient | Tx;

/** Transaction.referenceType on stock an invoice took. referenceId is the invoice. */
export const INVOICE_STOCK_REFERENCE = 'sales_invoice';

export const INVOICE_STOCK_LOCKED = 'This stock was taken by an invoice. Correct or void the invoice to change it.';

/** Leaves stock taken by invoices out of the dispatch screens. */
export const notInvoiceStock = {
  OR: [{ referenceType: null }, { referenceType: { not: INVOICE_STOCK_REFERENCE } }],
} satisfies Prisma.TransactionWhereInput;

/** Stops the stock screens from editing, returning or deleting what an invoice took. */
export async function assertNotInvoiceStock(db: Db, companyId: string, transactionIds: string[]) {
  if (transactionIds.length === 0) return;
  const taken = await db.transaction.count({
    where: { companyId, id: { in: transactionIds }, referenceType: INVOICE_STOCK_REFERENCE },
  });
  if (taken > 0) throw new Error(INVOICE_STOCK_LOCKED);
}

/** Settles each line's material and whether it takes stock. A material of another company is dropped. */
export async function resolveLineStock<T extends { materialId: string | null; takeStock: boolean | null; percent: number }>(
  db: Db,
  companyId: string,
  lines: T[],
  hasJob: boolean,
): Promise<Array<Omit<T, 'takeStock'> & { takeStock: boolean }>> {
  const ids = [...new Set(lines.flatMap((line) => (line.materialId ? [line.materialId] : [])))];
  const known = ids.length
    ? new Set((await db.material.findMany({ where: { companyId, id: { in: ids } }, select: { id: true } })).map((row) => row.id))
    : new Set<string>();
  return lines.map((line) => {
    const materialId = line.materialId && known.has(line.materialId) ? line.materialId : null;
    return { ...line, materialId, takeStock: lineTakesStock({ materialId, takeStock: line.takeStock, hasJob, percent: line.percent }) };
  });
}

/** The income account of each line's material. Null where the default sales account is used. */
export async function lineIncomeAccounts(db: Db, companyId: string, materialIds: Array<string | null>) {
  const ids = [...new Set(materialIds.filter((id): id is string => Boolean(id)))];
  const rows = ids.length
    ? await db.material.findMany({ where: { companyId, id: { in: ids } }, select: { id: true, incomeAccountId: true } })
    : [];
  return new Map(rows.map((row) => [row.id, row.incomeAccountId]));
}

const materialSelect = {
  id: true,
  name: true,
  unit: true,
  stockType: true,
  unitCost: true,
  materialUoms: { select: { id: true, parentUomId: true, factorToParent: true, unit: { select: { name: true } } } },
} satisfies Prisma.MaterialSelect;

type StockMaterial = Prisma.MaterialGetPayload<{ select: typeof materialSelect }>;

/** The line's quantity in the unit the material is stocked in. No unit on the line means the stock unit. */
export function quantityInStockUnit(material: Pick<StockMaterial, 'name' | 'unit' | 'materialUoms'>, quantity: number, unit: string | null): number {
  const typed = unit?.trim().toLowerCase() ?? '';
  if (!typed) return roundStockQty(quantity);
  const uom = material.materialUoms.find((row) => row.unit.name.trim().toLowerCase() === typed);
  if (uom) return roundStockQty(quantity * computeFactorToBase(uom.id, new Map(material.materialUoms.map((row) => [row.id, row]))));
  if (typed === material.unit.trim().toLowerCase()) return roundStockQty(quantity);
  throw new SalesError(`${material.name} is stocked in ${material.unit}, not ${unit?.trim()}. Change the unit on the line, or untick its stock.`);
}

async function stockActor(tx: Tx, userId: string): Promise<AuditActorUser> {
  const user = await tx.user.findUnique({ where: { id: userId }, select: { id: true, name: true, email: true } });
  return user ?? { id: null, name: userId };
}

/**
 * Takes the ticked lines out of stock (first in, first out) and posts their cost: debit the material's expense
 * account, credit its inventory account. A Non-Stock material goes out at a cost of zero. Unlike a dispatch it never
 * goes below zero.
 */
export async function takeInvoiceStock(
  tx: Tx,
  input: { companyId: string; userId: string; invoiceId: string; invoiceNumber: string; date: Date; jobId: string | null },
) {
  const lines = await tx.salesInvoiceLine.findMany({
    where: { companyId: input.companyId, invoiceId: input.invoiceId, takeStock: true, materialId: { not: null } },
    orderBy: { sortOrder: 'asc' },
    select: { quantity: true, unit: true, material: { select: materialSelect } },
  });
  if (lines.length === 0) return;
  const actorFields = buildTransactionActorFields(await stockActor(tx, input.userId));
  const memo = `Invoice ${input.invoiceNumber}`;
  const expense = createDispatchExpensePoster(tx, { companyId: input.companyId, userId: input.userId, entryDate: input.date });

  for (const line of lines) {
    const material = line.material;
    if (!material) continue;
    const quantity = quantityInStockUnit(material, decimalToNumberOrZero(line.quantity), line.unit);
    if (quantity <= 0) continue;
    const warehouse = await resolveEffectiveWarehouse(tx, { companyId: input.companyId, materialId: material.id }).catch(() => {
      throw new SalesError(`${material.name} has no warehouse. Set one on the material, or untick its stock.`);
    });
    const place = { companyId: input.companyId, materialId: material.id, warehouseId: warehouse.warehouseId };
    const onHand = decimalToNumberOrZero(
      (await tx.materialWarehouseStock.findUnique({
        where: { companyId_materialId_warehouseId: place },
        select: { currentStock: true },
      }))?.currentStock,
    );
    let batches = await tx.stockBatch.findMany({ where: { ...place, quantityAvailable: { gt: 0 } }, orderBy: FIFO_BATCH_ORDER });
    // Stock from before batches were kept gets one batch at the material's price, as a dispatch does.
    if (batches.length === 0 && onHand > 0) {
      const unitCost = decimalToNumberOrZero(material.unitCost);
      batches = [await tx.stockBatch.create({
        data: {
          ...place,
          batchNumber: `OPENING-${material.id}-${Date.now()}`,
          quantityReceived: onHand,
          quantityAvailable: onHand,
          unitCost,
          totalCost: onHand * unitCost,
          receivedDate: new Date('2020-01-01'),
          supplier: 'Opening Balance',
          notes: 'Auto-created opening balance for pre-FIFO warehouse stock',
        },
      })];
    }
    const batched = roundStockQty(batches.reduce((sum, batch) => sum + decimalToNumberOrZero(batch.quantityAvailable), 0));
    const available = Math.max(0, Math.min(onHand, batched));
    if (available < quantity) {
      throw new SalesError(
        `Not enough ${material.name} in ${warehouse.warehouseName}: ${available} ${material.unit} there, ${quantity} on this invoice. Receive the stock first, or untick it.`,
      );
    }
    const fifo = calculateFIFOConsumption(
      batches.map((batch) => ({
        id: batch.id,
        batchNumber: batch.batchNumber,
        quantityAvailable: decimalToNumberOrZero(batch.quantityAvailable),
        unitCost: decimalToNumberOrZero(batch.unitCost),
        receivedDate: batch.receivedDate,
      })),
      quantity,
    );
    const links = fifo.batchesUsed.map((batch) => ({ ...batch, batchId: String(batch.batchId) }));
    const changed = `Stock of ${material.name} changed just now. Try again.`;
    await consumeTransactionBatchQuantities(tx, links, changed);
    const updated = await tx.material.updateMany({
      where: { id: material.id, companyId: input.companyId, currentStock: { gte: toStockQtyDecimal(quantity) } },
      data: { currentStock: { decrement: toStockQtyDecimal(quantity) } },
    });
    if (updated.count === 0) throw new SalesError(changed);
    await applyMaterialWarehouseDelta(tx, input.companyId, material.id, warehouse.warehouseId, -quantity);
    const totalCost = movementCost(material.stockType, fifo.totalCost);
    const stockOut = await tx.transaction.create({
      data: {
        companyId: input.companyId,
        type: 'STOCK_OUT',
        materialId: material.id,
        warehouseId: warehouse.warehouseId,
        quantity,
        jobId: input.jobId,
        totalCost,
        averageCost: totalCost / quantity,
        notes: memo,
        date: input.date,
        sourceModule: 'sales',
        referenceType: INVOICE_STOCK_REFERENCE,
        referenceId: input.invoiceId,
        ...actorFields,
      },
    });
    await createTransactionBatchRecords(tx, stockOut.id, movementLinks(material.stockType, links));
    await expense.postStockOut(stockOut.id, material.id, totalCost, memo);
  }
}

/** Puts back what the invoice took and reverses its cost, on entryDate or (left out) on the date it was taken. */
export async function returnInvoiceStock(tx: Tx, input: { companyId: string; userId: string; invoiceId: string; entryDate?: Date }) {
  const taken = await tx.transaction.findMany({
    where: { companyId: input.companyId, type: 'STOCK_OUT', referenceType: INVOICE_STOCK_REFERENCE, referenceId: input.invoiceId },
    orderBy: { createdAt: 'desc' },
    select: { id: true },
  });
  if (taken.length === 0) return;
  const sessionUser = await stockActor(tx, input.userId);
  for (const row of taken) {
    await reverseAndDeleteStockTransaction(tx, {
      companyId: input.companyId,
      transactionId: row.id,
      sessionUser,
      journalDate: input.entryDate,
    });
  }
}

export type InvoiceMaterialStock = {
  materialId: string;
  name: string;
  unit: string;
  /** In the warehouse the invoice would take it from. */
  onHand: number;
  /** Net quantity dispatched to the chosen jobs and their sub-jobs. */
  dispatched: number;
  /** Taken for those jobs by other invoices. */
  invoiced: number;
};

/** What the invoice's stock panel shows for each linked material. */
export async function invoiceMaterialStock(
  db: Db,
  input: { companyId: string; materialIds: string[]; jobIds: string[]; excludeInvoiceId?: string },
): Promise<InvoiceMaterialStock[]> {
  const [materials, movements] = await Promise.all([
    db.material.findMany({
      where: { companyId: input.companyId, id: { in: input.materialIds } },
      select: {
        id: true,
        name: true,
        unit: true,
        warehouseId: true,
        currentStock: true,
        materialWarehouseStocks: { select: { warehouseId: true, currentStock: true } },
      },
    }),
    input.jobIds.length === 0 ? [] : db.transaction.findMany({
      where: {
        companyId: input.companyId,
        materialId: { in: input.materialIds },
        type: { in: ['STOCK_OUT', 'RETURN'] },
        job: { OR: [{ id: { in: input.jobIds } }, { parentJobId: { in: input.jobIds } }] },
      },
      select: { materialId: true, type: true, quantity: true, referenceType: true, referenceId: true },
    }),
  ]);
  return materials.map((material) => {
    let dispatched = 0;
    let invoiced = 0;
    for (const row of movements) {
      if (row.materialId !== material.id) continue;
      const quantity = decimalToNumberOrZero(row.quantity) * (row.type === 'RETURN' ? -1 : 1);
      if (row.referenceType !== INVOICE_STOCK_REFERENCE) dispatched += quantity;
      else if (row.referenceId !== input.excludeInvoiceId) invoiced += quantity;
    }
    const place = material.materialWarehouseStocks.find((row) => row.warehouseId === material.warehouseId);
    return {
      materialId: material.id,
      name: material.name,
      unit: material.unit,
      onHand: decimalToNumberOrZero(material.warehouseId ? place?.currentStock : material.currentStock),
      dispatched: roundStockQty(dispatched),
      invoiced: roundStockQty(invoiced),
    };
  });
}

/** Materials invoices already took for a job or its main job, so a dispatch of the same item is noticed. */
export async function stockTakenByInvoices(db: Db, companyId: string, jobId: string) {
  const job = await db.job.findFirst({ where: { id: jobId, companyId }, select: { id: true, parentJobId: true } });
  if (!job) return [];
  const jobIds = [job.id, ...(job.parentJobId ? [job.parentJobId] : [])];
  const invoices = await db.salesInvoice.findMany({
    where: { companyId, status: 'ISSUED', OR: [{ jobId: { in: jobIds } }, { jobs: { some: { jobId: { in: jobIds } } } }] },
    select: { id: true, invoiceNumber: true },
  });
  if (invoices.length === 0) return [];
  const rows = await db.transaction.findMany({
    where: {
      companyId,
      type: 'STOCK_OUT',
      referenceType: INVOICE_STOCK_REFERENCE,
      referenceId: { in: invoices.map((row) => row.id) },
    },
    select: { materialId: true, quantity: true, referenceId: true, material: { select: { name: true, unit: true } } },
    orderBy: { createdAt: 'asc' },
  });
  const numbers = new Map(invoices.map((row) => [row.id, row.invoiceNumber]));
  return rows.flatMap((row) => {
    const invoiceNumber = row.referenceId ? numbers.get(row.referenceId) : undefined;
    return invoiceNumber
      ? [{ materialId: row.materialId, materialName: row.material.name, unit: row.material.unit, quantity: decimalToNumberOrZero(row.quantity), invoiceNumber }]
      : [];
  });
}
