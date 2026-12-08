import 'dotenv/config';
import { auth } from '@/auth';
import { POST as createMaterial } from '@/app/api/materials/route';
import { GET as getSupplierLog } from '@/app/api/materials/[id]/supplier-log/route';
import { buildReceiptCancellationNotes } from '@/lib/utils/receiptCancellation';
import { prisma, setupTestContext, teardownTestContext, TestContext } from './setup';

jest.mock('@/auth', () => ({
  auth: jest.fn(),
}));

type Supply = {
  receiptNumber: string;
  warehouseName: string | null;
  receivedDate: string;
  price: number;
};

type SupplierRow = {
  supplierId: string | null;
  supplierName: string;
  lastSuppliedAt: string;
  lastPrice: number;
  supplies: Supply[];
};

const token = Date.now().toString(36).toUpperCase();

function request(url: string, method: string, body?: unknown) {
  return new Request(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function readData<T>(response: Response): Promise<T> {
  const json = (await response.json()) as { data?: T; error?: string };
  if (!response.ok) {
    throw new Error(json.error || `Request failed (${response.status})`);
  }
  return json.data as T;
}

describe('Supplier log with dummy goods receipts', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await setupTestContext();
    (auth as unknown as jest.Mock).mockResolvedValue({
      user: {
        id: ctx.admin.id,
        name: 'Supplier Log Tester',
        email: ctx.admin.email,
        isSuperAdmin: true,
        permissions: ['material.view', 'material.create'],
        activeCompanyId: ctx.amfgiCompany.id,
      },
    });
  });

  afterAll(async () => {
    await prisma.deliveryNote.deleteMany({ where: { companyId: ctx.amfgiCompany.id } });
    await teardownTestContext();
    await prisma.$disconnect();
    (auth as unknown as jest.Mock).mockReset();
  });

  it('lists real suppliers newest first and keeps only the latest five receipts in the modal', async () => {
    const companyId = ctx.amfgiCompany.id;
    const warehouseName = `Supplier Log A ${token}`;
    const created = await readData<{ id: string }>(
      await createMaterial(
        request('http://localhost/api/materials', 'POST', {
          name: `Supplier Log Resin ${token}`,
          unit: 'kg',
          stockType: 'Raw Material',
          category: `Supplier Log Cat ${token}`,
          warehouse: warehouseName,
          unitCost: 4,
          assemblyUseDynamicCost: false,
        })
      )
    );

    const warehouseA = await prisma.warehouse.findFirstOrThrow({
      where: { companyId, name: warehouseName },
    });
    const warehouseB = await prisma.warehouse.create({
      data: {
        companyId,
        name: `Supplier Log B ${token}`,
        isActive: true,
      },
    });

    const supplierNames = ['Alpha Supply', 'Bravo Supply', 'Charlie Supply', 'Delta Supply', 'Echo Supply', 'Foxtrot Supply'];
    const suppliers = await Promise.all(
      supplierNames.map((name) =>
        prisma.supplier.create({
          data: { companyId, name: `${name} ${token}` },
        })
      )
    );
    const [alpha, bravo, charlie, delta, echo, foxtrot] = suppliers;

    let batchSeq = 0;
    async function addBatch(input: {
      receiptNumber: string | null;
      supplierName: string | null;
      supplierId?: string | null;
      warehouseId?: string | null;
      unitCost: number;
      receivedDate: string;
      createdAt: string;
      notes?: string | null;
      quantityAvailable?: number;
    }) {
      batchSeq += 1;
      return prisma.stockBatch.create({
        data: {
          companyId,
          materialId: created.id,
          warehouseId: input.warehouseId === undefined ? warehouseA.id : input.warehouseId,
          batchNumber: `SLOG-${token}-${batchSeq}`,
          receiptNumber: input.receiptNumber,
          quantityReceived: 5,
          quantityAvailable: input.quantityAvailable ?? 5,
          unitCost: input.unitCost,
          totalCost: 5 * input.unitCost,
          supplier: input.supplierName,
          supplierId: input.supplierId ?? null,
          receivedDate: new Date(input.receivedDate),
          createdAt: new Date(input.createdAt),
          notes: input.notes ?? null,
        },
      });
    }

    await addBatch({
      receiptNumber: `A10-${token}`,
      supplierName: `Alpha Supply ${token}`,
      supplierId: alpha.id,
      warehouseId: warehouseA.id,
      unitCost: 8,
      receivedDate: '2026-12-10T00:00:00.000Z',
      createdAt: '2026-12-10T09:00:00.000Z',
    });
    await addBatch({
      receiptNumber: `A10-${token}`,
      supplierName: `Alpha Supply ${token}`,
      supplierId: alpha.id,
      warehouseId: warehouseA.id,
      unitCost: 8,
      receivedDate: '2026-12-10T00:00:00.000Z',
      createdAt: '2026-12-10T08:00:00.000Z',
    });
    await addBatch({
      receiptNumber: `A10-${token}`,
      supplierName: `Alpha Supply ${token}`,
      supplierId: alpha.id,
      warehouseId: warehouseB.id,
      unitCost: 7,
      receivedDate: '2026-12-10T00:00:00.000Z',
      createdAt: '2026-12-10T08:30:00.000Z',
    });
    for (const [receipt, day, cost] of [
      [`A9-${token}`, '09', 6],
      [`A8-${token}`, '08', 5],
      [`A7-${token}`, '07', 4],
      [`A6-${token}`, '06', 3],
      [`A1-${token}`, '01', 2],
    ] as const) {
      await addBatch({
        receiptNumber: receipt,
        supplierName: `Alpha Supply ${token}`,
        supplierId: alpha.id,
        unitCost: cost,
        receivedDate: `2026-12-${day}T00:00:00.000Z`,
        createdAt: `2026-12-${day}T08:00:00.000Z`,
        quantityAvailable: receipt.startsWith('A1-') ? 0 : 5,
      });
    }
    await addBatch({
      receiptNumber: `A5-${token}`,
      supplierName: `  alpha supply ${token}  `,
      supplierId: null,
      unitCost: 9,
      receivedDate: '2026-12-05T00:00:00.000Z',
      createdAt: '2026-12-05T08:00:00.000Z',
    });

    await addBatch({
      receiptNumber: `B-KEEP-${token}`,
      supplierName: `Bravo Supply ${token}`,
      supplierId: bravo.id,
      unitCost: 3,
      receivedDate: '2026-12-04T00:00:00.000Z',
      createdAt: '2026-12-04T08:00:00.000Z',
    });
    await addBatch({
      receiptNumber: `B-CANCEL-${token}`,
      supplierName: `Bravo Supply ${token}`,
      supplierId: bravo.id,
      unitCost: 99,
      receivedDate: '2026-12-12T00:00:00.000Z',
      createdAt: '2026-12-12T08:00:00.000Z',
      notes: buildReceiptCancellationNotes(null, '2026-12-12T10:00:00.000Z', 'wrong'),
    });

    await addBatch({
      receiptNumber: `C-ZERO-${token}`,
      supplierName: `Charlie Supply ${token}`,
      supplierId: charlie.id,
      unitCost: 11,
      receivedDate: '2026-12-03T00:00:00.000Z',
      createdAt: '2026-12-03T08:00:00.000Z',
      quantityAvailable: 0,
    });
    await addBatch({
      receiptNumber: `D-ADJ-${token}`,
      supplierName: `Delta Supply ${token}`,
      supplierId: delta.id,
      unitCost: 12,
      receivedDate: '2026-12-02T00:00:00.000Z',
      createdAt: '2026-12-02T08:00:00.000Z',
      notes: '[RECEIPT_ADJUSTED_AT:2026-12-02T11:00:00.000Z]',
    });
    await addBatch({
      receiptNumber: `XFER-2026/${token.slice(0, 4)}`,
      supplierName: `Echo Supply ${token}`,
      supplierId: echo.id,
      unitCost: 13,
      receivedDate: '2026-11-20T00:00:00.000Z',
      createdAt: '2026-11-20T08:00:00.000Z',
    });
    await addBatch({
      receiptNumber: `F-BLANK-WH-${token}`,
      supplierName: `Foxtrot Supply ${token}`,
      supplierId: foxtrot.id,
      warehouseId: null,
      unitCost: 14,
      receivedDate: '2026-11-10T00:00:00.000Z',
      createdAt: '2026-11-10T08:00:00.000Z',
    });

    await addBatch({
      receiptNumber: null,
      supplierName: 'Opening balance',
      unitCost: 1,
      receivedDate: '2020-01-01T00:00:00.000Z',
      createdAt: '2020-01-01T00:00:00.000Z',
    });
    await addBatch({
      receiptNumber: `GRN-OPEN-${token}`,
      supplierName: 'Opening Balance',
      unitCost: 1,
      receivedDate: '2020-01-02T00:00:00.000Z',
      createdAt: '2020-01-02T00:00:00.000Z',
    });
    await addBatch({
      receiptNumber: 'WH-XFER-ABCDEF12',
      supplierName: `Alpha Supply ${token}`,
      supplierId: alpha.id,
      unitCost: 50,
      receivedDate: '2026-12-11T00:00:00.000Z',
      createdAt: '2026-12-11T08:00:00.000Z',
    });
    await addBatch({
      receiptNumber: 'XFER-ABCD1234',
      supplierName: `Alpha Supply ${token}`,
      supplierId: alpha.id,
      unitCost: 50,
      receivedDate: '2026-12-11T00:00:00.000Z',
      createdAt: '2026-12-11T09:00:00.000Z',
    });
    await addBatch({
      receiptNumber: `NO-NAME-${token}`,
      supplierName: '   ',
      unitCost: 1,
      receivedDate: '2026-12-11T00:00:00.000Z',
      createdAt: '2026-12-11T10:00:00.000Z',
    });

    const hiddenBatch = await addBatch({
      receiptNumber: `DN-MOVE-${token}`,
      supplierName: `Alpha Supply ${token}`,
      supplierId: alpha.id,
      unitCost: 77,
      receivedDate: '2026-12-11T00:00:00.000Z',
      createdAt: '2026-12-11T11:00:00.000Z',
    });
    const deliveryNote = await prisma.deliveryNote.create({
      data: {
        companyId,
        number: 880001,
        date: new Date('2026-12-11T00:00:00.000Z'),
      },
    });
    const transfer = await prisma.transaction.create({
      data: {
        companyId,
        materialId: created.id,
        warehouseId: warehouseA.id,
        type: 'TRANSFER_IN',
        quantity: 1,
        date: new Date('2026-12-11T00:00:00.000Z'),
        performedBy: ctx.admin.email,
        deliveryNoteId: deliveryNote.id,
      },
    });
    await prisma.transactionBatch.create({
      data: {
        transactionId: transfer.id,
        batchId: hiddenBatch.id,
        batchNumber: hiddenBatch.batchNumber,
        quantityFromBatch: 1,
        unitCost: 77,
        costAmount: 77,
      },
    });

    const response = await getSupplierLog(
      request(`http://localhost/api/materials/${created.id}/supplier-log`, 'GET'),
      { params: Promise.resolve({ id: created.id }) }
    );
    const payload = await readData<{ suppliers: SupplierRow[] }>(response);
    const rows = payload.suppliers;

    expect(rows.map((row) => row.supplierName)).toEqual([
      `Alpha Supply ${token}`,
      `Bravo Supply ${token}`,
      `Charlie Supply ${token}`,
      `Delta Supply ${token}`,
      `Echo Supply ${token}`,
      `Foxtrot Supply ${token}`,
    ]);

    const alphaRow = rows[0];
    expect(alphaRow.supplierId).toBe(alpha.id);
    expect(alphaRow.lastPrice).toBe(8);
    expect(alphaRow.supplies[0]).toMatchObject({
      receiptNumber: `A10-${token}`,
      warehouseName: warehouseName,
      price: 8,
    });
    expect(alphaRow.lastPrice).toBe(alphaRow.supplies[0].price);
    expect(alphaRow.supplies.map((supply) => supply.receiptNumber)).toEqual([
      `A10-${token}`,
      `A10-${token}`,
      `A9-${token}`,
      `A8-${token}`,
      `A7-${token}`,
      `A6-${token}`,
    ]);
    expect(alphaRow.supplies.filter((supply) => supply.receiptNumber === `A10-${token}`)).toEqual([
      expect.objectContaining({ warehouseName: warehouseName, price: 8 }),
      expect.objectContaining({ warehouseName: `Supplier Log B ${token}`, price: 7 }),
    ]);
    expect(alphaRow.supplies.some((supply) => supply.receiptNumber === `A5-${token}`)).toBe(false);
    expect(alphaRow.supplies.some((supply) => supply.receiptNumber === `A1-${token}`)).toBe(false);

    expect(rows[1]).toMatchObject({ supplierId: bravo.id, lastPrice: 3 });
    expect(rows[1].supplies.map((supply) => supply.receiptNumber)).toEqual([`B-KEEP-${token}`]);
    expect(rows[2].lastPrice).toBe(11);
    expect(rows[3].lastPrice).toBe(12);
    expect(rows[4].supplies[0].receiptNumber).toBe(`XFER-2026/${token.slice(0, 4)}`);
    expect(rows[5].supplies[0].warehouseName).toBeNull();

    const visibleNames = rows.map((row) => row.supplierName).join(' ');
    expect(visibleNames).not.toContain('Opening');
    expect(rows.some((row) => row.supplies.some((supply) => supply.price === 77 || supply.price === 50 || supply.price === 99))).toBe(false);

    console.log(
      'Supplier log dummy result:',
      rows.map((row) => `${row.supplierName} @ ${row.lastPrice} (${row.supplies.length} lines)`)
    );
  });
});
