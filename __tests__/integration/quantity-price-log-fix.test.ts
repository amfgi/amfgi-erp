import { prisma, setupTestContext, teardownTestContext, type TestContext } from './setup';
import { decimalToNumberOrZero } from '@/lib/utils/decimal';
import {
  groupPriceColumnUpdates,
  planQuantityPriceFixes,
  type QuantityPriceBatch,
  type QuantityPriceLog,
} from '@/lib/stock/quantityPriceLogFix';

function money(value: { toString(): string } | null) {
  return value?.toString() ?? null;
}

describe('quantity stored as a price', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await setupTestContext();
  });

  afterAll(async () => {
    await prisma.company.updateMany({
      where: {
        OR: [{ slug: { startsWith: 'test-amfgi-' } }, { slug: { startsWith: 'test-km-' } }],
      },
      data: { stockFallbackWarehouseId: null },
    });
    await teardownTestContext();
    await prisma.$disconnect();
  });

  it('replaces only the wrong amount and leaves every other stored value', async () => {
    const token = Date.now().toString(36);
    const otherLogsBefore = await prisma.priceLog.findMany({
      where: { companyId: { not: ctx.amfgiCompany.id } },
      orderBy: { id: 'asc' },
    });
    const logCountBefore = await prisma.priceLog.count();
    const batchCountBefore = await prisma.stockBatch.count();
    const materialCountBefore = await prisma.material.count();
    const snapshotCountBefore = await prisma.jobCostingSnapshot.count();

    const warehouse = await prisma.warehouse.create({
      data: { companyId: ctx.amfgiCompany.id, name: `Price Fix WH ${token}`, isActive: true },
    });
    const material = await prisma.material.create({
      data: {
        companyId: ctx.amfgiCompany.id,
        name: `Price Fix Material ${token}`,
        unit: 'Kg',
        category: 'Test',
        warehouse: warehouse.name,
        warehouseId: warehouse.id,
        stockType: 'Raw Material',
        currentStock: 100,
        unitCost: 11.75,
      },
    });

    const badReceipt = `GRN-FIX-BAD-${token}`;
    const nextReceipt = `GRN-FIX-NEXT-${token}`;
    const okReceipt = `GRN-FIX-OK-${token}`;
    const editedReceipt = `GRN-FIX-EDIT-${token}`;
    const receivedDate = new Date('2026-08-15T00:00:00.000Z');

    await prisma.stockBatch.createMany({
      data: [
        {
          companyId: ctx.amfgiCompany.id,
          materialId: material.id,
          warehouseId: warehouse.id,
          batchNumber: `B-BAD-${token}`,
          receiptNumber: badReceipt,
          quantityReceived: 2925,
          quantityAvailable: 2925,
          unitCost: 11.6,
          totalCost: 33930,
          receivedDate,
        },
        {
          companyId: ctx.amfgiCompany.id,
          materialId: material.id,
          warehouseId: warehouse.id,
          batchNumber: `B-NEXT-${token}`,
          receiptNumber: nextReceipt,
          quantityReceived: 4,
          quantityAvailable: 4,
          unitCost: 11.6,
          totalCost: 46.4,
          receivedDate,
        },
        {
          companyId: ctx.amfgiCompany.id,
          materialId: material.id,
          warehouseId: warehouse.id,
          batchNumber: `B-OK-${token}`,
          receiptNumber: okReceipt,
          quantityReceived: 10,
          quantityAvailable: 10,
          unitCost: 10,
          totalCost: 100,
          receivedDate,
        },
        {
          companyId: ctx.amfgiCompany.id,
          materialId: material.id,
          warehouseId: warehouse.id,
          batchNumber: `B-EDIT-${token}`,
          receiptNumber: editedReceipt,
          quantityReceived: 2925,
          quantityAvailable: 2925,
          unitCost: 99,
          totalCost: 289575,
          receivedDate,
          notes: '[RECEIPT_ADJUSTED_AT:2026-09-01T00:00:00.000Z]',
        },
      ],
    });

    const created = await prisma.priceLog.createManyAndReturn({
      data: [
        {
          companyId: ctx.amfgiCompany.id,
          materialId: material.id,
          previousPrice: 9.5,
          currentPrice: 2925,
          source: 'bill',
          changedBy: 'store-keeper',
          notes: `Updated via goods receipt: ${badReceipt}`,
          timestamp: new Date('2026-08-15T12:00:00.000Z'),
          enteredPrice: 11.6,
          enteredUnit: 'Kg',
        },
        {
          companyId: ctx.amfgiCompany.id,
          materialId: material.id,
          previousPrice: 2925,
          currentPrice: 11.6,
          source: 'bill',
          changedBy: 'store-keeper',
          notes: `Updated via goods receipt: ${nextReceipt}`,
          timestamp: new Date('2026-08-18T12:00:00.000Z'),
        },
        {
          companyId: ctx.amfgiCompany.id,
          materialId: material.id,
          previousPrice: 2925,
          currentPrice: 12,
          source: 'manual',
          changedBy: 'manager',
          notes: 'Manual price update',
          timestamp: new Date('2026-08-19T12:00:00.000Z'),
        },
        {
          companyId: ctx.amfgiCompany.id,
          materialId: material.id,
          previousPrice: 5,
          currentPrice: 10,
          source: 'bill',
          changedBy: 'store-keeper',
          notes: `Updated via goods receipt: ${okReceipt}`,
          timestamp: new Date('2026-08-20T12:00:00.000Z'),
        },
        {
          companyId: ctx.amfgiCompany.id,
          materialId: material.id,
          previousPrice: 8,
          currentPrice: 2925,
          source: 'bill',
          changedBy: 'store-keeper',
          notes: `Updated via goods receipt: ${editedReceipt}`,
          timestamp: new Date('2026-08-21T12:00:00.000Z'),
        },
      ],
    });

    const logs = await prisma.priceLog.findMany({ where: { materialId: material.id } });
    const batches = await prisma.stockBatch.findMany({ where: { materialId: material.id } });
    const normalizedLogs: QuantityPriceLog[] = logs.map((log) => ({
      id: log.id,
      companyId: log.companyId,
      materialId: log.materialId,
      previousPrice: decimalToNumberOrZero(log.previousPrice),
      currentPrice: decimalToNumberOrZero(log.currentPrice),
      notes: log.notes,
      timestamp: log.timestamp,
    }));
    const normalizedBatches: QuantityPriceBatch[] = batches.flatMap((batch) =>
      batch.receiptNumber
        ? [
            {
              companyId: batch.companyId,
              materialId: batch.materialId,
              receiptNumber: batch.receiptNumber,
              quantityReceived: decimalToNumberOrZero(batch.quantityReceived),
              unitCost: decimalToNumberOrZero(batch.unitCost),
              displayQuantity: null,
              notes: batch.notes,
            },
          ]
        : []
    );

    const { changes } = planQuantityPriceFixes(normalizedLogs, normalizedBatches);
    const updates = groupPriceColumnUpdates(changes);
    for (const data of updates.values()) {
      expect(Object.keys(data).sort()).toEqual(
        expect.arrayContaining(Object.keys(data).filter((key) => key === 'currentPrice' || key === 'previousPrice'))
      );
      expect(Object.keys(data).every((key) => key === 'currentPrice' || key === 'previousPrice')).toBe(true);
    }
    await prisma.$transaction(
      [...updates.entries()].map(([id, data]) => prisma.priceLog.update({ where: { id }, data }))
    );

    const savedLogs = await prisma.priceLog.findMany({
      where: { materialId: material.id },
      orderBy: { timestamp: 'asc' },
    });
    const byNote = new Map(savedLogs.map((log) => [log.notes, log]));
    const bad = byNote.get(`Updated via goods receipt: ${badReceipt}`);
    const next = byNote.get(`Updated via goods receipt: ${nextReceipt}`);
    const later = byNote.get('Manual price update');
    const ok = byNote.get(`Updated via goods receipt: ${okReceipt}`);
    const edited = byNote.get(`Updated via goods receipt: ${editedReceipt}`);

    expect(savedLogs).toHaveLength(created.length);
    expect(Number(bad?.previousPrice)).toBeCloseTo(9.5, 4);
    expect(Number(bad?.currentPrice)).toBeCloseTo(11.6, 4);
    expect(bad?.source).toBe('bill');
    expect(bad?.changedBy).toBe('store-keeper');
    expect(bad?.timestamp.toISOString()).toBe('2026-08-15T12:00:00.000Z');
    expect(money(bad?.enteredPrice ?? null)).toBe('11.6');
    expect(bad?.enteredUnit).toBe('Kg');
    expect(Number(next?.previousPrice)).toBeCloseTo(11.6, 4);
    expect(Number(next?.currentPrice)).toBeCloseTo(11.6, 4);
    expect(next?.notes).toBe(`Updated via goods receipt: ${nextReceipt}`);
    expect(Number(later?.previousPrice)).toBeCloseTo(2925, 4);
    expect(Number(later?.currentPrice)).toBeCloseTo(12, 4);
    expect(later?.source).toBe('manual');
    expect(Number(ok?.currentPrice)).toBeCloseTo(10, 4);
    expect(Number(ok?.previousPrice)).toBeCloseTo(5, 4);
    expect(Number(edited?.currentPrice)).toBeCloseTo(2925, 4);

    const savedMaterial = await prisma.material.findUniqueOrThrow({ where: { id: material.id } });
    expect(Number(savedMaterial.unitCost)).toBeCloseTo(11.75, 4);
    expect(Number(savedMaterial.currentStock)).toBeCloseTo(100, 3);
    const savedBatches = await prisma.stockBatch.findMany({ where: { materialId: material.id } });
    const byNumber = (left: number, right: number) => left - right;
    expect(savedBatches.map((batch) => Number(batch.unitCost)).sort(byNumber)).toEqual([10, 11.6, 11.6, 99]);
    expect(savedBatches.map((batch) => Number(batch.quantityReceived)).sort(byNumber)).toEqual([4, 10, 2925, 2925]);

    expect(await prisma.priceLog.count()).toBe(logCountBefore + created.length);
    expect(await prisma.stockBatch.count()).toBe(batchCountBefore + 4);
    expect(await prisma.material.count()).toBe(materialCountBefore + 1);
    expect(await prisma.jobCostingSnapshot.count()).toBe(snapshotCountBefore);

    const otherLogsAfter = await prisma.priceLog.findMany({
      where: { companyId: { not: ctx.amfgiCompany.id } },
      orderBy: { id: 'asc' },
    });
    expect(
      otherLogsAfter.map((log) => ({
        id: log.id,
        previousPrice: log.previousPrice.toString(),
        currentPrice: log.currentPrice.toString(),
        notes: log.notes,
        source: log.source,
        changedBy: log.changedBy,
        timestamp: log.timestamp.toISOString(),
      }))
    ).toEqual(
      otherLogsBefore.map((log) => ({
        id: log.id,
        previousPrice: log.previousPrice.toString(),
        currentPrice: log.currentPrice.toString(),
        notes: log.notes,
        source: log.source,
        changedBy: log.changedBy,
        timestamp: log.timestamp.toISOString(),
      }))
    );
  });
});
