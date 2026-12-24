import 'dotenv/config';
import { auth } from '@/auth';
import { POST as adjustReceipt } from '@/app/api/materials/receipt-history-entries/[receiptNumber]/adjust/route';
import { POST as cancelReceipt } from '@/app/api/materials/receipt-history-entries/[receiptNumber]/cancel/route';
import { POST as correctReceipt } from '@/app/api/materials/receipt-history-entries/[receiptNumber]/correct-receipt-lines/route';
import { DELETE as deleteReceipt } from '@/app/api/materials/receipt-history-entries/[receiptNumber]/route';
import { DELETE as deleteTransaction } from '@/app/api/transactions/[id]/route';
import { POST as createTransfer } from '@/app/api/transactions/warehouse-transfer/route';
import { DELETE as deleteTransfer, GET as getTransfer } from '@/app/api/transactions/warehouse-transfers/[id]/route';
import { GET as listTransfers } from '@/app/api/transactions/warehouse-transfers/route';
import { addCalendarDays } from '@/lib/documents/documentDateLimit';
import { dubaiTodayYmd } from '@/lib/hr/payroll/calendar';
import { executeWarehouseTransferBatch } from '@/lib/stock/executeWarehouseTransfer';
import { decimalToNumberOrZero } from '@/lib/utils/decimal';
import { prisma, setupTestContext, teardownTestContext, TestContext } from './setup';

jest.mock('@/auth', () => ({
  auth: jest.fn(),
}));

const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`.toUpperCase();
const today = dubaiTodayYmd();

describe('Warehouse transfer document', () => {
  let ctx: TestContext;
  let companyId: string;
  let source: { id: string; name: string };
  let destination: { id: string; name: string };

  const signIn = (permissions: string[], isSuperAdmin = false) =>
    (auth as unknown as jest.Mock).mockResolvedValue({
      user: { id: ctx.admin.id, name: 'Test Store', email: ctx.admin.email, isSuperAdmin, permissions, activeCompanyId: companyId },
    });

  async function material(stock: number, allowNegativeConsumption = false) {
    const row = await prisma.material.create({
      data: {
        companyId,
        name: `WT Material ${unique()}`,
        unit: 'kg',
        category: 'Test',
        warehouse: source.name,
        warehouseId: source.id,
        stockType: 'Raw Material',
        externalItemName: `WT-${unique()}`,
        currentStock: stock,
        unitCost: 5,
        allowNegativeConsumption,
      },
    });
    await prisma.materialWarehouseStock.create({
      data: { companyId, materialId: row.id, warehouseId: source.id, currentStock: stock },
    });
    // Two layers, so a transfer can take from both.
    for (const [index, quantity] of [stock / 2, stock / 2].entries()) {
      await prisma.stockBatch.create({
        data: {
          companyId,
          materialId: row.id,
          warehouseId: source.id,
          batchNumber: `WT-${unique()}`,
          quantityReceived: quantity,
          quantityAvailable: quantity,
          unitCost: 5 + index,
          totalCost: quantity * (5 + index),
          receivedDate: new Date(`2026-05-0${index + 1}T00:00:00.000Z`),
        },
      });
    }
    return row;
  }

  /** Balance, and what the batches add up to, at both warehouses. */
  async function stock(materialId: string) {
    const read = async (warehouseId: string) => {
      const balance = await prisma.materialWarehouseStock.findUnique({
        where: { companyId_materialId_warehouseId: { companyId, materialId, warehouseId } },
      });
      const batches = await prisma.stockBatch.aggregate({
        where: { companyId, materialId, warehouseId },
        _sum: { quantityAvailable: true },
      });
      return [decimalToNumberOrZero(balance?.currentStock), decimalToNumberOrZero(batches._sum.quantityAvailable)];
    };
    return { source: await read(source.id), destination: await read(destination.id) };
  }

  async function transfer(lines: Array<{ materialId: string; quantity: number; quantityUomId?: string }>, extra: object = {}) {
    const response = await createTransfer(
      new Request('http://localhost/api/transactions/warehouse-transfer', {
        method: 'POST',
        body: JSON.stringify({ sourceWarehouseId: source.id, destinationWarehouseId: destination.id, date: today, lines, ...extra }),
      })
    );
    return { status: response.status, body: await response.json() };
  }

  const byId = (id: string) => ({ params: Promise.resolve({ id }) });
  const request = (method: string, body?: object) =>
    new Request('http://localhost/api', { method, ...(body ? { body: JSON.stringify(body) } : {}) });

  async function list(query: Record<string, string>) {
    const params = new URLSearchParams({ limit: '50', offset: '0', ...query });
    const response = await listTransfers(new Request(`http://localhost/api?${params}`));
    return (await response.json()).data as { total: number; items: Array<{ id: string; itemsCount: number }> };
  }

  beforeAll(async () => {
    ctx = await setupTestContext();
    companyId = ctx.amfgiCompany.id;
    source = await prisma.warehouse.create({ data: { companyId, name: `WT-SRC-${unique()}` } });
    destination = await prisma.warehouse.create({ data: { companyId, name: `WT-DST-${unique()}` } });
  });

  beforeEach(() => signIn([], true));

  afterAll(async () => {
    await teardownTestContext();
    await prisma.$disconnect();
    (auth as unknown as jest.Mock).mockReset();
  });

  it('saves one document for all lines, then delete returns every layer and keeps the number taken', async () => {
    const [a, b] = [await material(8), await material(10)];
    const created = await transfer([{ materialId: a.id, quantity: 6 }, { materialId: b.id, quantity: 4 }], { notes: 'two lines' });
    expect(created.status).toBe(201);
    const id = created.body.data.transferGroupId as string;
    expect(created.body.data.transferNumber).toMatch(/^WT-\d{4,}$/);
    expect(await stock(a.id)).toEqual({ source: [2, 2], destination: [6, 6] });

    const detail = (await (await getTransfer(request('GET'), byId(id))).json()).data;
    expect(detail).toMatchObject({
      transferNumber: created.body.data.transferNumber,
      sourceWarehouseName: source.name,
      destinationWarehouseName: destination.name,
      createdByName: 'Test Store',
    });
    expect(detail.lines.map((line: { quantity: number }) => line.quantity)).toEqual([6, 4]);

    const deleted = await deleteTransfer(request('DELETE'), byId(id));
    expect(deleted.status).toBe(200);
    expect(await stock(a.id)).toEqual({ source: [8, 8], destination: [0, 0] });
    expect(await stock(b.id)).toEqual({ source: [10, 10], destination: [0, 0] });
    expect(await prisma.transaction.count({ where: { companyId, materialId: { in: [a.id, b.id] } } })).toBe(0);
    expect((await getTransfer(request('GET'), byId(id))).status).toBe(404);
    expect((await deleteTransfer(request('DELETE'), byId(id))).status).toBe(404);

    const next = await transfer([{ materialId: a.id, quantity: 1 }]);
    const numberOf = (value: string) => Number(value.slice(3));
    expect(numberOf(next.body.data.transferNumber)).toBe(numberOf(created.body.data.transferNumber) + 1);
  });

  it('gives transfers made at the same moment different numbers', async () => {
    const materials = await Promise.all([1, 2, 3, 4].map(() => material(10)));
    const results = await Promise.all(materials.map((row) => transfer([{ materialId: row.id, quantity: 1 }])));
    expect(results.map((result) => result.status)).toEqual([201, 201, 201, 201]);
    expect(new Set(results.map((result) => result.body.data.transferNumber)).size).toBe(4);
  });

  it('refuses to delete a transfer whose stock has been used, and changes nothing', async () => {
    const row = await material(8);
    const created = await transfer([{ materialId: row.id, quantity: 6 }]);
    await transfer([{ materialId: row.id, quantity: 1 }], {
      sourceWarehouseId: destination.id,
      destinationWarehouseId: source.id,
    });
    const before = await stock(row.id);
    const response = await deleteTransfer(request('DELETE'), byId(created.body.data.transferGroupId));
    expect(response.status).toBe(409);
    expect((await response.json()).error).toContain('1 kg');
    expect(await stock(row.id)).toEqual(before);
  });

  it('takes back the part of a transfer that went into negative stock', async () => {
    const row = await material(8, true);
    const created = await transfer([{ materialId: row.id, quantity: 11 }]);
    expect(await stock(row.id)).toEqual({ source: [-3, 0], destination: [11, 8] });
    expect((await deleteTransfer(request('DELETE'), byId(created.body.data.transferGroupId))).status).toBe(200);
    expect(await stock(row.id)).toEqual({ source: [8, 8], destination: [0, 0] });
  });

  it('cannot be changed from goods receipt or one side at a time', async () => {
    const row = await material(8);
    const created = await transfer([{ materialId: row.id, quantity: 3 }]);
    const batch = await prisma.stockBatch.findFirstOrThrow({ where: { materialId: row.id, warehouseId: destination.id } });
    const context = { params: Promise.resolve({ receiptNumber: batch.receiptNumber! }) };
    const before = await stock(row.id);

    const responses = [
      await cancelReceipt(request('POST', { reason: 'test' }), context),
      await adjustReceipt(request('POST', { reason: 'test' }), context),
      await correctReceipt(
        request('POST', { reason: 'test', lines: [{ batchId: batch.id, quantityReceived: 1 }] }),
        context
      ),
      await deleteReceipt(request('DELETE'), context),
      await deleteTransaction(request('DELETE'), byId(created.body.data.lines[0].transferInId)),
    ];
    expect(responses.map((response) => response.status)).toEqual([409, 409, 409, 409, 409]);
    expect(await stock(row.id)).toEqual(before);
  });

  it('refuses tomorrow and the same warehouse, and accepts an earlier day', async () => {
    const row = await material(8);
    const lines = [{ materialId: row.id, quantity: 1 }];
    expect((await transfer(lines, { date: addCalendarDays(today, 1) })).status).toBe(422);
    expect((await transfer(lines, { destinationWarehouseId: source.id })).status).toBe(422);
    expect((await transfer(lines, { date: addCalendarDays(today, -3) })).status).toBe(201);
    expect(await stock(row.id)).toEqual({ source: [7, 7], destination: [1, 1] });
  });

  it('finds a transfer by number, material, either warehouse and date', async () => {
    const [a, b] = [await material(8), await material(8)];
    const day = addCalendarDays(today, -20);
    const created = await transfer([{ materialId: a.id, quantity: 1 }, { materialId: b.id, quantity: 1 }], { date: day });
    const id = created.body.data.transferGroupId as string;
    const found = async (query: Record<string, string>) => (await list(query)).items.some((item) => item.id === id);

    const byMaterial = await list({ search: b.name });
    expect(byMaterial).toMatchObject({ total: 1, items: [{ id, itemsCount: 2 }] });
    expect(await found({ search: created.body.data.transferNumber })).toBe(true);
    expect(await found({ search: destination.name })).toBe(true);
    expect(await found({ sourceWarehouseId: source.id, destinationWarehouseId: destination.id, from: day, to: day })).toBe(true);
    expect(await found({ sourceWarehouseId: destination.id })).toBe(false);
    expect(await found({ from: addCalendarDays(day, 1) })).toBe(false);
    expect(await found({ to: addCalendarDays(day, -1) })).toBe(false);
  });

  it('keeps stock put back by a delivery note edit out of the list', async () => {
    const row = await material(8);
    const result = await prisma.$transaction((tx) =>
      executeWarehouseTransferBatch(tx, companyId, { id: ctx.admin.id, name: 'Test Store' }, {
        sourceWarehouseId: source.id,
        destinationWarehouseId: destination.id,
        lines: [{ materialId: row.id, quantity: 2 }],
        internal: true,
      })
    );
    expect(result.transferNumber).toBeNull();
    expect((await list({ search: row.name })).total).toBe(0);
  });

  it('lets a viewer open but not delete', async () => {
    const row = await material(8);
    const id = (await transfer([{ materialId: row.id, quantity: 1 }])).body.data.transferGroupId as string;
    signIn(['stock.warehouse_transfer.view']);
    expect((await getTransfer(request('GET'), byId(id))).status).toBe(200);
    expect((await deleteTransfer(request('DELETE'), byId(id))).status).toBe(403);
    signIn(['transaction.stock_in']);
    expect((await getTransfer(request('GET'), byId(id))).status).toBe(403);
    signIn(['stock.warehouse_transfer.transfer']);
    expect((await deleteTransfer(request('DELETE'), byId(id))).status).toBe(200);
  });
});
