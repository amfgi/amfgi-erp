import 'dotenv/config';
import { auth } from '@/auth';
import { POST as postBatch } from '@/app/api/transactions/batch/route';
import { prisma, setupTestContext, teardownTestContext, TestContext } from './setup';

jest.mock('@/auth', () => ({
  auth: jest.fn(),
}));

describe('Goods receipt price snapshot', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await setupTestContext();
    (auth as unknown as jest.Mock).mockResolvedValue({
      user: {
        id: ctx.admin.id,
        name: 'Receipt Price Tester',
        email: ctx.admin.email,
        isSuperAdmin: true,
        permissions: ['transaction.stock_in'],
        activeCompanyId: ctx.amfgiCompany.id,
      },
    });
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
    (auth as unknown as jest.Mock).mockReset();
  });

  async function postReceipt(body: Record<string, unknown>) {
    const response = await postBatch(
      new Request('http://localhost/api/transactions/batch', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
    );
    const json = (await response.json()) as { error?: string };
    if (!response.ok) {
      throw new Error(json.error || `Receipt post failed (${response.status})`);
    }
  }

  it('stores the typed unit cost when the quantity and a conflicting update both look like a price', async () => {
    const token = Date.now().toString(36);
    const warehouse = await prisma.warehouse.create({
      data: {
        companyId: ctx.amfgiCompany.id,
        name: `Price Snap WH ${token}`,
        isActive: true,
      },
    });
    const material = await prisma.material.create({
      data: {
        companyId: ctx.amfgiCompany.id,
        name: `Resin Snapshot ${token}`,
        unit: 'Kg',
        category: 'Test',
        warehouse: warehouse.name,
        warehouseId: warehouse.id,
        stockType: 'Raw Material',
        currentStock: 0,
        unitCost: 9.5,
      },
    });
    const receiptNumber = `GRN-SNAP-${token}`;

    await postReceipt({
      type: 'STOCK_IN',
      receiptNumber,
      supplier: 'Snapshot Supplier',
      date: '2026-08-15',
      lines: [
        {
          materialId: material.id,
          quantity: 2925,
          unitCost: 11.6,
          warehouseId: warehouse.id,
        },
      ],
      materialUpdates: [{ materialId: material.id, unitCost: 2925 }],
    });

    const saved = await prisma.material.findUniqueOrThrow({ where: { id: material.id } });
    const batch = await prisma.stockBatch.findFirstOrThrow({
      where: { companyId: ctx.amfgiCompany.id, receiptNumber },
    });
    const log = await prisma.priceLog.findFirstOrThrow({
      where: { companyId: ctx.amfgiCompany.id, materialId: material.id },
      orderBy: [{ timestamp: 'desc' }, { id: 'desc' }],
    });

    expect(Number(saved.unitCost)).toBeCloseTo(11.6, 4);
    expect(Number(saved.currentStock)).toBeCloseTo(2925, 3);
    expect(Number(batch.quantityReceived)).toBeCloseTo(2925, 3);
    expect(Number(batch.unitCost)).toBeCloseTo(11.6, 4);
    expect(Number(batch.totalCost)).toBeCloseTo(2925 * 11.6, 2);
    expect(Number(log.previousPrice)).toBeCloseTo(9.5, 4);
    expect(Number(log.currentPrice)).toBeCloseTo(11.6, 4);
    expect(log.enteredPrice).toBeNull();
    expect(log.enteredUnit).toBeNull();
    expect(log.notes).toBe(`Updated via goods receipt: ${receiptNumber}`);
  });

  it('keeps a drum price per kilogram and stores the typed drum price beside it', async () => {
    const token = Date.now().toString(36);
    const warehouse = await prisma.warehouse.create({
      data: {
        companyId: ctx.amfgiCompany.id,
        name: `Drum WH ${token}`,
        isActive: true,
      },
    });
    const material = await prisma.material.create({
      data: {
        companyId: ctx.amfgiCompany.id,
        name: `Drum Material ${token}`,
        unit: 'kg',
        category: 'Test',
        warehouse: warehouse.name,
        warehouseId: warehouse.id,
        stockType: 'Raw Material',
        currentStock: 0,
        unitCost: 5,
      },
    });
    const kg = await prisma.unit.create({
      data: { companyId: ctx.amfgiCompany.id, name: `kg-${token}` },
    });
    const drum = await prisma.unit.create({
      data: { companyId: ctx.amfgiCompany.id, name: `drum-${token}` },
    });
    const baseUom = await prisma.materialUom.create({
      data: {
        companyId: ctx.amfgiCompany.id,
        materialId: material.id,
        unitId: kg.id,
        isBase: true,
        factorToParent: 1,
      },
    });
    const drumUom = await prisma.materialUom.create({
      data: {
        companyId: ctx.amfgiCompany.id,
        materialId: material.id,
        unitId: drum.id,
        isBase: false,
        parentUomId: baseUom.id,
        factorToParent: 190,
      },
    });
    const receiptNumber = `GRN-DRUM-${token}`;

    await postReceipt({
      type: 'STOCK_IN',
      receiptNumber,
      supplier: 'Drum Supplier',
      date: '2026-12-08',
      lines: [
        {
          materialId: material.id,
          quantity: 2,
          quantityUomId: drumUom.id,
          unitCost: 6,
          warehouseId: warehouse.id,
        },
      ],
      materialUpdates: [
        { materialId: material.id, unitCost: 2925, quantityUomId: drumUom.id },
      ],
    });

    const saved = await prisma.material.findUniqueOrThrow({ where: { id: material.id } });
    const batch = await prisma.stockBatch.findFirstOrThrow({
      where: { companyId: ctx.amfgiCompany.id, receiptNumber },
    });
    const log = await prisma.priceLog.findFirstOrThrow({
      where: { companyId: ctx.amfgiCompany.id, materialId: material.id },
      orderBy: [{ timestamp: 'desc' }, { id: 'desc' }],
    });

    expect(Number(saved.currentStock)).toBeCloseTo(380, 3);
    expect(Number(saved.unitCost)).toBeCloseTo(6 / 190, 4);
    expect(Number(batch.unitCost)).toBeCloseTo(6 / 190, 4);
    expect(Number(batch.totalCost)).toBeCloseTo(380 * (6 / 190), 2);
    expect(Number(log.previousPrice)).toBeCloseTo(5, 4);
    expect(Number(log.currentPrice)).toBeCloseTo(6 / 190, 4);
    expect(Number(log.enteredPrice)).toBeCloseTo(6, 2);
    expect(log.enteredUnit).toBe(`drum-${token}`);
    expect(log.notes).toBe(`Updated via goods receipt: ${receiptNumber}`);
  });

  it('writes no price row when the base cost does not change', async () => {
    const token = Date.now().toString(36);
    const warehouse = await prisma.warehouse.create({
      data: {
        companyId: ctx.amfgiCompany.id,
        name: `Same WH ${token}`,
        isActive: true,
      },
    });
    const material = await prisma.material.create({
      data: {
        companyId: ctx.amfgiCompany.id,
        name: `Same Price ${token}`,
        unit: 'kg',
        category: 'Test',
        warehouse: warehouse.name,
        warehouseId: warehouse.id,
        stockType: 'Raw Material',
        currentStock: 0,
        unitCost: 10,
      },
    });

    await postReceipt({
      type: 'STOCK_IN',
      receiptNumber: `GRN-SAME-${token}`,
      supplier: 'Same Supplier',
      lines: [
        {
          materialId: material.id,
          quantity: 10,
          unitCost: 10,
          warehouseId: warehouse.id,
        },
      ],
    });

    const logs = await prisma.priceLog.findMany({
      where: { companyId: ctx.amfgiCompany.id, materialId: material.id },
    });
    const saved = await prisma.material.findUniqueOrThrow({ where: { id: material.id } });
    expect(logs).toHaveLength(0);
    expect(Number(saved.unitCost)).toBeCloseTo(10, 4);
    expect(Number(saved.currentStock)).toBeCloseTo(10, 3);
  });
});
