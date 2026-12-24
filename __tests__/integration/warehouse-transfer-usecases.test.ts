import 'dotenv/config';
import { auth } from '@/auth';
import { GET as transactionReport } from '@/app/api/materials/[id]/transaction-report/route';
import { GET as inventoryByWarehouse } from '@/app/api/reports/inventory-by-warehouse/route';
import { GET as supplierTraceability } from '@/app/api/reports/supplier-traceability/route';
import { GET as listBatches } from '@/app/api/stock-batches/route';
import { POST as postBatch } from '@/app/api/transactions/batch/route';
import { POST as createTransfer } from '@/app/api/transactions/warehouse-transfer/route';
import { DELETE as deleteTransfer } from '@/app/api/transactions/warehouse-transfers/[id]/route';
import { addCalendarDays } from '@/lib/documents/documentDateLimit';
import { dubaiTodayYmd } from '@/lib/hr/payroll/calendar';
import { decimalToNumberOrZero } from '@/lib/utils/decimal';
import { applyReceiptLineCorrections } from '@/lib/utils/receiptLineCorrection';
import { prisma, setupTestContext, teardownTestContext, TestContext } from './setup';

jest.mock('@/auth', () => ({
  auth: jest.fn(),
}));

const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`.toUpperCase();
const today = dubaiTodayYmd();
const daysAgo = (days: number) => addCalendarDays(today, -days);

/** What a store does over some days: receive, move, issue, move back, correct a price. */
describe('Warehouse transfer use cases', () => {
  let ctx: TestContext;
  let companyId: string;
  let jobId: string;
  let main: { id: string; name: string };
  let site: { id: string; name: string };
  let third: { id: string; name: string };

  const request = (method: string, body?: object, query = '') =>
    new Request(`http://localhost/api${query}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
  const byId = (id: string) => ({ params: Promise.resolve({ id }) });

  async function material(extra: object = {}) {
    return prisma.material.create({
      data: {
        companyId,
        name: `WTU ${unique()}`,
        unit: 'kg',
        category: 'Test',
        warehouse: main.name,
        warehouseId: main.id,
        stockType: 'Raw Material',
        externalItemName: `WTU-${unique()}`,
        currentStock: 0,
        unitCost: 1,
        ...extra,
      },
    });
  }

  async function post(body: object) {
    const response = await postBatch(request('POST', body));
    const json = await response.json();
    if (!response.ok) throw new Error(json.error);
    return json.data;
  }

  async function receive(materialId: string, quantity: number, unitCost: number, date: string, supplier = 'WTU Supplier') {
    const receiptNumber = `GRN-${unique()}`;
    const { id: supplierId } =
      (await prisma.supplier.findFirst({ where: { companyId, name: supplier } })) ??
      (await prisma.supplier.create({ data: { companyId, name: supplier } }));
    await post({
      type: 'STOCK_IN',
      receiptNumber,
      supplier,
      supplierId,
      supplierInvoiceNumber: `INV-${unique()}`,
      date,
      lines: [{ materialId, quantity, unitCost, warehouseId: main.id }],
    });
    return receiptNumber;
  }

  const issue = (materialId: string, quantity: number, warehouseId: string) =>
    post({ type: 'STOCK_OUT', jobId, date: today, lines: [{ materialId, quantity, warehouseId }] });

  async function transfer(
    from: { id: string },
    to: { id: string },
    materialId: string,
    quantity: number,
    extra: { date?: string; quantityUomId?: string } = {}
  ) {
    const response = await createTransfer(
      request('POST', {
        sourceWarehouseId: from.id,
        destinationWarehouseId: to.id,
        date: extra.date ?? today,
        lines: [{ materialId, quantity, quantityUomId: extra.quantityUomId }],
      })
    );
    const json = await response.json();
    return { status: response.status, error: json.error as string | undefined, ...json.data } as {
      status: number;
      error?: string;
      transferGroupId: string;
      transferNumber: string;
    };
  }

  /** Every place that says how much stock there is must say the same. Returns quantity and value per warehouse. */
  async function stock(materialId: string) {
    const row = await prisma.material.findUniqueOrThrow({ where: { id: materialId } });
    const balances = await prisma.materialWarehouseStock.findMany({ where: { materialId } });
    const batches = await prisma.stockBatch.findMany({ where: { materialId } });
    const at = (id: string) => {
      const balance = decimalToNumberOrZero(balances.find((entry) => entry.warehouseId === id)?.currentStock);
      const here = batches.filter((batch) => batch.warehouseId === id);
      const layered = here.reduce((sum, batch) => sum + decimalToNumberOrZero(batch.quantityAvailable), 0);
      expect(layered).toBeCloseTo(balance, 3);
      const value = here.reduce(
        (sum, batch) => sum + decimalToNumberOrZero(batch.quantityAvailable) * decimalToNumberOrZero(batch.unitCost),
        0
      );
      return [Number(balance.toFixed(3)), Number(value.toFixed(2))];
    };
    const result = { main: at(main.id), site: at(site.id), third: at(third.id) };
    expect(decimalToNumberOrZero(row.currentStock)).toBeCloseTo(result.main[0]! + result.site[0]! + result.third[0]!, 3);
    return result;
  }

  async function correctPrice(receiptNumber: string, unitCost: number) {
    const batch = await prisma.stockBatch.findFirstOrThrow({ where: { companyId, receiptNumber } });
    await prisma.$transaction((tx) =>
      applyReceiptLineCorrections({
        tx,
        companyId,
        receiptNumber,
        reason: 'Supplier bill price was wrong',
        lines: [{ batchId: batch.id, unitCost }],
        actor: { id: ctx.admin.id, name: 'Test Store', isSuperAdmin: true },
      })
    );
  }

  beforeAll(async () => {
    ctx = await setupTestContext();
    companyId = ctx.amfgiCompany.id;
    (auth as unknown as jest.Mock).mockResolvedValue({
      user: { id: ctx.admin.id, name: 'Test Store', email: ctx.admin.email, isSuperAdmin: true, permissions: [], activeCompanyId: companyId },
    });
    const warehouse = (name: string) => prisma.warehouse.create({ data: { companyId, name: `${name} ${unique()}` } });
    [main, site, third] = [await warehouse('Main'), await warehouse('Site'), await warehouse('Third')];
    const customer = await prisma.customer.create({ data: { companyId, name: `WTU Customer ${unique()}` } });
    const job = await prisma.job.create({
      data: { companyId, jobNumber: `WTU-${unique()}`, customerId: customer.id, status: 'ACTIVE', createdBy: ctx.admin.id },
    });
    jobId = job.id;
  });

  afterAll(async () => {
    // Receipts post supplier bills, which the shared teardown does not clear.
    await prisma.supplierBill.deleteMany({ where: { companyId } });
    await prisma.journalEntry.deleteMany({ where: { companyId } });
    await prisma.ledgerAccount.updateMany({ where: { companyId }, data: { supplierId: null, customerId: null } });
    await prisma.company.updateMany({ where: { id: companyId }, data: { stockFallbackWarehouseId: null } });
    await teardownTestContext();
    await prisma.$disconnect();
    (auth as unknown as jest.Mock).mockReset();
  });

  it('keeps stock and value right through receive, move, issue, move back and delete', async () => {
    const row = await material();
    await receive(row.id, 100, 10, daysAgo(10));
    await receive(row.id, 50, 12, daysAgo(5));
    const first = await transfer(main, site, row.id, 120);
    expect(await stock(row.id)).toEqual({ main: [30, 360], site: [120, 1240], third: [0, 0] });

    await issue(row.id, 70, site.id);
    const issued = await prisma.transaction.findFirstOrThrow({ where: { materialId: row.id, type: 'STOCK_OUT' } });
    expect(decimalToNumberOrZero(issued.totalCost)).toBeCloseTo(700, 2);
    expect(await stock(row.id)).toEqual({ main: [30, 360], site: [50, 540], third: [0, 0] });

    const back = await transfer(site, main, row.id, 50);
    expect(await stock(row.id)).toEqual({ main: [80, 900], site: [0, 0], third: [0, 0] });

    expect((await deleteTransfer(request('DELETE'), byId(first.transferGroupId))).status).toBe(409);
    expect((await deleteTransfer(request('DELETE'), byId(back.transferGroupId))).status).toBe(200);
    expect(await stock(row.id)).toEqual({ main: [30, 360], site: [50, 540], third: [0, 0] });
  });

  it('carries a corrected receipt price to stock that was moved, and to what was issued from there', async () => {
    const row = await material();
    const receiptNumber = await receive(row.id, 100, 10, daysAgo(10));
    await transfer(main, site, row.id, 60);
    await transfer(site, third, row.id, 25);
    await issue(row.id, 20, site.id);
    await issue(row.id, 5, third.id);

    await correctPrice(receiptNumber, 11);

    expect(await stock(row.id)).toEqual({ main: [40, 440], site: [15, 165], third: [20, 220] });
    const rows = await prisma.transaction.findMany({ where: { materialId: row.id }, orderBy: { createdAt: 'asc' } });
    for (const entry of rows) {
      expect(decimalToNumberOrZero(entry.totalCost)).toBeCloseTo(decimalToNumberOrZero(entry.quantity) * 11, 2);
      expect(decimalToNumberOrZero(entry.averageCost)).toBeCloseTo(11, 4);
    }
  });

  it('corrects only the layer that came from the corrected receipt', async () => {
    const row = await material();
    const cheap = await receive(row.id, 10, 10, daysAgo(10));
    await receive(row.id, 10, 10, daysAgo(5));
    await transfer(main, site, row.id, 20);
    await correctPrice(cheap, 13);
    expect(await stock(row.id)).toEqual({ main: [0, 0], site: [20, 230], third: [0, 0] });
  });

  it('moves everything when the unit does not divide evenly', async () => {
    const row = await material();
    const units = await Promise.all(['kg', 'cup'].map((name) => prisma.unit.create({ data: { companyId, name: `${name}-${unique()}` } })));
    const base = await prisma.materialUom.create({
      data: { companyId, materialId: row.id, unitId: units[0]!.id, isBase: true, factorToParent: 1 },
    });
    const cup = await prisma.materialUom.create({
      data: { companyId, materialId: row.id, unitId: units[1]!.id, isBase: false, parentUomId: base.id, factorToParent: 0.1 },
    });
    await receive(row.id, 0.3, 10, daysAgo(2));
    expect(await transfer(main, site, row.id, 3, { quantityUomId: cup.id })).toMatchObject({ status: 201 });
    expect(await stock(row.id)).toEqual({ main: [0, 0], site: [0.3, 3], third: [0, 0] });

    const tooSmall = await transfer(site, main, row.id, 0.004, { quantityUomId: cup.id });
    expect(tooSmall.status).toBe(400);
    expect(await stock(row.id)).toEqual({ main: [0, 0], site: [0.3, 3], third: [0, 0] });
  });

  it('moves old stock that has a balance but no layers, as dispatch does', async () => {
    const row = await material({ currentStock: 40, unitCost: 7 });
    await prisma.materialWarehouseStock.create({
      data: { companyId, materialId: row.id, warehouseId: main.id, currentStock: 40 },
    });
    expect(await transfer(main, site, row.id, 15)).toMatchObject({ status: 201 });
    expect(await stock(row.id)).toEqual({ main: [25, 175], site: [15, 105], third: [0, 0] });
  });

  it('refuses a date on which the warehouse did not have the stock', async () => {
    const row = await material();
    await receive(row.id, 100, 10, daysAgo(4));
    const early = await transfer(main, site, row.id, 50, { date: daysAgo(9) });
    expect(early.status).toBe(400);
    expect(early.error).toContain('had only 0 kg');
    expect(await stock(row.id)).toEqual({ main: [100, 1000], site: [0, 0], third: [0, 0] });
    expect(await transfer(main, site, row.id, 50, { date: daysAgo(4) })).toMatchObject({ status: 201 });
    // It reached the site four days ago, so it cannot leave there before that.
    expect((await transfer(site, third, row.id, 10, { date: daysAgo(5) })).status).toBe(400);
    expect(await transfer(site, third, row.id, 10, { date: daysAgo(3) })).toMatchObject({ status: 201 });

    // 50 left. 45 went out two days ago and 60 came yesterday, so three days ago only 5 were free.
    await post({ type: 'STOCK_OUT', jobId, date: daysAgo(2), lines: [{ materialId: row.id, quantity: 45, warehouseId: main.id }] });
    await receive(row.id, 60, 10, daysAgo(1));
    const between = await transfer(main, site, row.id, 6, { date: daysAgo(3) });
    expect(between.status).toBe(400);
    expect(between.error).toContain('had only 5 kg');
    expect(await transfer(main, site, row.id, 5, { date: daysAgo(3) })).toMatchObject({ status: 201 });
    expect(await transfer(main, site, row.id, 60)).toMatchObject({ status: 201 });
  });

  it('lets old stock with no receipt, and materials that may go negative, take a past date', async () => {
    const old = await material({ currentStock: 40, unitCost: 7 });
    await prisma.materialWarehouseStock.create({
      data: { companyId, materialId: old.id, warehouseId: main.id, currentStock: 40 },
    });
    expect(await transfer(main, site, old.id, 40, { date: daysAgo(30) })).toMatchObject({ status: 201 });
    const negative = await material({ allowNegativeConsumption: true });
    await receive(negative.id, 10, 5, daysAgo(1));
    expect(await transfer(main, site, negative.id, 5, { date: daysAgo(8) })).toMatchObject({ status: 201 });
  });

  it('is not taken for a purchase in the reports', async () => {
    const row = await material();
    const receiptNumber = await receive(row.id, 100, 10, daysAgo(10), 'Old Price Supplier');
    await receive(row.id, 100, 14, daysAgo(5), 'New Price Supplier');
    const made = await transfer(main, site, row.id, 30);

    const query = `?search=${encodeURIComponent(row.name)}`;
    const inventory = async (extra = '') => {
      const json = await (await inventoryByWarehouse(request('GET', undefined, `${query}${extra}`))).json();
      return json.data.rows.find((entry: { materialId: string }) => entry.materialId === row.id);
    };
    expect((await inventory()).lastPurchasePrice).toBe(14);
    const yesterday = await inventory(`&asOf=${daysAgo(1)}`);
    expect(yesterday.lastPurchasePrice).toBe(14);
    expect(yesterday.qtyByWarehouseId[main.id]).toBe(200);
    expect(yesterday.qtyByWarehouseId[site.id] ?? 0).toBe(0);

    const batches = await (await listBatches(request('GET', undefined, `${query}&limit=50`))).json();
    const moved = batches.data.items.find((entry: { warehouseId: string }) => entry.warehouseId === site.id);
    expect(moved).toMatchObject({ warehouseTransfer: { id: made.transferGroupId, transferNumber: made.transferNumber } });

    const trace = await (await supplierTraceability()).json();
    const traced = trace.data.rows.find(
      (entry: { materialId: string; warehouseId: string }) => entry.materialId === row.id && entry.warehouseId === site.id
    );
    expect(traced).toMatchObject({
      supplierName: 'Old Price Supplier',
      receiptNumber,
      warehouseTransfer: { transferNumber: made.transferNumber },
    });

    const report = await (await transactionReport(request('GET'), byId(row.id))).json();
    const entries = report.data.rows.filter((entry: { kind: string }) => entry.kind === 'transfer');
    expect(entries.map((entry: { href: string }) => entry.href)).toEqual(
      Array(entries.length).fill(`/stock/warehouse-transfers/${made.transferGroupId}`)
    );
    expect(entries).toHaveLength(2);
    expect(entries.map((entry: { kindLabel: string }) => entry.kindLabel).sort()).toEqual(['Transfer in', 'Transfer out']);
  });
});
