import 'dotenv/config';
import { auth } from '@/auth';
import { POST as createMaterial } from '@/app/api/materials/route';
import { PUT as updateMaterial } from '@/app/api/materials/[id]/route';
import { PUT as saveAssembly } from '@/app/api/materials/[id]/assembly/route';
import { GET as getPriceLogs } from '@/app/api/materials/[id]/price-logs/route';
import { POST as applyColumnUpdate } from '@/app/api/materials/column-update/route';
import { receiptNumberFromPriceLogNote } from '@/lib/utils/priceLogNotes';
import { prisma, setupTestContext, teardownTestContext, TestContext } from './setup';

jest.mock('@/auth', () => ({
  auth: jest.fn(),
}));

type PriceRow = {
  id: string;
  previousPrice: number;
  currentPrice: number;
  source: string;
  notes: string | null;
  timestamp: string;
};

const token = Date.now().toString(36);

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

async function loadHistory(materialId: string) {
  const response = await getPriceLogs(request(`http://localhost/api/materials/${materialId}/price-logs`, 'GET'), {
    params: Promise.resolve({ id: materialId }),
  });
  return readData<PriceRow[]>(response);
}

describe('Price history with dummy data', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await setupTestContext();
    (auth as unknown as jest.Mock).mockResolvedValue({
      user: {
        id: ctx.admin.id,
        name: 'History Tester',
        email: ctx.admin.email,
        isSuperAdmin: true,
        permissions: ['material.view', 'material.create', 'material.edit', 'material.delete', 'transaction.stock_in'],
        activeCompanyId: ctx.amfgiCompany.id,
      },
    });
  });

  afterAll(async () => {
    await prisma.materialAssemblyComponent.deleteMany({ where: { companyId: ctx.amfgiCompany.id } });
    await teardownTestContext();
    await prisma.$disconnect();
    (auth as unknown as jest.Mock).mockReset();
  });

  it('records one manual price row per real change and keeps the newest applied price first', async () => {
    const created = await readData<{ id: string; unitCost: number }>(
      await createMaterial(
        request('http://localhost/api/materials', 'POST', {
          name: `History Resin ${token}`,
          unit: 'kg',
          stockType: 'Raw Material',
          category: `History Cat ${token}`,
          warehouse: `History WH ${token}`,
          unitCost: 10,
          assemblyUseDynamicCost: false,
        })
      )
    );

    let history = await loadHistory(created.id);
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ previousPrice: 0, currentPrice: 10, source: 'manual' });

    await readData(
      await updateMaterial(
        request(`http://localhost/api/materials/${created.id}`, 'PUT', {
          unitCost: 10,
          category: `History Cat ${token}`,
          warehouse: `History WH ${token}`,
        }),
        { params: Promise.resolve({ id: created.id }) }
      )
    );
    history = await loadHistory(created.id);
    expect(history).toHaveLength(1);

    await readData(
      await updateMaterial(
        request(`http://localhost/api/materials/${created.id}`, 'PUT', { unitCost: 15 }),
        { params: Promise.resolve({ id: created.id }) }
      )
    );
    await readData(
      await updateMaterial(
        request(`http://localhost/api/materials/${created.id}`, 'PUT', { unitCost: 12 }),
        { params: Promise.resolve({ id: created.id }) }
      )
    );

    await prisma.priceLog.create({
      data: {
        companyId: ctx.amfgiCompany.id,
        materialId: created.id,
        previousPrice: 8,
        currentPrice: 10,
        source: 'bill',
        changedBy: 'History Tester',
        notes: 'Updated via goods receipt: GR 2026/001',
        timestamp: new Date('2020-01-15T08:00:00.000Z'),
      },
    });

    history = await loadHistory(created.id);
    expect(history.map((row) => [row.previousPrice, row.currentPrice])).toEqual([
      [15, 12],
      [10, 15],
      [0, 10],
      [8, 10],
    ]);
    expect(history[0].timestamp >= history[1].timestamp).toBe(true);
    expect(receiptNumberFromPriceLogNote(history[3].notes)).toBe('GR 2026/001');
    expect(receiptNumberFromPriceLogNote('Updated via goods receipt: N/A')).toBeNull();

    const column = await readData<{ results: Array<{ status: string; reason: string | null }> }>(
      await applyColumnUpdate(
        request('http://localhost/api/materials/column-update', 'POST', {
          mode: 'apply',
          rows: [
            {
              rowNumber: 2,
              materialId: created.id,
              itemName: `History Resin ${token}`,
              changes: [{ field: 'unitCost', label: 'Unit Cost', from: 12, to: 19 }],
            },
          ],
        })
      )
    );
    expect(column.results[0].status).toBe('updated');

    history = await loadHistory(created.id);
    expect(history[0]).toMatchObject({
      previousPrice: 12,
      currentPrice: 19,
      notes: 'Updated from material column import',
    });

    const material = await prisma.material.findUniqueOrThrow({
      where: { id: created.id },
      select: { unitCost: true },
    });
    expect(Number(material.unitCost)).toBe(19);
    expect(history[0].currentPrice).toBe(19);

    console.log(
      'Manual history (newest first):',
      history.map((row) => `${row.previousPrice} → ${row.currentPrice} ${row.notes ?? row.source}`)
    );
  });

  it('writes one dynamic assembly price row and does not add another when the cost is unchanged', async () => {
    const component = await readData<{ id: string }>(
      await createMaterial(
        request('http://localhost/api/materials', 'POST', {
          name: `History Component ${token}`,
          unit: 'kg',
          stockType: 'Raw Material',
          warehouse: `History WH ${token}`,
          unitCost: 4,
          assemblyUseDynamicCost: false,
        })
      )
    );

    const assembly = await readData<{ id: string }>(
      await createMaterial(
        request('http://localhost/api/materials', 'POST', {
          name: `History Assembly ${token}`,
          unit: 'pcs',
          stockType: 'Stock Assembly',
          warehouse: `History WH ${token}`,
          unitCost: 25,
          assemblyUseDynamicCost: true,
        })
      )
    );

    expect(await loadHistory(assembly.id)).toHaveLength(0);

    const assemblyBody = {
      outputQuantity: 1,
      overheadPercent: 0,
      components: [{ componentMaterialId: component.id, quantity: 2 }],
    };
    await readData(
      await saveAssembly(request(`http://localhost/api/materials/${assembly.id}/assembly`, 'PUT', assemblyBody), {
        params: Promise.resolve({ id: assembly.id }),
      })
    );

    let history = await loadHistory(assembly.id);
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ previousPrice: 25, currentPrice: 8, source: 'manual' });

    await readData(
      await saveAssembly(request(`http://localhost/api/materials/${assembly.id}/assembly`, 'PUT', assemblyBody), {
        params: Promise.resolve({ id: assembly.id }),
      })
    );
    history = await loadHistory(assembly.id);
    expect(history).toHaveLength(1);

    await readData(
      await updateMaterial(
        request(`http://localhost/api/materials/${assembly.id}`, 'PUT', {
          stockType: 'Stock Assembly',
          assemblyUseDynamicCost: false,
          unitCost: 30,
        }),
        { params: Promise.resolve({ id: assembly.id }) }
      )
    );
    history = await loadHistory(assembly.id);
    expect(history.map((row) => [row.previousPrice, row.currentPrice])).toEqual([
      [8, 30],
      [25, 8],
    ]);

    const saved = await prisma.material.findUniqueOrThrow({
      where: { id: assembly.id },
      select: { unitCost: true },
    });
    expect(Number(saved.unitCost)).toBe(30);
    expect(history[0].currentPrice).toBe(30);

    console.log(
      'Assembly history (newest first):',
      history.map((row) => `${row.previousPrice} → ${row.currentPrice}`)
    );
  });

  it('breaks identical timestamps by id descending', async () => {
    const material = await readData<{ id: string }>(
      await createMaterial(
        request('http://localhost/api/materials', 'POST', {
          name: `History Tie ${token}`,
          unit: 'pcs',
          stockType: 'Raw Material',
          warehouse: `History WH ${token}`,
          unitCost: 1,
          assemblyUseDynamicCost: false,
        })
      )
    );
    const timestamp = new Date('2026-03-01T00:00:00.000Z');
    const older = await prisma.priceLog.create({
      data: {
        companyId: ctx.amfgiCompany.id,
        materialId: material.id,
        previousPrice: 1,
        currentPrice: 2,
        source: 'manual',
        changedBy: 'History Tester',
        timestamp,
      },
    });
    const newer = await prisma.priceLog.create({
      data: {
        companyId: ctx.amfgiCompany.id,
        materialId: material.id,
        previousPrice: 2,
        currentPrice: 3,
        source: 'manual',
        changedBy: 'History Tester',
        timestamp,
      },
    });

    const history = await loadHistory(material.id);
    const tied = history.filter((row) => row.timestamp.startsWith('2026-03-01'));
    const expectedFirst = older.id > newer.id ? older.id : newer.id;
    expect(tied[0].id).toBe(expectedFirst);
    expect(tied[1].id).not.toBe(tied[0].id);
  });
});
