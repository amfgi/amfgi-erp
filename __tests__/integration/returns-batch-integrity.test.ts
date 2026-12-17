import 'dotenv/config';
import { auth } from '@/auth';
import { POST as createBatchTransaction } from '@/app/api/transactions/batch/route';
import { DELETE as deleteTransaction } from '@/app/api/transactions/[id]/route';
import { prisma, setupTestContext, teardownTestContext, TestContext } from './setup';
import { decimalToNumberOrZero } from '../../lib/utils/decimal';

jest.mock('@/auth', () => ({
  auth: jest.fn(),
}));

describe('Batch-aware return integrity', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await setupTestContext();
    (auth as unknown as jest.Mock).mockResolvedValue({
      user: {
        id: ctx.admin.id,
        name: 'Test Admin',
        email: ctx.admin.email,
        isSuperAdmin: true,
        permissions: ['transaction.stock_out', 'transaction.stock_in', 'transaction.return'],
        activeCompanyId: ctx.amfgiCompany.id,
      },
    });
  });

  afterAll(async () => {
    await teardownTestContext();
    await prisma.$disconnect();
    (auth as unknown as jest.Mock).mockReset();
  });

  async function seedDispatchScenario() {
    const warehouse = await prisma.warehouse.create({
      data: {
        companyId: ctx.amfgiCompany.id,
        name: `RET-WH-${Date.now().toString(36)}`,
        isActive: true,
      },
    });

    const customer = await prisma.customer.create({
      data: {
        companyId: ctx.amfgiCompany.id,
        name: `Return Customer ${Date.now().toString(36)}`,
      },
    });

    const job = await prisma.job.create({
      data: {
        companyId: ctx.amfgiCompany.id,
        jobNumber: `JOB-RET-${Date.now().toString(36).toUpperCase()}`,
        customerId: customer.id,
        status: 'ACTIVE',
        createdBy: ctx.admin.id,
      },
    });

    const material = await prisma.material.create({
      data: {
        companyId: ctx.amfgiCompany.id,
        name: `Return Material ${Date.now().toString(36)}`,
        unit: 'kg',
        category: 'Test',
        warehouse: warehouse.name,
        warehouseId: warehouse.id,
        stockType: 'Raw Material',
        externalItemName: `RET-${Date.now().toString(36)}`,
        currentStock: 10,
        unitCost: 10,
        allowNegativeConsumption: false,
      },
    });

    await prisma.materialWarehouseStock.create({
      data: {
        companyId: ctx.amfgiCompany.id,
        materialId: material.id,
        warehouseId: warehouse.id,
        currentStock: 10,
      },
    });

    const batch = await prisma.stockBatch.create({
      data: {
        companyId: ctx.amfgiCompany.id,
        materialId: material.id,
        warehouseId: warehouse.id,
        batchNumber: `RET-BATCH-${Date.now().toString(36).toUpperCase()}`,
        quantityReceived: 10,
        quantityAvailable: 10,
        unitCost: 10,
        totalCost: 100,
        receivedDate: new Date('2026-01-01T00:00:00.000Z'),
      },
    });

    return { warehouse, customer, job, material, batch };
  }

  async function journalByKey(key: string) {
    return prisma.journalEntry.findFirst({
      where: { companyId: ctx.amfgiCompany.id, idempotencyKey: key },
      include: {
        lines: { include: { account: { select: { systemKey: true } } } },
      },
    });
  }

  function sideAmount(
    entry: { lines: Array<{ debit: unknown; credit: unknown; account: { systemKey: string | null } }> },
    systemKey: string,
    side: 'debit' | 'credit',
  ) {
    const line = entry.lines.find((row) => row.account.systemKey === systemKey);
    return decimalToNumberOrZero(line?.[side] as never);
  }

  it('restores batch availability when a return is created and removes it cleanly on delete', async () => {
    const { warehouse, job, material, batch } = await seedDispatchScenario();

    const response = await createBatchTransaction(
      new Request('http://localhost/api/transactions/batch', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          type: 'STOCK_OUT',
          jobId: job.id,
          lines: [
            {
              materialId: material.id,
              quantity: 6,
              returnQty: 2,
              warehouseId: warehouse.id,
            },
          ],
        }),
      })
    );

    expect(response.status).toBe(201);

    const transactions = await prisma.transaction.findMany({
      where: {
        companyId: ctx.amfgiCompany.id,
        materialId: material.id,
      },
      include: {
        batchesUsed: true,
      },
      orderBy: { createdAt: 'asc' },
    });

    const stockOutTxn = transactions.find((txn) => txn.type === 'STOCK_OUT');
    const returnTxn = transactions.find((txn) => txn.type === 'RETURN');
    const refreshedMaterial = await prisma.material.findUnique({ where: { id: material.id } });
    const refreshedWarehouseStock = await prisma.materialWarehouseStock.findUnique({
      where: {
        companyId_materialId_warehouseId: {
          companyId: ctx.amfgiCompany.id,
          materialId: material.id,
          warehouseId: warehouse.id,
        },
      },
    });
    const refreshedBatch = await prisma.stockBatch.findUnique({ where: { id: batch.id } });

    expect(stockOutTxn).toBeTruthy();
    expect(returnTxn).toBeTruthy();
    expect(stockOutTxn?.batchesUsed).toHaveLength(1);
    expect(returnTxn?.batchesUsed).toHaveLength(1);
    expect(decimalToNumberOrZero(stockOutTxn?.batchesUsed[0]?.quantityFromBatch)).toBe(6);
    expect(decimalToNumberOrZero(returnTxn?.batchesUsed[0]?.quantityFromBatch)).toBe(2);
    expect(decimalToNumberOrZero(refreshedMaterial?.currentStock)).toBe(6);
    expect(decimalToNumberOrZero(refreshedWarehouseStock?.currentStock)).toBe(6);
    expect(decimalToNumberOrZero(refreshedBatch?.quantityAvailable)).toBe(6);

    const stockOutJournal = await journalByKey(`dispatch-cogs:${stockOutTxn!.id}`);
    const returnJournal = await journalByKey(`dispatch-cogs-return:${returnTxn!.id}`);
    expect(stockOutJournal?.reversedById).toBeNull();
    expect(returnJournal?.reversedById).toBeNull();
    expect(sideAmount(stockOutJournal!, 'cost_of_goods_sold', 'debit')).toBe(60);
    expect(sideAmount(stockOutJournal!, 'inventory', 'credit')).toBe(60);
    expect(sideAmount(returnJournal!, 'inventory', 'debit')).toBe(20);
    expect(sideAmount(returnJournal!, 'cost_of_goods_sold', 'credit')).toBe(20);

    const deleteResponse = await deleteTransaction(
      new Request(`http://localhost/api/transactions/${returnTxn!.id}`, {
        method: 'DELETE',
      }),
      { params: Promise.resolve({ id: returnTxn!.id }) }
    );

    expect(deleteResponse.status).toBe(200);

    const afterDeleteMaterial = await prisma.material.findUnique({ where: { id: material.id } });
    const afterDeleteWarehouseStock = await prisma.materialWarehouseStock.findUnique({
      where: {
        companyId_materialId_warehouseId: {
          companyId: ctx.amfgiCompany.id,
          materialId: material.id,
          warehouseId: warehouse.id,
        },
      },
    });
    const afterDeleteBatch = await prisma.stockBatch.findUnique({ where: { id: batch.id } });
    const afterDeleteReturn = await prisma.transaction.findUnique({ where: { id: returnTxn!.id } });

    expect(afterDeleteReturn).toBeNull();
    expect(decimalToNumberOrZero(afterDeleteMaterial?.currentStock)).toBe(4);
    expect(decimalToNumberOrZero(afterDeleteWarehouseStock?.currentStock)).toBe(4);
    expect(decimalToNumberOrZero(afterDeleteBatch?.quantityAvailable)).toBe(4);
    const stockOutAfterDelete = await journalByKey(`dispatch-cogs:${stockOutTxn!.id}`);
    const returnAfterDelete = await journalByKey(`dispatch-cogs-return:${returnTxn!.id}`);
    const returnVoid = await journalByKey(`dispatch-cogs-return-void:${returnTxn!.id}`);
    expect(stockOutAfterDelete?.reversedById).toBeNull();
    expect(returnAfterDelete?.reversedById).toBe(returnVoid?.id);
  });

  it('removes prior return batch restoration when a dispatch entry is updated', async () => {
    const { warehouse, job, material, batch } = await seedDispatchScenario();

    const initialResponse = await createBatchTransaction(
      new Request('http://localhost/api/transactions/batch', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          type: 'STOCK_OUT',
          jobId: job.id,
          lines: [
            {
              materialId: material.id,
              quantity: 6,
              returnQty: 2,
              warehouseId: warehouse.id,
            },
          ],
        }),
      })
    );

    expect(initialResponse.status).toBe(201);

    const stockOutTxn = await prisma.transaction.findFirstOrThrow({
      where: {
        companyId: ctx.amfgiCompany.id,
        materialId: material.id,
        type: 'STOCK_OUT',
      },
      orderBy: { createdAt: 'asc' },
    });
    const originalReturn = await prisma.transaction.findFirstOrThrow({
      where: {
        companyId: ctx.amfgiCompany.id,
        materialId: material.id,
        type: 'RETURN',
        parentTransactionId: stockOutTxn.id,
      },
    });

    const updateResponse = await createBatchTransaction(
      new Request('http://localhost/api/transactions/batch', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          type: 'STOCK_OUT',
          jobId: job.id,
          existingTransactionIds: [stockOutTxn.id],
          lines: [
            {
              materialId: material.id,
              quantity: 6,
              warehouseId: warehouse.id,
            },
          ],
        }),
      })
    );

    expect(updateResponse.status).toBe(201);

    const allTransactions = await prisma.transaction.findMany({
      where: {
        companyId: ctx.amfgiCompany.id,
        materialId: material.id,
      },
      include: {
        batchesUsed: true,
      },
      orderBy: { createdAt: 'asc' },
    });
    const returnTransactions = allTransactions.filter((txn) => txn.type === 'RETURN');
    const survivingStockOuts = allTransactions.filter((txn) => txn.type === 'STOCK_OUT');
    const refreshedMaterial = await prisma.material.findUnique({ where: { id: material.id } });
    const refreshedWarehouseStock = await prisma.materialWarehouseStock.findUnique({
      where: {
        companyId_materialId_warehouseId: {
          companyId: ctx.amfgiCompany.id,
          materialId: material.id,
          warehouseId: warehouse.id,
        },
      },
    });
    const refreshedBatch = await prisma.stockBatch.findUnique({ where: { id: batch.id } });

    expect(returnTransactions).toHaveLength(0);
    expect(survivingStockOuts).toHaveLength(1);
    expect(decimalToNumberOrZero(survivingStockOuts[0].batchesUsed[0]?.quantityFromBatch)).toBe(6);
    expect(decimalToNumberOrZero(refreshedMaterial?.currentStock)).toBe(4);
    expect(decimalToNumberOrZero(refreshedWarehouseStock?.currentStock)).toBe(4);
    expect(decimalToNumberOrZero(refreshedBatch?.quantityAvailable)).toBe(4);

    const reversedStockOut = await journalByKey(`dispatch-cogs:${stockOutTxn.id}`);
    const reversedReturn = await journalByKey(`dispatch-cogs-return:${originalReturn.id}`);
    const replacement = await journalByKey(`dispatch-cogs:${survivingStockOuts[0].id}`);
    expect(reversedStockOut?.reversedById).toBeTruthy();
    expect(reversedReturn?.reversedById).toBeTruthy();
    expect(replacement?.reversedById).toBeNull();
    expect(sideAmount(replacement!, 'cost_of_goods_sold', 'debit')).toBe(60);
    expect(sideAmount(replacement!, 'inventory', 'credit')).toBe(60);
  });

  it('does not post an expense journal for a subcontract stock-out', async () => {
    const { warehouse, material } = await seedDispatchScenario();
    const transit = await prisma.warehouse.create({
      data: {
        companyId: ctx.amfgiCompany.id,
        name: `RET-TRANSIT-${Date.now().toString(36)}`,
        isActive: true,
      },
    });
    const supplier = await prisma.supplier.create({
      data: {
        companyId: ctx.amfgiCompany.id,
        name: `Return Supplier ${Date.now().toString(36)}`,
      },
    });
    const journalsBefore = await prisma.journalEntry.count({
      where: {
        companyId: ctx.amfgiCompany.id,
        idempotencyKey: { startsWith: 'dispatch-cogs' },
      },
    });

    const response = await createBatchTransaction(
      new Request('http://localhost/api/transactions/batch', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          type: 'STOCK_OUT',
          isDeliveryNote: true,
          deliveryType: 'SUBCONTRACT',
          supplierId: supplier.id,
          sourceWarehouseId: warehouse.id,
          targetWarehouseId: transit.id,
          lines: [
            {
              materialId: material.id,
              quantity: 2,
              warehouseId: warehouse.id,
              targetWarehouseId: transit.id,
            },
          ],
        }),
      })
    );

    expect(response.status).toBe(201);
    const transfers = await prisma.transaction.count({
      where: {
        companyId: ctx.amfgiCompany.id,
        materialId: material.id,
        type: { in: ['TRANSFER_IN', 'TRANSFER_OUT'] },
      },
    });
    const journalsAfter = await prisma.journalEntry.count({
      where: {
        companyId: ctx.amfgiCompany.id,
        idempotencyKey: { startsWith: 'dispatch-cogs' },
      },
    });
    expect(transfers).toBeGreaterThan(0);
    expect(journalsAfter).toBe(journalsBefore);
  });

  it('deletes a dispatch line that has a linked return without a foreign key error', async () => {
    const { warehouse, job, material, batch } = await seedDispatchScenario();

    const response = await createBatchTransaction(
      new Request('http://localhost/api/transactions/batch', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          type: 'STOCK_OUT',
          jobId: job.id,
          lines: [{ materialId: material.id, quantity: 6, returnQty: 2, warehouseId: warehouse.id }],
        }),
      })
    );
    expect(response.status).toBe(201);

    const stockOutTxn = await prisma.transaction.findFirstOrThrow({
      where: { companyId: ctx.amfgiCompany.id, materialId: material.id, type: 'STOCK_OUT' },
    });
    const returnTxn = await prisma.transaction.findFirstOrThrow({
      where: { companyId: ctx.amfgiCompany.id, materialId: material.id, type: 'RETURN' },
    });
    expect(returnTxn.parentTransactionId).toBe(stockOutTxn.id);

    const deleteResponse = await deleteTransaction(
      new Request(`http://localhost/api/transactions/${stockOutTxn.id}`, { method: 'DELETE' }),
      { params: Promise.resolve({ id: stockOutTxn.id }) }
    );
    expect(deleteResponse.status).toBe(200);

    const remaining = await prisma.transaction.findMany({
      where: { id: { in: [stockOutTxn.id, returnTxn.id] } },
    });
    const refreshedMaterial = await prisma.material.findUnique({ where: { id: material.id } });
    const refreshedWarehouseStock = await prisma.materialWarehouseStock.findUnique({
      where: {
        companyId_materialId_warehouseId: {
          companyId: ctx.amfgiCompany.id,
          materialId: material.id,
          warehouseId: warehouse.id,
        },
      },
    });
    const refreshedBatch = await prisma.stockBatch.findUnique({ where: { id: batch.id } });

    expect(remaining).toHaveLength(0);
    expect(decimalToNumberOrZero(refreshedMaterial?.currentStock)).toBe(10);
    expect(decimalToNumberOrZero(refreshedWarehouseStock?.currentStock)).toBe(10);
    expect(decimalToNumberOrZero(refreshedBatch?.quantityAvailable)).toBe(10);
  });

  it('moves a dispatch entry to a new date without leaving the old lines behind', async () => {
    const { warehouse, job, material } = await seedDispatchScenario();

    const initialResponse = await createBatchTransaction(
      new Request('http://localhost/api/transactions/batch', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          type: 'STOCK_OUT',
          jobId: job.id,
          date: '2026-02-01',
          lines: [{ materialId: material.id, quantity: 6, returnQty: 2, warehouseId: warehouse.id }],
        }),
      })
    );
    expect(initialResponse.status).toBe(201);

    const original = await prisma.transaction.findFirstOrThrow({
      where: { companyId: ctx.amfgiCompany.id, materialId: material.id, type: 'STOCK_OUT' },
    });

    const moveResponse = await createBatchTransaction(
      new Request('http://localhost/api/transactions/batch', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          type: 'STOCK_OUT',
          jobId: job.id,
          date: '2026-02-05',
          existingTransactionIds: [original.id],
          lines: [{ materialId: material.id, quantity: 6, returnQty: 2, warehouseId: warehouse.id }],
        }),
      })
    );
    expect(moveResponse.status).toBe(201);

    const live = await prisma.transaction.findMany({
      where: {
        companyId: ctx.amfgiCompany.id,
        materialId: material.id,
        type: { in: ['STOCK_OUT', 'RETURN'] },
      },
    });
    const refreshedMaterial = await prisma.material.findUnique({ where: { id: material.id } });

    expect(live.find((txn) => txn.id === original.id)).toBeUndefined();
    expect(live.filter((txn) => txn.type === 'STOCK_OUT')).toHaveLength(1);
    expect(live.filter((txn) => txn.type === 'RETURN')).toHaveLength(1);
    expect(live.every((txn) => txn.date.toISOString().startsWith('2026-02-05'))).toBe(true);
    expect(decimalToNumberOrZero(refreshedMaterial?.currentStock)).toBe(6);
  });
});
