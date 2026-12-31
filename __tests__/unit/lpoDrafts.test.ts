import { Prisma } from '@prisma/client';

const mockDb = {
  company: { findUnique: jest.fn(), findUniqueOrThrow: jest.fn() },
  supplier: { findMany: jest.fn(), findFirst: jest.fn() },
  material: { findMany: jest.fn() },
  materialUom: { findMany: jest.fn() },
  stockBatch: { findMany: jest.fn() },
  transactionBatch: { findMany: jest.fn() },
  localPurchaseOrder: { findMany: jest.fn(), findFirst: jest.fn(), create: jest.fn(), updateMany: jest.fn() },
  localPurchaseOrderLine: { findMany: jest.fn(), createMany: jest.fn(), create: jest.fn() },
  $queryRaw: jest.fn(),
  $transaction: jest.fn(),
};
jest.mock('@/lib/db/prisma', () => ({ prisma: mockDb }));

import { createLpoDrafts, loadLpoSupplierOptions, loadMaterialOrderStatus } from '@/lib/stock/lpoDrafts';
import { listOpenLocalPurchaseOrders, readLpoStatusFilter, updateLocalPurchaseOrder } from '@/lib/stock/localPurchaseOrderService';
import { emptyLpoDocument } from '@/lib/stock/lpoDocument';
import { addItemsToSheet, draftLines } from '@/lib/stock/lpoDraftSheet';

const dec = (value: number) => new Prisma.Decimal(value);
const uoms = [
  { id: 'kg', materialId: 'resin', unit: { name: 'kg' }, parentUomId: null, factorToParent: 1, isBase: true },
  { id: 'drum', materialId: 'resin', unit: { name: 'drum' }, parentUomId: 'kg', factorToParent: 25, isBase: false },
];
const materials = [
  { id: 'resin', name: 'Resin', unit: 'kg', warehouseId: 'w1', materialUoms: uoms },
  { id: 'wax', name: 'Wax', unit: 'kg', warehouseId: 'w1', materialUoms: [] },
];
const company = { id: 'co', name: 'Test Co', address: null, phone: null, email: null, letterheadUrl: null, operationalSettings: null, vatPercent: dec(5) };
const supplier = (id: string, isActive = true) => ({
  id, name: id.toUpperCase(), isActive, address: null, city: null, country: null, contactPerson: null, phone: null, email: null, trnNumber: null,
});

function sheet(items: Array<{ materialId: string; quantity: number | null; unitPrice: number | null }>) {
  const result = addItemsToSheet(
    emptyLpoDocument({ date: '2026-12-30' }),
    items.map((item) => ({ ...item, name: item.materialId, quantityUomId: '', unit: 'kg', warehouseId: 'w1' })),
  );
  if ('problem' in result) throw new Error(result.problem);
  return result.document;
}

function draftRow(document: unknown, over: Record<string, unknown> = {}) {
  return {
    id: 'd1', companyId: 'co', isDraft: true, lpoNumber: null, supplierId: 'a', supplier: supplier('a'), company, lines: [],
    orderDate: new Date('2026-12-30'), expectedDate: null, notes: null, includeTax: true, taxAmount: null, document, updatedAt: new Date('2026-12-30T08:00:00Z'), ...over,
  };
}

beforeEach(() => {
  jest.resetAllMocks();
  for (const model of Object.values(mockDb)) {
    if (typeof model === 'object' && 'findMany' in model) model.findMany.mockResolvedValue([]);
  }
  mockDb.company.findUnique.mockResolvedValue(company);
  mockDb.company.findUniqueOrThrow.mockResolvedValue(company);
  mockDb.supplier.findMany.mockResolvedValue([supplier('a'), supplier('b')]);
  mockDb.material.findMany.mockResolvedValue(materials);
  mockDb.materialUom.findMany.mockResolvedValue(uoms);
  mockDb.$queryRaw.mockResolvedValue([]);
  mockDb.$transaction.mockImplementation((work: (tx: typeof mockDb) => unknown) => work(mockDb));
  mockDb.localPurchaseOrder.create.mockImplementation(async ({ data }: { data: { supplierId: string } }) => ({ id: `new-${data.supplierId}` }));
  mockDb.localPurchaseOrder.updateMany.mockResolvedValue({ count: 1 });
});

describe('createLpoDrafts', () => {
  it('makes one draft without a number for each supplier', async () => {
    const result = await createLpoDrafts('co', {
      groups: [
        { supplierId: 'a', items: [{ materialId: 'resin', quantityUomId: 'drum', quantity: 3, unitPrice: 75 }] },
        { supplierId: 'b', items: [{ materialId: 'wax' }] },
      ],
    });
    expect(result).toEqual({ ids: ['new-a', 'new-b'], created: 2, updated: 0 });
    const [first, second] = mockDb.localPurchaseOrder.create.mock.calls.map(([args]) => args.data);
    expect(first).toMatchObject({ isDraft: true, supplierId: 'a', includeTax: true });
    expect(first).not.toHaveProperty('lpoNumber');
    expect(draftLines(first.document)).toMatchObject([{ materialId: 'resin', unit: 'drum', quantityUomId: 'drum', quantity: 3, unitPrice: 75 }]);
    // 3 x 75 with 5% VAT.
    expect(first.document.amountWords).toMatch(/Two Hundred.*Thirty.*Six.*Twenty.*Five Fils/i);
    expect(draftLines(second.document)).toMatchObject([{ materialId: 'wax', quantity: null, unitPrice: null }]);
  });

  it('adds to a draft of the same supplier', async () => {
    mockDb.localPurchaseOrder.findMany.mockResolvedValue([draftRow(sheet([{ materialId: 'wax', quantity: 10, unitPrice: 2 }]))]);
    const result = await createLpoDrafts('co', { groups: [{ supplierId: 'a', draftId: 'd1', items: [{ materialId: 'wax', quantity: 5, unitPrice: 2 }] }] });
    expect(result).toEqual({ ids: ['d1'], created: 0, updated: 1 });
    const [args] = mockDb.localPurchaseOrder.updateMany.mock.calls[0];
    expect(args.where).toMatchObject({ id: 'd1', isDraft: true, updatedAt: new Date('2026-12-30T08:00:00Z') });
    expect(draftLines(args.data.document)).toMatchObject([{ materialId: 'wax', quantity: 15 }]);
  });

  it('refuses a draft of another supplier, one that was just changed, and a removed unit', async () => {
    const items = [{ materialId: 'wax', quantity: 5 }];
    mockDb.localPurchaseOrder.findMany.mockResolvedValue([draftRow(sheet([]))]);
    await expect(createLpoDrafts('co', { groups: [{ supplierId: 'b', draftId: 'd1', items }] })).rejects.toMatchObject({ status: 409 });
    mockDb.localPurchaseOrder.updateMany.mockResolvedValue({ count: 0 });
    await expect(createLpoDrafts('co', { groups: [{ supplierId: 'a', draftId: 'd1', items }] })).rejects.toMatchObject({ status: 409 });
    await expect(createLpoDrafts('co', { groups: [{ supplierId: 'a', items: [{ materialId: 'resin', quantityUomId: 'gone' }] }] })).rejects.toThrow('this unit was removed');
    expect(mockDb.localPurchaseOrder.create).not.toHaveBeenCalled();
  });

  it('refuses an inactive supplier', async () => {
    mockDb.supplier.findMany.mockResolvedValue([supplier('a', false)]);
    await expect(createLpoDrafts('co', { groups: [{ supplierId: 'a', items: [{ materialId: 'wax' }] }] })).rejects.toThrow('Choose a supplier');
  });
});

describe('loadMaterialOrderStatus', () => {
  it('counts what is still due on submitted LPOs in the base unit, and lists drafts apart', async () => {
    const lines = [
      { materialId: 'resin', quantity: dec(4), quantityUomId: 'drum' },
      { materialId: 'wax', quantity: dec(10), quantityUomId: null },
    ];
    mockDb.localPurchaseOrder.findMany.mockImplementation(async ({ where }: { where: { isDraft: boolean } }) =>
      where.isDraft
        ? [{ id: 'd1', supplierId: 'a', createdAt: new Date('2026-12-30'), document: sheet([{ materialId: 'wax', quantity: 1, unitPrice: 1 }]) }]
        : [
            { id: 'o1', lpoNumber: 'LPO-1', lines },
            { id: 'o2', lpoNumber: 'LPO-2', lines: [{ materialId: 'resin', quantity: dec(20), quantityUomId: null }] },
          ]);
    mockDb.localPurchaseOrderLine.findMany.mockResolvedValue([
      { localPurchaseOrderId: 'o1', materialId: 'resin', quantityUomId: 'drum' },
      { localPurchaseOrderId: 'o1', materialId: 'wax', quantityUomId: null },
      { localPurchaseOrderId: 'o2', materialId: 'resin', quantityUomId: null },
    ]);
    // One drum and all the wax came in on the first LPO.
    mockDb.$queryRaw.mockResolvedValue([
      { lpoId: 'o1', materialId: 'resin', quantityReceived: dec(25), notes: null, receiptNumber: 'GR-1', meta: null },
      { lpoId: 'o1', materialId: 'wax', quantityReceived: dec(10), notes: null, receiptNumber: 'GR-1', meta: null },
    ]);
    const status = await loadMaterialOrderStatus('co');
    expect(status.onOrder).toEqual({ resin: { quantity: 95, lpoNumbers: ['LPO-1', 'LPO-2'] } });
    expect(status.drafts).toMatchObject([{ id: 'd1', supplierId: 'a', materialIds: ['wax'] }]);
  });
});

describe('loadLpoSupplierOptions', () => {
  const receipt = (id: string, supplierId: string, day: string, price: number, uomId: string | null = null) => ({
    id, materialId: 'resin', receiptNumber: `GR-${id}`, warehouseId: 'w1', unitCost: dec(uomId ? price / 25 : price), quantityReceived: dec(50),
    supplier: null, supplierId, receivedDate: new Date(day), createdAt: new Date(day), notes: null,
    meta: { receiptLine: { displayQuantity: 2, displayUnitCost: price, ...(uomId ? { quantityUomId: uomId } : {}) } },
    warehouse: { name: 'Main' }, supplierRef: { name: supplierId.toUpperCase() },
  });

  it('puts the latest supplier first, with the price of one base unit', async () => {
    mockDb.stockBatch.findMany.mockResolvedValue([receipt('1', 'a', '2026-12-10', 75, 'drum'), receipt('2', 'b', '2026-12-01', 4)]);
    const { resin } = await loadLpoSupplierOptions('co', ['resin']);
    expect(resin.map((row) => [row.supplierId, row.lastPrice, row.lastUnit, row.basePrice])).toEqual([['a', 75, 'drum', 3], ['b', 4, null, 4]]);
  });

  it('uses a submitted LPO that is later than the last receipt, and leaves out inactive suppliers', async () => {
    mockDb.stockBatch.findMany.mockResolvedValue([receipt('1', 'a', '2026-12-10', 3), receipt('2', 'b', '2026-12-01', 4), receipt('3', 'c', '2026-12-20', 1)]);
    const line = (supplierId: string, day: string, unitCost: number) => ({
      materialId: 'resin', quantity: dec(2), quantityUomId: 'drum', unitCost: dec(unitCost), material: { unit: 'kg' }, quantityUom: { unit: { name: 'drum' } },
      localPurchaseOrder: { orderDate: new Date(day), supplierId, supplier: { name: supplierId.toUpperCase() } },
    });
    mockDb.localPurchaseOrderLine.findMany.mockResolvedValue([line('b', '2026-12-15', 125), line('b', '2026-12-12', 999), line('a', '2026-12-05', 999)]);
    const { resin } = await loadLpoSupplierOptions('co', ['resin']);
    expect(mockDb.localPurchaseOrderLine.findMany.mock.calls[0][0].where.localPurchaseOrder).toEqual({ isDraft: false });
    expect(resin.map((row) => [row.supplierId, row.basePrice])).toEqual([['b', 5], ['a', 3]]);
  });
});

describe('a draft LPO', () => {
  const input = (document: unknown, more: Record<string, unknown> = {}) =>
    ({ supplierId: 'a', orderDate: '2026-12-30', lines: [], document, ...more }) as Parameters<typeof updateLocalPurchaseOrder>[2];

  beforeEach(() => mockDb.supplier.findFirst.mockResolvedValue({ id: 'a' }));

  it('is listed without a number, with the totals of its sheet', async () => {
    mockDb.localPurchaseOrder.findMany.mockResolvedValue([draftRow(sheet([{ materialId: 'wax', quantity: 10, unitPrice: 2.5 }, { materialId: 'resin', quantity: null, unitPrice: 9 }]))]);
    const [row] = await listOpenLocalPurchaseOrders('co', '', 'draft');
    expect(mockDb.localPurchaseOrder.findMany.mock.calls[0][0].where).toMatchObject({ isDraft: true });
    expect(row).toMatchObject({ isDraft: true, status: 'draft', lpoNumber: '', lineCount: 2, subtotal: 25, taxAmount: 1.25, total: 26.25, filled: false });
    await listOpenLocalPurchaseOrders('co');
    expect(mockDb.localPurchaseOrder.findMany.mock.calls[1][0].where).toMatchObject({ isDraft: false });
    expect(['draft', 'all', 'x', null].map(readLpoStatusFilter)).toEqual(['draft', 'all', 'unprocessed', 'unprocessed']);
  });

  it('is saved unfinished, without a number or lines', async () => {
    const document = sheet([{ materialId: 'wax', quantity: null, unitPrice: null }]);
    mockDb.localPurchaseOrder.findFirst.mockResolvedValue(draftRow(document));
    await updateLocalPurchaseOrder('co', 'd1', input(document));
    const [args] = mockDb.localPurchaseOrder.updateMany.mock.calls[0];
    expect(args.where).toEqual({ id: 'd1', companyId: 'co', isDraft: true });
    expect(args.data).not.toHaveProperty('isDraft');
    expect(args.data).not.toHaveProperty('lpoNumber');
    expect(mockDb.$transaction).not.toHaveBeenCalled();
  });

  it('is not submitted while something is missing on it', async () => {
    const document = sheet([{ materialId: 'wax', quantity: null, unitPrice: null }]);
    mockDb.localPurchaseOrder.findFirst.mockResolvedValue(draftRow(document));
    await expect(updateLocalPurchaseOrder('co', 'd1', input(document, { submit: true, lpoNumber: 'LPO-9' }))).rejects.toThrow('enter a quantity');
    expect(mockDb.localPurchaseOrder.updateMany).not.toHaveBeenCalled();
  });

  it('gets its number, VAT and lines at Submit', async () => {
    const document = sheet([{ materialId: 'wax', quantity: 10, unitPrice: 2.5 }]);
    mockDb.localPurchaseOrder.findFirst.mockImplementation(async ({ where }: { where: { lpoNumber?: unknown } }) => (where.lpoNumber ? null : draftRow(document)));
    await updateLocalPurchaseOrder('co', 'd1', input(document, { submit: true, lpoNumber: ' LPO-9 ' }));
    const [args] = mockDb.localPurchaseOrder.updateMany.mock.calls[0];
    expect(args.data).toMatchObject({ isDraft: false, lpoNumber: 'LPO-9', includeTax: true });
    expect(Number(args.data.taxAmount)).toBe(1.25);
    const written = [...mockDb.localPurchaseOrderLine.createMany.mock.calls, ...mockDb.localPurchaseOrderLine.create.mock.calls].flatMap(([call]) => call.data);
    expect(written).toHaveLength(1);
    expect(written[0]).toMatchObject({ materialId: 'wax', warehouseId: 'w1' });
  });

  it('cannot take a number in use, or be submitted twice', async () => {
    const document = sheet([{ materialId: 'wax', quantity: 10, unitPrice: 2.5 }]);
    mockDb.localPurchaseOrder.findFirst.mockResolvedValue(draftRow(document));
    await expect(updateLocalPurchaseOrder('co', 'd1', input(document, { submit: true, lpoNumber: 'LPO-9' }))).rejects.toThrow('already used');
    mockDb.localPurchaseOrder.findFirst.mockImplementation(async ({ where }: { where: { lpoNumber?: unknown } }) => (where.lpoNumber ? null : draftRow(document)));
    mockDb.localPurchaseOrder.updateMany.mockResolvedValue({ count: 0 });
    await expect(updateLocalPurchaseOrder('co', 'd1', input(document, { submit: true, lpoNumber: 'LPO-9' }))).rejects.toMatchObject({ status: 409 });
  });
});
